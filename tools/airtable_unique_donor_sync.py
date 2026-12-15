"""Inspect last/this year's Airtable schemas and batch-sync 25,000+ Unique Donors.

Usage:
  AIRTABLE_TOKEN=pat... python airtable_unique_donor_sync.py --inspect
  AIRTABLE_TOKEN=pat... python airtable_unique_donor_sync.py --sync --key-field "Email" --link-field "Unique Donor" --dry-run
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import time
from pathlib import Path
from typing import Any

import requests

API_ROOT = "https://api.airtable.com/v0"
LAST_YEAR_BASE = "app91fCsp9ZxsW7V9"
LAST_YEAR_TABLE = "tblkrhGXY1ixyHzlG"
THIS_YEAR_BASE = "appZzTUpaRayHoqlK"
THIS_YEAR_DONATIONS_TABLE = "tbl7gmRHDiCctHp5V"
THIS_YEAR_UNIQUE_TABLE = "tblSNhMuz0pbBYwsw"
DB_PATH = Path(__file__).resolve().parent.parent / "chandra.db"


def _load_token() -> str:
    tok = (os.getenv("AIRTABLE_TOKEN") or "").strip()
    if tok:
        return tok
    if DB_PATH.exists():
        conn = sqlite3.connect(str(DB_PATH))
        try:
            row = conn.execute(
                "SELECT oauth_json FROM mcp_connectors WHERE lower(name) LIKE '%airtable%' AND oauth_json IS NOT NULL ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if row and row[0]:
                data = json.loads(row[0])
                tok = ((data.get("tokens") or {}).get("access_token") or "").strip()
                if tok:
                    return tok
        finally:
            conn.close()
    raise SystemExit("Set AIRTABLE_TOKEN (Airtable Personal Access Token) or connect Airtable MCP OAuth in Loomi first.")


class AirtableClient:
    def __init__(self, token: str):
        self.session = requests.Session()
        self.session.headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        self._last_req = 0.0

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        # Airtable limit: 5 requests/sec per base -> keep >= 0.22s spacing and retry 429s.
        for attempt in range(6):
            elapsed = time.monotonic() - self._last_req
            if elapsed < 0.22:
                time.sleep(0.22 - elapsed)
            self._last_req = time.monotonic()
            res = self.session.request(method, f"{API_ROOT}{path}", timeout=60, **kwargs)
            if res.status_code == 429:
                time.sleep(min(30, 2 ** attempt))
                continue
            if not res.ok:
                raise RuntimeError(f"Airtable {method} {path} -> {res.status_code}: {res.text[:400]}")
            return res.json()
        raise RuntimeError(f"Airtable rate limit persisted on {method} {path}")

    def get_tables(self, base_id: str) -> list[dict[str, Any]]:
        return self._request("GET", f"/meta/bases/{base_id}/tables").get("tables") or []

    def iter_records(self, base_id: str, table_id: str, fields: list[str] | None = None) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        offset: str | None = None
        while True:
            params: list[tuple[str, str]] = [("pageSize", "100")]
            for f in fields or []:
                params.append(("fields[]", f))
            if offset:
                params.append(("offset", offset))
            data = self._request("GET", f"/{base_id}/{table_id}", params=params)
            records.extend(data.get("records") or [])
            offset = data.get("offset")
            if not offset:
                break
        return records

    def batch_create(self, base_id: str, table_id: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        created: list[dict[str, Any]] = []
        for i in range(0, len(rows), 10):
            payload = {"records": [{"fields": r} for r in rows[i : i + 10]], "typecast": True}
            created.extend(self._request("POST", f"/{base_id}/{table_id}", json=payload).get("records") or [])
        return created

    def create_field(self, base_id: str, table_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", f"/meta/bases/{base_id}/tables/{table_id}/fields", json=payload)

    def update_field(self, base_id: str, table_id: str, field_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("PATCH", f"/meta/bases/{base_id}/tables/{table_id}/fields/{field_id}", json=payload)

    def batch_patch(self, base_id: str, table_id: str, updates: list[dict[str, Any]]) -> None:
        for i in range(0, len(updates), 10):
            payload = {"records": updates[i : i + 10], "typecast": True}
            self._request("PATCH", f"/{base_id}/{table_id}", json=payload)


def inspect_bases(client: AirtableClient) -> None:
    for label, base_id in [("LAST YEAR", LAST_YEAR_BASE), ("THIS YEAR", THIS_YEAR_BASE)]:
        print(f"\n=== {label} ({base_id}) ===")
        for tbl in client.get_tables(base_id):
            print(f"\nTable: {tbl['name']} ({tbl['id']})")
            for f in tbl.get("fields") or []:
                opts = f.get("options") or {}
                extra = ""
                if f["type"] == "formula":
                    extra = f" | formula={opts.get('formula')}"
                elif f["type"] in ("rollup", "multipleLookupValues"):
                    extra = f" | link={opts.get('recordLinkFieldId')} target={opts.get('fieldIdInLinkedTable')}"
                elif f["type"] == "multipleRecordLinks":
                    extra = f" | linkedTable={opts.get('linkedTableId')}"
                print(f"  - {f['name']} ({f['type']}){extra}")


def sync_unique_donors(
    client: AirtableClient,
    unique_table: str,
    key_field: str,
    unique_key_field: str,
    link_field: str,
    dry_run: bool,
) -> None:
    print(f"Loading existing unique donors from {unique_table}...")
    existing = client.iter_records(THIS_YEAR_BASE, unique_table, fields=[unique_key_field])
    donor_id_by_key: dict[str, str] = {}
    for rec in existing:
        val = str((rec.get("fields") or {}).get(unique_key_field) or "").strip().lower()
        if val:
            donor_id_by_key[val] = rec["id"]
    print(f"Loaded {len(donor_id_by_key)} existing unique donors.")

    print(f"Loading donations from {THIS_YEAR_DONATIONS_TABLE}...")
    donations = client.iter_records(THIS_YEAR_BASE, THIS_YEAR_DONATIONS_TABLE, fields=[key_field, link_field])
    print(f"Loaded {len(donations)} donation records.")

    missing_keys: list[str] = []
    seen_missing: set[str] = set()
    for rec in donations:
        raw = str((rec.get("fields") or {}).get(key_field) or "").strip()
        norm = raw.lower()
        if norm and norm not in donor_id_by_key and norm not in seen_missing:
            seen_missing.add(norm)
            missing_keys.append(raw)

    print(f"Found {len(missing_keys)} new unique donors to create.")
    if dry_run:
        print("[dry-run] Skipping writes.")
        return

    if missing_keys:
        created = client.batch_create(THIS_YEAR_BASE, unique_table, [{unique_key_field: k} for k in missing_keys])
        for rec in created:
            val = str((rec.get("fields") or {}).get(unique_key_field) or "").strip().lower()
            if val:
                donor_id_by_key[val] = rec["id"]
        print(f"Created {len(created)} unique donor records.")

    updates: list[dict[str, Any]] = []
    for rec in donations:
        fields = rec.get("fields") or {}
        if fields.get(link_field):
            continue
        norm = str(fields.get(key_field) or "").strip().lower()
        donor_id = donor_id_by_key.get(norm)
        if donor_id:
            updates.append({"id": rec["id"], "fields": {link_field: [donor_id]}})

    print(f"Linking {len(updates)} unlinked donation records...")
    client.batch_patch(THIS_YEAR_BASE, THIS_YEAR_DONATIONS_TABLE, updates)
    print("Sync complete.")


def setup_unique_donor_fields(client: AirtableClient, link_field_name: str = "Unique Donor Record") -> None:
    tables = {t["id"]: t for t in client.get_tables(THIS_YEAR_BASE)}
    don_tbl = tables.get(THIS_YEAR_DONATIONS_TABLE)
    uniq_tbl = tables.get(THIS_YEAR_UNIQUE_TABLE)
    if not don_tbl or not uniq_tbl:
        raise RuntimeError("Could not find both Consolidated Donation list and Unique Donor List in this year's base.")

    don_fields = {f["name"]: f for f in (don_tbl.get("fields") or [])}
    uniq_fields = {f["name"]: f for f in (uniq_tbl.get("fields") or [])}

    # 1. Rename primary 'Name' field on Unique Donor List -> 'Volunteer ID'
    if "Volunteer ID" not in uniq_fields and "Name" in uniq_fields:
        primary = uniq_fields["Name"]
        print("Renaming primary field 'Name' -> 'Volunteer ID' on Unique Donor List...")
        client.update_field(THIS_YEAR_BASE, THIS_YEAR_UNIQUE_TABLE, primary["id"], {"name": "Volunteer ID"})

    # 2. Ensure multipleRecordLinks field exists on Consolidated Donation list -> Unique Donor List
    link_field = don_fields.get(link_field_name)
    if not link_field or link_field.get("type") != "multipleRecordLinks":
        print(f"Creating linked record field '{link_field_name}' on Consolidated Donation list...")
        link_field = client.create_field(
            THIS_YEAR_BASE,
            THIS_YEAR_DONATIONS_TABLE,
            {
                "name": link_field_name,
                "type": "multipleRecordLinks",
                "options": {"linkedTableId": THIS_YEAR_UNIQUE_TABLE},
            },
        )
    inverse_link_id = (link_field.get("options") or {}).get("inverseLinkFieldId")
    if not inverse_link_id:
        raise RuntimeError("Linked record field created, but inverseLinkFieldId was not returned.")
    print(f"Linked record ready (inverseLinkFieldId={inverse_link_id}).")

    # Refresh Unique Donor List fields after creating inverse link
    uniq_tbl = {t["id"]: t for t in client.get_tables(THIS_YEAR_BASE)}[THIS_YEAR_UNIQUE_TABLE]
    existing_names = {f["name"] for f in (uniq_tbl.get("fields") or [])}

    # 3. Create count + rollup fields on Unique Donor List
    specs: list[tuple[str, dict[str, Any]]] = [
        ("Total Donations Count", {"name": "Total Donations Count", "type": "count", "options": {"recordLinkFieldId": inverse_link_id}}),
    ]
    rollup_defs = [
        ("Total Donation Amount in INR", "Amount converted in INR", "SUM(values)"),
        ("Last Donation Date", "Donor Donated Date", "MAX(values)"),
        ("Volunteer Name", "Full Name", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Primary Email ID", "Primary Email ID", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Secondary Email ID", "Secondary Email ID", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Office Email ID", "Office Email ID", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Primary Mobile No", "Primary Mobile No", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Secondary Mobile No", "Secondary Mobile No", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Other Mobile No", "Other Mobile No", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Nick Name", "Nick Name", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Donated Currency", "Donated Currency", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Fundraiser ID", "FR ID", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
        ("Fundraiser Name", "Fundraiser Name", 'ARRAYJOIN(ARRAYUNIQUE(values), ", ")'),
    ]
    for target_name, src_name, formula in rollup_defs:
        src_field = don_fields.get(src_name)
        if not src_field:
            print(f"  [skip] Source field '{src_name}' not found on Consolidated Donation list.")
            continue
        specs.append(
            (
                target_name,
                {
                    "name": target_name,
                    "type": "rollup",
                    "options": {
                        "recordLinkFieldId": inverse_link_id,
                        "fieldIdInLinkedTable": src_field["id"],
                        "formula": formula,
                    },
                },
            )
        )

    for fname, payload in specs:
        if fname in existing_names:
            print(f"  [exists] {fname}")
            continue
        try:
            client.create_field(THIS_YEAR_BASE, THIS_YEAR_UNIQUE_TABLE, payload)
            print(f"  [created] {fname}")
        except Exception as exc:
            print(f"  [failed] {fname}: {exc}")


def main() -> None:
    p = argparse.ArgumentParser(description="Inspect, setup fields, and sync Airtable Unique Donor records.")
    p.add_argument("--inspect", action="store_true", help="Print schemas for last year and this year bases.")
    p.add_argument("--setup-fields", action="store_true", help="Create Volunteer ID link + rollup fields in Unique Donor List.")
    p.add_argument("--sync", action="store_true", help="Batch-create missing unique donors and link donations.")
    p.add_argument("--unique-table", default=THIS_YEAR_UNIQUE_TABLE, help="This year's Unique Donor table ID (tbl...).")
    p.add_argument("--key-field", default="Volunteer ID", help="Deduplication key field name on Consolidated Donation table.")
    p.add_argument("--unique-key-field", default="Volunteer ID", help="Key field name on Unique Donor table.")
    p.add_argument("--link-field", default="Unique Donor Record", help="Linked-record field name on Consolidated Donation table.")
    p.add_argument("--dry-run", action="store_true", help="Count changes without writing to Airtable.")
    args = p.parse_args()

    client = AirtableClient(_load_token())
    if args.inspect or (not args.setup_fields and not args.sync):
        inspect_bases(client)
    if args.setup_fields:
        setup_unique_donor_fields(client, link_field_name=args.link_field)
    if args.sync:
        sync_unique_donors(
            client,
            unique_table=args.unique_table,
            key_field=args.key_field,
            unique_key_field=args.unique_key_field or args.key_field,
            link_field=args.link_field,
            dry_run=args.dry_run,
        )


if __name__ == "__main__":
    main()
