import type { LinkedinMetrics, RankEntry } from "./api";

export interface ScoreMetric {
  key: string;
  label: string;
  getValue: (
    accountId: string,
    ranks: Record<string, RankEntry>,
    li: Record<string, LinkedinMetrics> | undefined
  ) => number;
}

/**
 * Engagement Score - a plain sum of every marketing-side touchpoint count for
 * the selected week: website sessions, email opens/clicks, WhatsApp
 * read/clicked/replied, LinkedIn organic/paid engagements and paid clicks.
 * Raw counts, added together, no weighting or percentile conversion.
 *
 * LinkedIn impressions are excluded from that plain sum and counted
 * differently instead, since a single impression is a far weaker signal than
 * any of the other touchpoints and would otherwise swamp the total just by
 * being a much bigger raw number: every full 500 impressions (organic + paid
 * combined) contributes 1 point - 500 impressions = 1, 1000 = 2, 1500 = 3,
 * and so on (Math.floor(impressions / 500)).
 *
 * NOTE: this is the marketing/LinkedIn part only. The Score shown in the table
 * is the consolidated one below (computeConsolidatedScores), which adds MDR, SDR
 * and Sales outreach on top. The old reasoning that follows no longer applies:
 * MDR and Sales outreach (Outreach.io touches) were once excluded from this score.
 * The score's job is to tell MDR/Sales WHICH accounts to prioritize based on
 * how marketing has already engaged them - it can't also be influenced by
 * MDR/Sales' own outreach, or an account would be able to score itself up
 * just by getting called or emailed, which inverts the cause-and-effect this
 * score exists to drive.
 */
/**
 * Form activity is a far stronger buying signal than a page view or an email
 * open: a submit is the actual conversion (demo request, event registration)
 * and a fill is someone who got as far as typing into a form, so they score
 * well above the 1-point opens/clicks. A submit is worth more than a call or
 * reply (3 points) since it's the prospect raising their own hand.
 */
export const FORM_FILL_POINTS = 3;
export const FORM_SUBMIT_POINTS = 10;
/** One person from the account at one dated event (registered or attended). */
/** Signed up but hasn't shown up (yet) - a smaller signal than attending. */

export const SCORE_METRICS: ScoreMetric[] = [
  { key: "websiteSessions", label: "Website sessions", getValue: (id, r) => r[id]?.websiteSessions ?? 0 },
  { key: "formFills", label: `Form not submitted (${FORM_FILL_POINTS} pts each)`, getValue: (id, r) => (r[id]?.formFills ?? 0) * FORM_FILL_POINTS },
  { key: "formSubmits", label: `Form submits (${FORM_SUBMIT_POINTS} pts each)`, getValue: (id, r) => (r[id]?.formSubmits ?? 0) * FORM_SUBMIT_POINTS },
  { key: "emailOpens", label: "Email opens", getValue: (id, r) => r[id]?.emailOpens ?? 0 },
  { key: "emailClicks", label: "Email clicks", getValue: (id, r) => r[id]?.emailClicks ?? 0 },
  { key: "waRead", label: "WhatsApp read", getValue: (id, r) => r[id]?.waRead ?? 0 },
  { key: "waClicked", label: "WhatsApp clicked", getValue: (id, r) => r[id]?.waClicked ?? 0 },
  { key: "waReplied", label: "WhatsApp replied", getValue: (id, r) => r[id]?.waReplied ?? 0 },
];

/**
 * LinkedIn paid score: (paid impressions / 500) + (paid clicks * 3).
 * A paid click is a deliberate, costly action (the account left the ad to
 * visit the site) so it's weighted heavily; impressions are a cheap reach
 * signal, weighted at 1 point per 500.
 */
export function linkedinPaidScore(li: LinkedinMetrics | undefined): number {
  const impressions = li?.paidImpressions ?? 0;
  const clicks = li?.paidClicks ?? 0;
  return impressions / 500 + clicks * 3;
}

/**
 * LinkedIn organic score: (organic impressions / 500) + (sqrt(organic
 * engagement) * 3).
 *
 * Organic engagement (likes/comments/shares combined, per Factors.ai) is a
 * much weaker, much higher-volume signal than a paid click - a single viral
 * post can rack up hundreds of low-effort likes with no real buying intent
 * behind it. A linear x*3 multiplier (mirroring the paid formula) let one
 * post's engagement count dominate an account's score. sqrt() gives
 * diminishing returns instead: going from 10 to 1000 engagements no longer
 * multiplies the score by 100x, which better reflects that raw engagement
 * volume isn't linearly proportional to intent.
 */
export function linkedinOrganicScore(li: LinkedinMetrics | undefined): number {
  const impressions = li?.organicImpressions ?? 0;
  const engagement = li?.organicEngagements ?? 0;
  return impressions / 500 + Math.sqrt(engagement) * 3;
}

/**
 * Percentile rank (0-100) of each value within the array, where ZERO always
 * gets percentile 0 no matter how many other accounts also happen to be
 * zero. This deviates from the textbook "average rank of ties" convention
 * on purpose: these touchpoints are extremely sparse (most accounts are
 * literally inactive on any given channel), so a huge tied-at-zero block
 * would otherwise land around the 40-50th percentile - the tied group's
 * "average rank" sits in the middle of wherever that block falls, not at
 * the floor. That's correct statistics but wrong for this score's meaning:
 * an account with zero activity on a metric should contribute zero to it,
 * not something that reads as "roughly average." Confirmed as a real bug
 * from live data: an account with literal zero on every single touchpoint
 * scored 49.2/100 before this fix.
 *
 * Still used for the multi-metric "top accounts by" quick-sort feature (to
 * put differently-scaled metrics on a comparable footing), and to color the
 * Score pill relative to this week's other accounts - no longer used to
 * compute the Score number itself, which is a plain sum (see
 * computeEngagementScores).
 */
export function percentileRanks(values: number[]): number[] {
  const n = values.length;
  const result = new Array<number>(n).fill(0);

  const nonZero = [];
  for (let i = 0; i < n; i++) {
    if (values[i] > 0) nonZero.push(i);
  }
  const nz = nonZero.length;
  if (nz === 0) return result; // everyone's zero - already all 0
  if (nz === 1) {
    result[nonZero[0]] = 100;
    return result;
  }

  const order = [...nonZero].sort((a, b) => values[a] - values[b]);
  let i = 0;
  while (i < nz) {
    let j = i;
    while (j + 1 < nz && values[order[j + 1]] === values[order[i]]) j++;
    const avgRank = (i + j) / 2;
    const pct = (avgRank / (nz - 1)) * 100;
    for (let k = i; k <= j; k++) result[order[k]] = pct;
    i = j + 1;
  }
  return result;
}

/**
 * Engagement Score per account for the given week: the plain sum of every
 * metric in SCORE_METRICS, plus LinkedIn impression points
 * (floor(impressions / 500)). Unbounded, not 0-100 - callers that need a
 * relative "how hot is this vs. everyone else this week" read (e.g. the
 * Score pill's color) should run this through percentileRanks separately.
 */
export function computeEngagementScores(
  accountIds: string[],
  ranks: Record<string, RankEntry>,
  liMetrics: Record<string, LinkedinMetrics> | undefined
): Record<string, number> {
  const scores: Record<string, number> = {};
  accountIds.forEach((id) => {
    let sum = 0;
    for (const m of SCORE_METRICS) sum += m.getValue(id, ranks, liMetrics);

    const li = liMetrics?.[id];
    // Rounded to a whole number for display - the LinkedIn paid/organic
    // formulas (impressions/500, sqrt(engagement)) are inherently fractional,
    // but the Score pill is meant to read as a single priority number, not a
    // decimal.
    scores[id] = Math.round(sum + linkedinPaidScore(li) + linkedinOrganicScore(li));
  });
  return scores;
}

/**
 * Outreach-side score (MDR / SDR / Sales tabs): same idea as the marketing
 * Score, a plain weighted sum of that group's touchpoints for the selected
 * weeks. Opens and clicks match the marketing weight (1 point each); a reply
 * or a call is a deliberate human response/conversation so it's worth 3
 * (same weight as a LinkedIn paid click). "Email out" is rep effort, not
 * prospect interest, so it scores 0 - otherwise sending more mail would
 * raise an account's score on its own.
 */
export const OUTREACH_SCORE_WEIGHTS = {
  EmailOut: 0,
  EmailOpened: 1,
  EmailClicked: 1,
  EmailReplied: 3,
  Calls: 3,
} as const;

export type OutreachPrefix = "mdr" | "sdr" | "sales";

export function computeOutreachScores(
  accountIds: string[],
  ranks: Record<string, RankEntry>,
  prefix: OutreachPrefix
): Record<string, number> {
  const scores: Record<string, number> = {};
  accountIds.forEach((id) => {
    const r = ranks[id] as unknown as Record<string, number> | undefined;
    let sum = 0;
    for (const [suffix, weight] of Object.entries(OUTREACH_SCORE_WEIGHTS)) {
      sum += (r?.[`${prefix}${suffix}`] ?? 0) * weight;
    }
    scores[id] = sum;
  });
  return scores;
}

/**
 * Consolidated Score shown on every tab: marketing + LinkedIn score plus the
 * MDR, SDR and Sales outreach scores, so the same accounts rank at the top
 * whichever tab leadership is looking at.
 */
export function computeConsolidatedScores(
  accountIds: string[],
  ranks: Record<string, RankEntry>,
  liMetrics: Record<string, LinkedinMetrics> | undefined
): Record<string, number> {
  const marketing = computeEngagementScores(accountIds, ranks, liMetrics);
  const mdr = computeOutreachScores(accountIds, ranks, "mdr");
  const sdr = computeOutreachScores(accountIds, ranks, "sdr");
  const sales = computeOutreachScores(accountIds, ranks, "sales");
  const scores: Record<string, number> = {};
  for (const id of accountIds) scores[id] = marketing[id] + mdr[id] + sdr[id] + sales[id];
  return scores;
}
