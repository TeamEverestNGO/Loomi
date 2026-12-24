"""Saves what Canva allows Loomi to do. Run in the Loomi folder: python show_canva_tools.py
It changes nothing in Canva and does not write tokens or passwords to the file."""
import json

import db
from backend.services.mcp_client import refresh_connector_tools

WANTED = ("edit-design", "edit-design-v2", "read-design", "read-design-v2", "upload-asset-from-url")

for number in range(1, 200):
    connector = db.get_mcp_connector(number, include_secrets=True)
    if not connector or "canva" not in str(connector.get("url") or "").lower():
        continue
    tools = refresh_connector_tools(connector)
    out = {"tool_names": sorted(t["name"] for t in tools), "tools": [t for t in tools if t["name"] in WANTED]}
    with open("canva_tools.json", "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    print(f"Saved canva_tools.json ({len(tools)} tools). Please send this file.")
    break
else:
    print("No Canva connector found.")
