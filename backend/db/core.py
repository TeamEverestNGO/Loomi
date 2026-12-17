"""Database connection management (PostgreSQL via DATABASE_URL or SQLite fallback), schema initialization, migrations, and starter seeds."""
import os
import sqlite3
from pathlib import Path

DB_PATH = Path(os.getenv("CHANDRA_DB_PATH", Path(__file__).resolve().parent.parent.parent / "chandra.db"))


def _ensure_env() -> None:
    if os.getenv("DATABASE_URL"):
        return
    env_file = Path(__file__).resolve().parent.parent.parent / ".env"
    if env_file.is_file():
        for raw in env_file.read_text().splitlines():
            line = raw.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def is_postgres() -> bool:
    _ensure_env()
    url = os.getenv("DATABASE_URL", "").strip().lower()
    return url.startswith("postgres://") or url.startswith("postgresql://")


def get_db():
    _ensure_env()
    dsn = os.getenv("DATABASE_URL", "").strip()
    if dsn.lower().startswith(("postgres://", "postgresql://")):
        from backend.db.pg_compat import PgConnectionWrapper
        return PgConnectionWrapper(dsn)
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
            is_shared INTEGER DEFAULT 0,
            shared_with TEXT DEFAULT '[]',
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

        CREATE TABLE IF NOT EXISTS error_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            level TEXT DEFAULT 'error',
            source TEXT NOT NULL,
            endpoint TEXT DEFAULT '',
            filename TEXT DEFAULT '',
            model TEXT DEFAULT '',
            status_code INTEGER DEFAULT 500,
            error_message TEXT NOT NULL,
            details TEXT DEFAULT '',
            took_seconds REAL DEFAULT 0.0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs(created_at);

        CREATE TABLE IF NOT EXISTS home_visit_extractions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            applicant_id TEXT UNIQUE NOT NULL,
            display_applicant_id TEXT DEFAULT '',
            zoho_source_record_id TEXT DEFAULT '',
            zoho_record_id TEXT DEFAULT '',
            student_full_name TEXT DEFAULT '',
            gender TEXT DEFAULT '',
            family_status TEXT DEFAULT '',
            volunteer_name TEXT DEFAULT '',
            co_volunteer_name TEXT DEFAULT '',
            date_of_visit TEXT DEFAULT '',
            photo_kept_at_home TEXT DEFAULT '',
            govt_id_verified_json TEXT DEFAULT '[]',
            govt_id_other_text TEXT DEFAULT '',
            house_ownership TEXT DEFAULT '',
            rent_amount TEXT DEFAULT '',
            type_of_home TEXT DEFAULT '',
            type_of_ceiling TEXT DEFAULT '',
            num_bedrooms TEXT DEFAULT '',
            bedroom_type TEXT DEFAULT '',
            bathroom_type TEXT DEFAULT '',
            kitchen_type TEXT DEFAULT '',
            assets_at_home_json TEXT DEFAULT '[]',
            electricity_bill TEXT DEFAULT '',
            has_other_assets TEXT DEFAULT '',
            has_other_income TEXT DEFAULT '',
            income_type TEXT DEFAULT '',
            has_loans TEXT DEFAULT '',
            college_fee TEXT DEFAULT '',
            fee_management_plan TEXT DEFAULT '',
            fee_without_scholarship TEXT DEFAULT '',
            has_health_issues TEXT DEFAULT '',
            health_issues TEXT DEFAULT '',
            study_3_years_commitment TEXT DEFAULT '',
            can_attend_training_15km TEXT DEFAULT '',
            parent_ready_skill_classes TEXT DEFAULT '',
            other_scholarships_details TEXT DEFAULT '',
            volunteer_opinion TEXT DEFAULT '',
            recommend_student TEXT DEFAULT '',
            additional_comments TEXT DEFAULT '',
            relationship_details_json TEXT DEFAULT '[]',
            family_members_json TEXT DEFAULT '[]',
            other_assets_json TEXT DEFAULT '[]',
            other_income_sources_json TEXT DEFAULT '[]',
            loan_details_json TEXT DEFAULT '[]',
            full_markdown TEXT DEFAULT '',
            status TEXT DEFAULT 'queued',
            sync_error TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS fee_request_extractions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            zoho_record_id TEXT UNIQUE NOT NULL,
            scholar_id TEXT DEFAULT '',
            scholar_name TEXT DEFAULT '',
            email TEXT DEFAULT '',
            course_name TEXT DEFAULT '',
            college_name TEXT DEFAULT '',
            fees_year TEXT DEFAULT '',
            fees_sem TEXT DEFAULT '',
            bill_files_json TEXT DEFAULT '[]',
            bank_link TEXT DEFAULT '',
            bonafide_file TEXT DEFAULT '',
            bill_status TEXT DEFAULT 'pending',
            bill_markdown TEXT DEFAULT '',
            bank_status TEXT DEFAULT 'pending',
            bank_markdown TEXT DEFAULT '',
            bonafide_status TEXT DEFAULT 'pending',
            bonafide_markdown TEXT DEFAULT '',
            bank_json TEXT DEFAULT '{}',
            bill_json TEXT DEFAULT '{}',
            bonafide_json TEXT DEFAULT '{}',
            bank_doc_status TEXT DEFAULT '',
            bill_doc_status TEXT DEFAULT '',
            bonafide_doc_status TEXT DEFAULT '',
            ai_softcopy_status TEXT DEFAULT '',
            zoho_target_record_id TEXT DEFAULT '',
            zoho_push_status TEXT DEFAULT '',
            zoho_push_error TEXT DEFAULT '',
            status TEXT DEFAULT 'queued',
            error_message TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS zoho_pipelines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            slug TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'skill',
            description TEXT DEFAULT '',
            zoho_app TEXT DEFAULT 'iatc-selection-one-app',
            source_report TEXT DEFAULT '',
            target_form TEXT DEFAULT '',
            target_report TEXT DEFAULT '',
            storage_table TEXT DEFAULT '',
            steps_json TEXT DEFAULT '[]',
            schema_json TEXT DEFAULT '{}',
            sample_markdown TEXT DEFAULT '',
            push_to_zoho INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS college_extractions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            workdrive_folder_id TEXT DEFAULT '',
            workdrive_file_id TEXT DEFAULT '',
            file_name TEXT DEFAULT '',
            file_path TEXT DEFAULT '',
            applicant_id TEXT DEFAULT '',
            token_number TEXT DEFAULT '',
            student_name TEXT DEFAULT '',
            interviewer_name TEXT DEFAULT '',
            family_type TEXT DEFAULT '',
            college_name TEXT DEFAULT '',
            course_name TEXT DEFAULT '',
            recommend_student TEXT DEFAULT '',
            raw_markdown TEXT DEFAULT '',
            extracted_json TEXT DEFAULT '{}',
            zoho_sync_status TEXT DEFAULT '{}',
            status TEXT DEFAULT 'queued',
            error_message TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS training_examples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            source TEXT DEFAULT 'chat',
            extraction_id INTEGER,
            skill_name TEXT DEFAULT '',
            model TEXT DEFAULT '',
            filename TEXT DEFAULT '',
            image_path TEXT DEFAULT '',
            prompt TEXT DEFAULT '',
            original_output TEXT DEFAULT '',
            corrected_output TEXT DEFAULT '',
            approved INTEGER DEFAULT 1,
            used_in_run_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS training_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            base_model TEXT DEFAULT 'qwen3.6:35b',
            output_model_name TEXT DEFAULT 'loomi-ft:latest',
            num_examples INTEGER DEFAULT 0,
            epochs INTEGER DEFAULT 3,
            learning_rate REAL DEFAULT 0.0002,
            status TEXT DEFAULT 'queued',
            dataset_path TEXT DEFAULT '',
            adapter_path TEXT DEFAULT '',
            log_text TEXT DEFAULT '',
            error_message TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            finished_at TIMESTAMP
        );
        """)

        cols = {r[1] for r in conn.execute("PRAGMA table_info(extractions)").fetchall()}
        if "prompt" not in cols:
            conn.execute("ALTER TABLE extractions ADD COLUMN prompt TEXT DEFAULT ''")
        if "meta_json" not in cols:
            conn.execute("ALTER TABLE extractions ADD COLUMN meta_json TEXT")
        hv_cols = {r[1] for r in conn.execute("PRAGMA table_info(home_visit_extractions)").fetchall()}
        if "display_applicant_id" not in hv_cols:
            conn.execute("ALTER TABLE home_visit_extractions ADD COLUMN display_applicant_id TEXT DEFAULT ''")
        if "user_id" not in hv_cols:
            conn.execute("ALTER TABLE home_visit_extractions ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL")
        fr_cols = {r[1] for r in conn.execute("PRAGMA table_info(fee_request_extractions)").fetchall()}
        for col, ddl in [
            ("user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL"),
            ("bank_json", "TEXT DEFAULT '{}'"),
            ("bill_json", "TEXT DEFAULT '{}'"),
            ("bonafide_json", "TEXT DEFAULT '{}'"),
            ("bank_doc_status", "TEXT DEFAULT ''"),
            ("bill_doc_status", "TEXT DEFAULT ''"),
            ("bonafide_doc_status", "TEXT DEFAULT ''"),
            ("ai_softcopy_status", "TEXT DEFAULT ''"),
            ("zoho_target_record_id", "TEXT DEFAULT ''"),
            ("zoho_push_status", "TEXT DEFAULT ''"),
            ("zoho_push_error", "TEXT DEFAULT ''"),
        ]:
            if col not in fr_cols:
                conn.execute(f"ALTER TABLE fee_request_extractions ADD COLUMN {col} {ddl}")
        ce_cols = {r[1] for r in conn.execute("PRAGMA table_info(college_extractions)").fetchall()}
        if "zoho_sync_status" not in ce_cols:
            conn.execute("ALTER TABLE college_extractions ADD COLUMN zoho_sync_status TEXT DEFAULT '{}'")

        scols = {r[1] for r in conn.execute("PRAGMA table_info(skilled_models)").fetchall()}
        for col, ddl in [
            ("mcp_connector_ids", "TEXT DEFAULT '[]'"),
            ("is_shared", "INTEGER DEFAULT 0"),
            ("shared_with", "TEXT DEFAULT '[]'"),
        ]:
            if col not in scols:
                conn.execute(f"ALTER TABLE skilled_models ADD COLUMN {col} {ddl}")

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
