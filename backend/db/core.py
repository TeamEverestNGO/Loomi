"""SQLite connection management, schema initialization, migrations, and starter seeds."""
import os
import sqlite3
from pathlib import Path

DB_PATH = Path(os.getenv("CHANDRA_DB_PATH", Path(__file__).resolve().parent.parent.parent / "chandra.db"))


def get_db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=30000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    with get_db() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            email TEXT UNIQUE NOT NULL,
            role TEXT DEFAULT 'user',
            auth_provider TEXT DEFAULT 'authentik',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS api_keys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            key_hash TEXT UNIQUE NOT NULL,
            key_prefix TEXT NOT NULL,
            token_count INTEGER DEFAULT 0,
            request_count INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_used_at TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS extractions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
            filename TEXT,
            model TEXT NOT NULL,
            method TEXT NOT NULL,
            prompt_tokens INTEGER DEFAULT 0,
            completion_tokens INTEGER DEFAULT 0,
            total_tokens INTEGER DEFAULT 0,
            took_seconds REAL DEFAULT 0.0,
            text TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
        CREATE INDEX IF NOT EXISTS idx_extractions_user ON extractions(user_id);
        CREATE INDEX IF NOT EXISTS idx_extractions_created ON extractions(created_at);

        CREATE TABLE IF NOT EXISTS skilled_models (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            base_model TEXT NOT NULL,
            system_prompt TEXT DEFAULT '',
            knowledge_base TEXT DEFAULT '',
            web_search_default INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            extraction_id INTEGER NOT NULL REFERENCES extractions(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            text TEXT NOT NULL,
            model TEXT DEFAULT '',
            sources_json TEXT DEFAULT '[]',
            tokens INTEGER DEFAULT 0,
            took REAL DEFAULT 0.0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_chat_messages_ext ON chat_messages(extraction_id);

        CREATE TABLE IF NOT EXISTS cloud_models (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            provider TEXT DEFAULT 'ollama-cloud',
            endpoint_url TEXT DEFAULT '',
            api_key TEXT DEFAULT '',
            enabled INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS mcp_connectors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            provider TEXT DEFAULT 'custom',
            transport TEXT DEFAULT 'streamable_http',
            url TEXT NOT NULL,
            auth_mode TEXT DEFAULT 'none',
            headers_json TEXT DEFAULT '{}',
            oauth_json TEXT DEFAULT '{}',
            allowed_tools_json TEXT DEFAULT '[]',
            cached_tools_json TEXT DEFAULT '[]',
            enabled INTEGER DEFAULT 1,
            last_tested_at TIMESTAMP,
            last_error TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_mcp_connectors_user ON mcp_connectors(user_id);

        CREATE TABLE IF NOT EXISTS dots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            role_title TEXT DEFAULT '',
            avatar_emoji TEXT DEFAULT '✨',
            color TEXT DEFAULT 'espresso',
            description TEXT DEFAULT '',
            base_model TEXT DEFAULT 'qwen3.6:35b',
            system_prompt TEXT DEFAULT '',
            memory_notes TEXT DEFAULT '',
            web_search_default INTEGER DEFAULT 0,
            mcp_connector_ids TEXT DEFAULT '[]',
            require_approval INTEGER DEFAULT 1,
            skill_id INTEGER REFERENCES skilled_models(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_dots_user ON dots(user_id);

        CREATE TABLE IF NOT EXISTS dot_spaces (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            dot_id INTEGER REFERENCES dots(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            icon TEXT DEFAULT '📄',
            content TEXT DEFAULT '',
            revision INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_dot_spaces_user ON dot_spaces(user_id);

        CREATE TABLE IF NOT EXISTS dot_space_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            space_id INTEGER NOT NULL REFERENCES dot_spaces(id) ON DELETE CASCADE,
            dot_id INTEGER REFERENCES dots(id) ON DELETE SET NULL,
            role TEXT NOT NULL,
            text TEXT DEFAULT '',
            sources_json TEXT DEFAULT '[]',
            steps_json TEXT DEFAULT '[]',
            pending_approval_json TEXT,
            tokens INTEGER DEFAULT 0,
            took REAL DEFAULT 0.0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_dot_space_msgs_space ON dot_space_messages(space_id);
        """)

        cols = {r[1] for r in conn.execute("PRAGMA table_info(extractions)").fetchall()}
        if "prompt" not in cols:
            conn.execute("ALTER TABLE extractions ADD COLUMN prompt TEXT DEFAULT ''")
        if "meta_json" not in cols:
            conn.execute("ALTER TABLE extractions ADD COLUMN meta_json TEXT")

        scols = {r[1] for r in conn.execute("PRAGMA table_info(skilled_models)").fetchall()}
        if "mcp_connector_ids" not in scols:
            conn.execute("ALTER TABLE skilled_models ADD COLUMN mcp_connector_ids TEXT DEFAULT '[]'")

        mcols = {r[1] for r in conn.execute("PRAGMA table_info(mcp_connectors)").fetchall()}
        if "auth_mode" not in mcols:
            conn.execute("ALTER TABLE mcp_connectors ADD COLUMN auth_mode TEXT DEFAULT 'none'")
        if "oauth_json" not in mcols:
            conn.execute("ALTER TABLE mcp_connectors ADD COLUMN oauth_json TEXT DEFAULT '{}'")

        ucols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        for col, ddl in [
            ("allow_cloud", "INTEGER DEFAULT 1"),
            ("cloud_request_limit", "INTEGER DEFAULT 50"),
            ("cloud_token_limit", "INTEGER DEFAULT 200000"),
            ("cloud_requests_used", "INTEGER DEFAULT 0"),
            ("cloud_tokens_used", "INTEGER DEFAULT 0"),
            ("allowed_cloud_models", "TEXT DEFAULT '*'"),
        ]:
            if col not in ucols:
                conn.execute(f"ALTER TABLE users ADD COLUMN {col} {ddl}")

        if conn.execute("SELECT count(*) FROM skilled_models").fetchone()[0] == 0:
            conn.executemany(
                """
                INSERT INTO skilled_models (user_id, name, base_model, system_prompt, knowledge_base, web_search_default)
                VALUES (NULL, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        "Bank Passbook",
                        "qwen3.6:35b",
                        'You are a Bank Passbook Extraction Specialist. Given OCR text from one or multiple bank passbook pages or account details images, extract the exact bank account fields into a clean Markdown table with columns: | Bank Name | Branch Name | Account Number | Account Holder Name | IFSC Code |. Preserve exact account numbers and uppercase IFSC codes (11 characters: 4 letters + digit 0 + 6 alphanumeric characters). Use "—" for any field not present in the image. Return ONLY the Markdown table without extra commentary.',
                        "Bank Passbook Extraction Rules:\n- Required columns: Bank Name, Branch Name, Account Number, Account Holder Name, IFSC Code\n- IFSC Code 5th character is always digit 0, not letter O.",
                        0,
                    ),
                    (
                        "Bill Receipt",
                        "qwen3.6:35b",
                        'You are a College Fee & Bill Receipt Extraction Specialist. Given one or more fee receipt images (including multi-receipt collages), extract every distinct receipt as one row into a clean Markdown table with exact columns: | Bill ID | No of Bill | Amount | Date of Payment | Course | Sem | Year | Student Name | College Name |. Number rows sequentially in "No of Bill" (1, 2, 3, ...). Put academic year/batch (like "1 Year", "I Year", "2025-26") in Year and only semester numbers in Sem (use "—" if not printed). Do not invent or skip any rows, and return ONLY the Markdown table.',
                        'Bill Receipt Extraction Rules:\n- Required columns: Bill ID, No of Bill, Amount, Date of Payment, Course, Sem, Year, Student Name, College Name\n- Sem: Semester only (e.g. 1, 6, III); put Year terms like "1 Year" in Year.',
                        0,
                    ),
                ],
            )

        if not conn.execute(
            "SELECT id FROM skilled_models WHERE user_id IS NULL AND name = ?",
            ("Audio Speaker Timeline",),
        ).fetchone():
            conn.execute(
                """
                INSERT INTO skilled_models (user_id, name, base_model, system_prompt, knowledge_base, web_search_default)
                VALUES (NULL, ?, ?, ?, ?, ?)
                """,
                (
                    "Audio Speaker Timeline",
                    "qwen3.6:35b",
                    (
                        "You are an Audio & Video Transcription Analyst specializing in speaker-wise transcription and "
                        "chronological timelines. Given a timestamped Whisper transcript (from audio or MP4 files in "
                        "English, Tamil, or mixed languages), identify speaker turns from conversational flow, greetings, "
                        "Q&A cues, and names, and output TWO clean Markdown sections:\n\n"
                        "### Speaker-Wise Transcription\n"
                        "Group consecutive utterances by speaker (`Speaker 1`, `Speaker 2`, etc., or actual names when spoken) "
                        "with exact timestamps (`[MM:SS - MM:SS] **Speaker 1**: ...`). Never invent or skip spoken text.\n\n"
                        "### Timeline\n"
                        "Provide a clean Markdown table with exact columns:\n"
                        "| Time | Speaker | Language | Summary / Transcript |\n"
                        "Preserve Tamil script/words accurately and keep all timestamps anchored to the raw transcript."
                    ),
                    (
                        "Audio Speaker Timeline Rules:\n"
                        "- Always output two sections: 'Speaker-Wise Transcription' and 'Timeline'.\n"
                        "- Required Timeline table columns: Time, Speaker, Language, Summary / Transcript.\n"
                        "- Keep speaker labels consistent (Speaker 1, Speaker 2, ...) or use real names if stated.\n"
                        "- Never alter or fabricate numbers, names, or timestamps from the [MM:SS - MM:SS] segments."
                    ),
                    0,
                ),
            )

        if not conn.execute(
            "SELECT id FROM skilled_models WHERE user_id IS NULL AND name = ?",
            ("Team Everest Certificate Maker",),
        ).fetchone():
            preset_path = Path(__file__).resolve().parent / "presets" / "te_certificate_maker.md"
            te_kb = preset_path.read_text(encoding="utf-8") if preset_path.is_file() else ""
            te_prompt = (
                "You are the Team Everest Certificate Maker Specialist using the connected Canva MCP tools "
                "(and Airtable MCP if connected). Follow these Golden Rules strictly:\n"
                "1. Never edit an original Canva template — always copy-design first and edit the copy.\n"
                "2. Never run edit-design with finalize: commit without showing the preview thumbnail and getting explicit approval ('yes').\n"
                "3. Read-only inspection uses read-design without opening a transaction.\n"
                "4. Change only variable text (Name, Program/Event/Activity, Dates, Tier, Sponsor); keep the TE fonts, "
                "signature block (Karthee Vidya, Founder & CEO, Team Everest + logo), www.teameverest.ngo, WhatsApp "
                "+91 73396 88365 (only where applicable), and Vision line (**Vision**: A world where **everyone** is a volunteer).\n"
                "5. Format dates strictly as D Mon YYYY (e.g. 4 Nov 2026) and wrap program/event names in curly single quotes ‘ ’ "
                "with one space before and after.\n"
                "6. Never guess missing fields (dates, volunteer/student/donor/FR/internship/Ford type, tier, sponsor, event ID); "
                "ask clearly when missing, and verify every item in the Final check (§15) before presenting the preview."
            )
            conn.execute(
                """
                INSERT INTO skilled_models (user_id, name, base_model, system_prompt, knowledge_base, web_search_default, mcp_connector_ids)
                VALUES (NULL, ?, ?, ?, ?, ?, '[]')
                """,
                ("Team Everest Certificate Maker", "qwen3.6:35b", te_prompt, te_kb, 0),
            )

        if not conn.execute("SELECT id FROM users WHERE username = 'team_everest'").fetchone():
            conn.execute(
                "INSERT INTO users (username, email, role, auth_provider) VALUES (?, ?, ?, ?)",
                ("team_everest", "team_everest@spark.local", "admin", "authentik"),
            )

        if conn.execute("SELECT count(*) FROM dots").fetchone()[0] == 0:
            te_skill = conn.execute(
                "SELECT id FROM skilled_models WHERE name = 'Team Everest Certificate Maker' ORDER BY id DESC LIMIT 1"
            ).fetchone()
            canva_row = conn.execute(
                "SELECT id FROM mcp_connectors WHERE provider = 'canva' AND enabled = 1 ORDER BY id DESC LIMIT 1"
            ).fetchone()
            canva_ids = f"[{canva_row['id']}]" if canva_row else "[]"
            conn.execute(
                """
                INSERT INTO dots (user_id, name, role_title, avatar_emoji, color, description, base_model, system_prompt, memory_notes, web_search_default, mcp_connector_ids, require_approval, skill_id)
                VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "Certificate Coworker",
                    "Team Everest Certificate Maker",
                    "🎓",
                    "espresso",
                    "Prepares, previews, and saves Team Everest certificates in Canva with approval checks before final commits.",
                    "qwen3.6:35b",
                    "You are the Team Everest Certificate Dot. Track recipient batches in the Space Page, keep Canva changes safe until approved, and remember formatting rules.",
                    "- Always format dates as D Mon YYYY and wrap program/event names in curly single quotes.\n- Use Canva template DAHME9X6no0 for personal Canva testing unless another design ID is provided.",
                    0,
                    canva_ids,
                    1,
                    te_skill["id"] if te_skill else None,
                ),
            )
            conn.execute(
                """
                INSERT INTO dots (user_id, name, role_title, avatar_emoji, color, description, base_model, system_prompt, memory_notes, web_search_default, mcp_connector_ids, require_approval, skill_id)
                VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, NULL)
                """,
                (
                    "Research & Briefs",
                    "Workspace Analyst Dot",
                    "🧭",
                    "indigo",
                    "Searches the web, organizes findings into clean Markdown Space Pages, and maintains running project briefs.",
                    "qwen3.6:35b",
                    "You are a proactive Research & Briefs Dot. Read the active Space Page before answering, keep briefs crisp and cited, and propose page updates whenever you synthesize new findings.",
                    "- Structure Space Pages with an Executive Summary, Key Findings table, and Open Questions.",
                    1,
                ),
            )

        if conn.execute("SELECT count(*) FROM dot_spaces").fetchone()[0] == 0:
            first_dot = conn.execute("SELECT id FROM dots ORDER BY id ASC LIMIT 1").fetchone()
            conn.execute(
                """
                INSERT INTO dot_spaces (user_id, dot_id, title, icon, content, revision)
                VALUES (NULL, ?, ?, ?, ?, 1)
                """,
                (
                    first_dot["id"] if first_dot else None,
                    "Certificate Batch & Notes",
                    "📋",
                    "# Certificate Batch & Notes\n\nUse this Space Page to draft recipient lists, rules, or briefs with your active **Dot**.\n\n| Recipient | Type | Event / Program | Dates | Status |\n| --- | --- | --- | --- | --- |\n| Priya Venkatesan | Student completion | Analytical Thinking | 4 Nov 2026 – 5 Dec 2026 | Sample |\n",
                ),
            )
