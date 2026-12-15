"""
One-time (safe to re-run) copy of the whole "Factors_Score" sheet tab into
the Postgres `factors_score` table, plus a cell-by-cell verification.

The sheet is only READ - nothing in it is changed or deleted. Re-running is
harmless: rows already in Postgres are skipped (unique key run_date+account_id+run_timestamp).

    python automation/migrate_factors_to_postgres.py            # copy, then verify
    python automation/migrate_factors_to_postgres.py --verify   # verify only
"""

import argparse
import os
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

from dotenv import load_dotenv
from google.oauth2.service_account import Credentials
from googleapiclient.discovery import build

load_dotenv(Path(__file__).resolve().parent.parent / "server" / ".env")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import factors_db as fdb  # noqa: E402

SHEET_ID = os.environ["ENGAGEMENT_SHEET_ID"].strip()
TAB = "Factors_Score"
CHUNK = 20000


def sheets_client():
    creds = Credentials.from_service_account_info(
        {
            "client_email": os.environ["GOOGLE_CLIENT_EMAIL"].strip(),
            "private_key": os.environ["GOOGLE_PRIVATE_KEY"].strip().replace("\\n", "\n"),
            "token_uri": "https://oauth2.googleapis.com/token",
        },
        scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"],
    )
    return build("sheets", "v4", credentials=creds, cache_discovery=False)


def read_sheet_rows(sheets) -> list[list[str]]:
    """Every data row of the tab, in sheet order, read in chunks."""
    header = (
        sheets.spreadsheets()
        .values()
        .get(spreadsheetId=SHEET_ID, range=f"{TAB}!A1:O1")
        .execute()
        .get("values", [[]])[0]
    )
    if [h.strip() for h in header] != fdb.SHEET_HEADER:
        raise SystemExit(f"Unexpected sheet header, refusing to continue:\n  got      {header}\n  expected {fdb.SHEET_HEADER}")
    rows: list[list[str]] = []
    start = 2
    while True:
        got = (
            sheets.spreadsheets()
            .values()
            .get(spreadsheetId=SHEET_ID, range=f"{TAB}!A{start}:O{start + CHUNK - 1}")
            .execute()
            .get("values", [])
        )
        if not got:
            break
        rows.extend(got)
        print(f"  read sheet rows {start}..{start + len(got) - 1}")
        if len(got) < CHUNK:
            break
        start += CHUNK
    return rows


def norm_sheet(row: list[str]) -> tuple:
    p = fdb.row_to_params(row)
    return (p[0].isoformat(),) + tuple(p[1:6]) + (p[6],) + tuple(p[7:])


def norm_db(rec: tuple) -> tuple:
    out = list(rec)
    out[0] = rec[0].isoformat()
    out[6] = None if rec[6] is None else float(rec[6])
    return tuple(out)


def verify(conn, rows: list[list[str]]) -> bool:
    print("\nVerifying every cell against the sheet...")
    sheet = {}
    dup_keys = 0
    for r in rows:
        if len(r) < 3 or not (r[0] or "").strip() or not (r[2] or "").strip():
            continue
        n = norm_sheet(r)
        k = (n[0], n[2], n[1])
        if k in sheet:
            dup_keys += 1
            continue
        sheet[k] = n
    with conn.cursor() as cur:
        cur.execute(f"SELECT {', '.join(fdb.DB_COLUMNS)} FROM factors_score")
        db = {}
        for rec in cur:
            n = norm_db(rec)
            db[(n[0], n[2], n[1])] = n

    missing = [k for k in sheet if k not in db]
    extra = [k for k in db if k not in sheet]
    different = [k for k in sheet if k in db and sheet[k] != db[k]]

    per_day_sheet = Counter(k[0] for k in sheet)
    per_day_db = Counter(k[0] for k in db)
    print(f"  sheet unique rows: {len(sheet):,}   (exact duplicate rows in sheet: {dup_keys})")
    print(f"  database rows:     {len(db):,}")
    print(f"  days: sheet {len(per_day_sheet)}  db {len(per_day_db)}")
    bad_days = [d for d in per_day_sheet if per_day_sheet[d] != per_day_db.get(d, 0)]
    print(f"  days with a different row count: {len(bad_days)}")
    print(f"  rows missing from database: {len(missing)}   extra in database: {len(extra)}   cells differing: {len(different)}")
    for k in different[:5]:
        print("   DIFF", k, "\n     sheet:", sheet[k], "\n     db:   ", db[k])
    ok = not missing and not bad_days and not different
    print("\nVERIFIED: every sheet row is in the database, cell for cell." if ok else "\nVERIFICATION FAILED - see above.")
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify", action="store_true", help="Only verify, don't copy")
    args = ap.parse_args()

    t0 = time.time()
    print("Reading the Factors_Score sheet (read-only)...")
    rows = read_sheet_rows(sheets_client())
    print(f"  {len(rows):,} sheet rows read in {time.time() - t0:.0f}s")

    conn = fdb.connect()
    fdb.ensure_schema(conn)

    if not args.verify:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM factors_score")
            before = cur.fetchone()[0]
        usable = [r for r in rows if len(r) >= 3 and (r[0] or "").strip() and (r[2] or "").strip()]
        print(f"Copying {len(usable):,} rows into Postgres ({len(rows) - len(usable)} blank/invalid rows ignored)...")
        t1 = time.time()
        fdb.insert_rows(conn, usable)
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM factors_score")
            after = cur.fetchone()[0]
        print(f"  rows before {before:,}, after {after:,} (+{after - before:,}) in {time.time() - t1:.0f}s")

    ok = verify(conn, rows)

    with conn.cursor() as cur:
        cur.execute("SELECT pg_size_pretty(pg_total_relation_size('factors_score')), pg_size_pretty(pg_database_size(current_database()))")
        tbl, dbsz = cur.fetchone()
        cur.execute("SELECT min(run_date), max(run_date), count(DISTINCT run_date), count(*) FROM factors_score")
        lo, hi, days, n = cur.fetchone()
    print(f"\nTable size (data + indexes): {tbl}   whole database: {dbsz}")
    print(f"Range: {lo} .. {hi}  ({days} days, {n:,} rows, ~{n // max(days, 1):,}/day)")
    conn.close()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
