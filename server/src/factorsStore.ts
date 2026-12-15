import pg from "pg";
import { createCachedLoader } from "./cache.js";
import { getFactorsScoreIndex, type FactorsScoreRow } from "./googleSheets.js";

/**
 * Where the Factors.ai daily history is read from.
 *
 * Normally Postgres (Neon): the `factors_score` table, filled every night by
 * automation/factors_score_sync.py. Nothing is loaded into memory up front -
 * the dashboard asks for exactly one day, or one account's history, and gets
 * only those rows. (The old way read the whole, ever-growing Google Sheet tab
 * into memory: ~15s and ~100MB at startup, and it hits Sheets' 10M-cell cap.)
 *
 * If DATABASE_URL is not set, falls back to the legacy "Factors_Score" sheet
 * tab so a deploy that doesn't have the variable yet keeps working instead of
 * going blank. That fallback is logged loudly and can be deleted once the
 * variable is set everywhere.
 */
export type { FactorsScoreRow };

const DATABASE_URL = (process.env.DATABASE_URL ?? "").trim();
export const factorsFromDatabase = DATABASE_URL !== "";

let pool: pg.Pool | null = null;
function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 20_000,
    });
    // An idle client erroring (e.g. Neon suspending the compute) must not crash the process.
    pool.on("error", (err) => console.error("[factors-db] idle client error:", err.message));
  }
  return pool;
}

if (!factorsFromDatabase) {
  console.warn("[factors] DATABASE_URL is not set - reading Factors history from the Google Sheet (legacy fallback).");
}

type Row = { run_date: string; account_id: string; engagement_level: string; engagement_score: string | null; top_engagement_signals: string };

function toRow(r: Row): FactorsScoreRow {
  const score = r.engagement_score === null ? null : Number(r.engagement_score);
  return {
    runDate: r.run_date,
    accountId: r.account_id,
    engagementLevel: r.engagement_level,
    engagementScore: score !== null && Number.isFinite(score) ? score : null,
    topEngagementSignals: r.top_engagement_signals,
  };
}

const COLS = `to_char(run_date, 'YYYY-MM-DD') AS run_date, account_id, engagement_level, engagement_score, top_engagement_signals`;

/** Every run date present, ascending - a few dozen strings. */
const datesLoader = createCachedLoader(
  "factors-dates",
  async (): Promise<string[]> => {
    if (!factorsFromDatabase) return (await getFactorsScoreIndex()).dates;
    const res = await getPool().query<{ d: string }>(
      `SELECT DISTINCT to_char(run_date, 'YYYY-MM-DD') AS d FROM factors_score ORDER BY d`
    );
    return res.rows.map((r) => r.d);
  },
  { ttlMs: 5 * 60 * 1000, maxStaleMs: 60 * 60 * 1000 }
);

export function getFactorsDates(): Promise<string[]> {
  return datesLoader.get();
}

// Per-day cache. A day can be run more than once (catch-up + regular run);
// the latest run_timestamp per account wins - same as the sheet, where the
// later row overwrote the earlier one.
const DAY_CACHE_MAX = 40;
const dayCache = new Map<string, { loadedAt: number; rows: FactorsScoreRow[] }>();
const dayInFlight = new Map<string, Promise<FactorsScoreRow[]>>();

function dayTtl(date: string): number {
  // The newest days can still gain a (re)run; older ones are permanent.
  const ageDays = (Date.now() - Date.parse(`${date}T00:00:00Z`)) / 86_400_000;
  return ageDays < 3 ? 5 * 60 * 1000 : 6 * 60 * 60 * 1000;
}

async function loadDay(date: string): Promise<FactorsScoreRow[]> {
  if (!factorsFromDatabase) return (await getFactorsScoreIndex()).byDate.get(date) ?? [];
  const res = await getPool().query<Row>(
    `SELECT DISTINCT ON (account_id) ${COLS}
       FROM factors_score
      WHERE run_date = $1
      ORDER BY account_id, run_timestamp DESC`,
    [date]
  );
  return res.rows.map(toRow);
}

/** One account row per account for a single day (latest run of that day). */
export async function getFactorsDay(date: string): Promise<FactorsScoreRow[]> {
  const hit = dayCache.get(date);
  if (hit && Date.now() - hit.loadedAt < dayTtl(date)) return hit.rows;
  const running = dayInFlight.get(date);
  if (running) return running;
  const p = loadDay(date)
    .then((rows) => {
      dayCache.set(date, { loadedAt: Date.now(), rows });
      while (dayCache.size > DAY_CACHE_MAX) {
        const oldest = dayCache.keys().next().value as string;
        dayCache.delete(oldest);
      }
      return rows;
    })
    .catch((err) => {
      // A stale copy beats an error page if the database hiccups.
      if (hit) return hit.rows;
      throw err;
    })
    .finally(() => dayInFlight.delete(date));
  dayInFlight.set(date, p);
  return p;
}

/** One account's day-by-day history, oldest first (latest run of each day). */
export async function getFactorsAccountHistory(accountId: string): Promise<FactorsScoreRow[]> {
  if (!factorsFromDatabase) return (await getFactorsScoreIndex()).byAccount.get(accountId) ?? [];
  const res = await getPool().query<Row>(
    `SELECT DISTINCT ON (run_date) ${COLS}
       FROM factors_score
      WHERE account_id = $1
      ORDER BY run_date, run_timestamp DESC`,
    [accountId]
  );
  return res.rows.map(toRow);
}

/** Warms the small things the first screen needs: the date list and the newest day. */
export async function prewarmFactors(): Promise<void> {
  const dates = await getFactorsDates();
  const latest = dates.at(-1);
  if (latest) await getFactorsDay(latest);
}
