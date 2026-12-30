from storage_invites import INVITES_TABLE

_TRIAL_USAGE = """CREATE TABLE IF NOT EXISTS trial_usage (
    day TEXT NOT NULL,
    pool TEXT NOT NULL DEFAULT 'open',
    calls INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, pool)
)"""

_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        bible TEXT NOT NULL DEFAULT '',
        lore TEXT NOT NULL DEFAULT '[]',
        summary TEXT NOT NULL DEFAULT '',
        summary_upto INTEGER NOT NULL DEFAULT 0,
        last_usage INTEGER,
        system_prompt TEXT NOT NULL DEFAULT '',
        temperature REAL,
        top_p REAL,
        frequency_penalty REAL,
        max_tokens INTEGER,
        profile_id TEXT,
        model TEXT,
        context_window INTEGER,
        settings_rev INTEGER NOT NULL DEFAULT 0,
        owner TEXT,
        pinned_at TEXT,
        archived_at TEXT
    )""",
    """CREATE TABLE IF NOT EXISTS messages (
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created TEXT NOT NULL,
        images TEXT NOT NULL DEFAULT '[]',
        sources TEXT NOT NULL DEFAULT '[]',
        query TEXT,
        PRIMARY KEY (chat_id, seq)
    ) WITHOUT ROWID""",
    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    """CREATE TABLE IF NOT EXISTS generations (
        chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        pid INTEGER NOT NULL,
        expires REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        created TEXT NOT NULL,
        disabled INTEGER NOT NULL DEFAULT 0,
        is_admin INTEGER NOT NULL DEFAULT 0
    )""",
    """CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created TEXT,
        last_seen TEXT,
        expires TEXT
    )""",
    "CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)",
    INVITES_TABLE,
    "CREATE TABLE IF NOT EXISTS login_attempts (key TEXT, at REAL)",
    "CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts(key, at)",
    # Which sign-in belongs to which account. Only keyed hashes of the provider's subject id are stored.
    """CREATE TABLE IF NOT EXISTS identities (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        subject_hmac TEXT NOT NULL,
        UNIQUE (provider, subject_hmac)
    )""",
    "CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id)",
    # Tombstones: deliberately no user id and no cascade, so deleting an account does not hand its person a new trial.
    """CREATE TABLE IF NOT EXISTS trial_anchors (
        anchor_hmac TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        first_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS trials (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        call_limit INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL,
        pool TEXT NOT NULL DEFAULT 'open'
    )""",
    _TRIAL_USAGE,
    # One-time codes the native app trades for a session. Only the code's hash is kept, never the code.
    """CREATE TABLE IF NOT EXISTS app_login_codes (
        code_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        challenge TEXT NOT NULL,
        expires_at REAL NOT NULL
    )""",
]

# Run after the column upgrade in _init: on a database that predates `owner` the index cannot exist before the column does.
_INDEXES = ["CREATE INDEX IF NOT EXISTS chats_owner ON chats(owner)"]

_UPDATABLE = {
    "title", "updated", "bible", "lore", "summary", "summary_upto", "last_usage", "system_prompt",
    "temperature", "top_p", "frequency_penalty", "max_tokens", "profile_id", "model", "context_window",
}  # fmt: skip
