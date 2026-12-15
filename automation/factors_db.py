"""
Shared Postgres (Neon) helpers for the Factors score history.

The history used to live only in the "Factors_Score" Google Sheet tab, which
grows by ~6,200 rows a night and is capped by Sheets' 10M-cell limit. This
table holds the same rows (all 15 columns) in Postgres. The sheet is left
untouched; nothing here ever deletes or rewrites existing rows.

Append-only, like the sheet: a day that was run twice (a catch-up run plus
the regular one) keeps BOTH snapshots, told apart by run_timestamp. Readers
take the latest run_timestamp per (run_date, account_id) - exactly what the
dashboard did with the sheet, where the later row won.
"""

import os
from datetime import date

import psycopg

# Sheet header -> table column, in sheet column order (A..O).
SHEET_HEADER = [
    "run_date",
    "run_timestamp",
    "account_id",
    "account_name",
    "domain",
    "Engagement Level",
    "Factors Engagement Score",
    "Factors Engagement Score Bucket",
    "Factors Identified Account",
    "Factors SDR Tracker",
    "Last Engagement Date",
    "Top Engagement Signals",
    "Interest Groups",
    "Research Intents",
    "Customer Engagement (Uber Account)",
]

DB_COLUMNS = [
    "run_date",
    "run_timestamp",
    "account_id",
    "account_name",
    "domain",
    "engagement_level",
    "engagement_score",
    "score_bucket",
    "identified_account",
    "sdr_tracker",
    "last_engagement_date",
    "top_engagement_signals",
    "interest_groups",
    "research_intents",
    "uber_account",
]

SCHEMA = """
CREATE TABLE IF NOT EXISTS factors_score (
    run_date               date    NOT NULL,
    run_timestamp          text    NOT NULL,
    account_id             text    NOT NULL,
    account_name           text    NOT NULL DEFAULT '',
    domain                 text    NOT NULL DEFAULT '',
    engagement_level       text    NOT NULL DEFAULT '',
    engagement_score       numeric,
    score_bucket           text    NOT NULL DEFAULT '',
    identified_account     text    NOT NULL DEFAULT '',
    sdr_tracker            text    NOT NULL DEFAULT '',
    last_engagement_date   text    NOT NULL DEFAULT '',
    top_engagement_signals text    NOT NULL DEFAULT '',
    interest_groups        text    NOT NULL DEFAULT '',
    research_intents       text    NOT NULL DEFAULT '',
    uber_account           text    NOT NULL DEFAULT '',
    PRIMARY KEY (run_date, account_id, run_timestamp)
);
CREATE INDEX IF NOT EXISTS factors_score_account_idx ON factors_score (account_id, run_date);
"""

INSERT_SQL = (
    f"INSERT INTO factors_score ({', '.join(DB_COLUMNS)}) VALUES ({', '.join(['%s'] * len(DB_COLUMNS))}) "
    "ON CONFLICT (run_date, account_id, run_timestamp) DO NOTHING"
)


def connect() -> psycopg.Connection:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL is not set")
    return psycopg.connect(url, connect_timeout=30)


def ensure_schema(conn: psycopg.Connection) -> None:
    with conn.cursor() as cur:
        cur.execute(SCHEMA)
    conn.commit()


def to_score(v: str):
    v = (v or "").strip()
    if v == "":
        return None
    try:
        return float(v)
    except ValueError:
        return None


def row_to_params(row: list) -> tuple:
    """One sheet row (list of strings, possibly short) -> INSERT parameters."""
    r = [("" if c is None else str(c)) for c in row] + [""] * (len(DB_COLUMNS) - len(row))
    r = r[: len(DB_COLUMNS)]
    return (
        date.fromisoformat(r[0].strip()),
        r[1],
        r[2].strip(),
        r[3],
        r[4],
        r[5],
        to_score(r[6]),
        r[7],
        r[8],
        r[9],
        r[10],
        r[11],
        r[12],
        r[13],
        r[14],
    )


def insert_rows(conn: psycopg.Connection, rows: list[list], batch: int = 2000) -> int:
    """Inserts rows, skipping any (run_date, account_id) already present. Returns rows newly inserted."""
    inserted = 0
    with conn.cursor() as cur:
        for i in range(0, len(rows), batch):
            params = [row_to_params(r) for r in rows[i : i + batch]]
            cur.executemany(INSERT_SQL, params)
            inserted += cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
    conn.commit()
    return inserted
