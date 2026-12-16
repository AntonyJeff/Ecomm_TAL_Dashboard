import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  fetchAccounts,
  fetchContactCounts,
  fetchLinkedinSnapshots,
  fetchFactorsScores,
  fetchRank,
  mergeRankMaps,
  EMPTY_RANK_ENTRY,
  TOUCHPOINTS,
  TOUCHPOINT_SOURCE,
  type DateRange,
  type FactorsSnapshot,
  type LinkedinMetrics,
  type LinkedinSnapshot,
  type RankEntry,
  type TouchpointKey,
} from "./api";
import type { SheetAccount } from "./types";
import { monthWeeks, currentWeekNumber, monthValueOf, monthOptionsRange } from "./weeks";
import { WeekMultiSelect } from "./components/WeekMultiSelect";
import { ContactsModal } from "./components/ContactsModal";
import { TouchpointEventsModal } from "./components/TouchpointEventsModal";
import { WebsiteSessionsModal } from "./components/WebsiteSessionsModal";
import { FormEventsModal } from "./components/FormEventsModal";
import { OpportunitiesModal } from "./components/OpportunitiesModal";
import { CustomerModal } from "./components/CustomerModal";
import { FactorsHistoryModal } from "./components/FactorsHistoryModal";
import { ColumnFilter } from "./components/ColumnFilter";
import { applyTheme } from "./theme";
import { ModernSelect } from "./components/ModernSelect";
import { FactorSpikeCard } from "./components/FactorSpikeCard";
import { HoverCell } from "./components/HoverCell";
import { computeConsolidatedScores, percentileRanks } from "./score";
import { ZenoLoader } from "./components/ZenoLoader";
import { MetricMultiSelect } from "./components/MetricMultiSelect";
import { loadPersistedState, savePersistedState } from "./persist";

/** Account status filter: which tag (if any) the account carries beside its name. */
const ACCOUNT_STATUS_OPTIONS = ["Customer", "Opportunity", "No tag"];
const statusOf = (a: { accountTag?: "customer" | "opportunity" }) =>
  a.accountTag === "customer" ? "Customer" : a.accountTag === "opportunity" ? "Opportunity" : "No tag";

const PAGE_SIZE_OPTIONS = [100, 200, 500, 1000] as const;
const DEFAULT_PAGE_SIZE = 100;
const TOUCHPOINT_KEYS = Object.keys(TOUCHPOINTS) as TouchpointKey[];

// The four effort groups shown as distinct, clearly-labeled sections in the
// table, left to right: Marketing (what marketing sent/ran) first, then the
// funnel order MDR -> SDR -> Sales (all three from Outreach.io, split by who
// owns the Task).
const MARKETING_TOUCHPOINT_KEYS = TOUCHPOINT_KEYS.filter((k) => TOUCHPOINT_SOURCE[k] === "marketing");
const MDR_TOUCHPOINT_KEYS = TOUCHPOINT_KEYS.filter((k) => TOUCHPOINT_SOURCE[k] === "mdr");
const SDR_TOUCHPOINT_KEYS = TOUCHPOINT_KEYS.filter((k) => TOUCHPOINT_SOURCE[k] === "sdr");
const SALES_TOUCHPOINT_KEYS = TOUCHPOINT_KEYS.filter((k) => TOUCHPOINT_SOURCE[k] === "sales");

// UI TRIAL (branch: redesign-tabbed-kpi): column groups used to all sit side
// by side, needing constant horizontal scrolling to compare Marketing vs.
// LinkedIn vs. MDR vs. SDR vs. Sales. This swaps that for a tab switcher -
// one group's columns shown at a time, frozen columns unaffected - plus a KPI
// strip above the table so a quick glance doesn't require picking a tab at
// all. If this doesn't work out, `git checkout main` throws it all away
// cleanly since it was built on its own branch.
type GroupTab = "marketing" | "linkedin" | "mdr" | "sdr" | "sales";
const GROUP_TABS: { key: GroupTab; label: string }[] = [
  { key: "marketing", label: "Marketing" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "mdr", label: "MDR" },
  { key: "sdr", label: "SDR" },
  { key: "sales", label: "Sales" },
];

const LINKEDIN_COLUMNS: { key: keyof LinkedinMetrics; label: string }[] = [
  { key: "organicImpressions", label: "LI Organic Impr." },
  { key: "organicEngagements", label: "LI Organic Eng." },
  { key: "paidImpressions", label: "LI Paid Impr." },
  { key: "paidEngagements", label: "LI Paid Eng." },
  { key: "paidClicks", label: "LI Paid Clicks" },
];

/**
 * One-click "top accounts by X" engagement filter - deliberately NOT every
 * metric the table tracks. Per explicit request: only the signals that
 * actually indicate real intent (replies, clicks, answered calls, and the
 * two website intent tiers) - not passive/low-value ones like "opened",
 * "sent", "read", or raw impressions, which have their own dedicated column
 * already but don't belong in a "show me who's engaged" quick filter.
 */
type SortOption =
  | { key: string; label: string; group: string; kind: "touchpoint"; tKey: TouchpointKey }
  | { key: string; label: string; group: string; kind: "linkedin"; liKey: keyof LinkedinMetrics }
  | { key: string; label: string; group: string; kind: "rank"; rKey: "formFills" | "formSubmits" }
  | { key: "highIntent" | "mediumIntent"; label: string; group: string; kind: "intent" };

const SOURCE_GROUP_LABEL: Record<string, string> = {
  marketing: "Marketing",
  mdr: "MDR",
  sdr: "SDR",
  sales: "Sales",
};

// Clicked/replied/answered-call only - the "someone responded" tier, not the
// "something was sent/opened/read" tier (emailOpens, waRead, *EmailOut,
// *EmailOpened are intentionally left out of this list).
const HIGH_VALUE_TOUCHPOINT_KEYS: TouchpointKey[] = [
  "emailClicks",
  "waReplied",
  "waClicked",
  "mdrEmailClicked",
  "mdrEmailReplied",
  "mdrCalls",
  "sdrEmailClicked",
  "sdrEmailReplied",
  "sdrCalls",
  "salesEmailClicked",
  "salesEmailReplied",
  "salesCalls",
];

// Same idea for LinkedIn - engagements/clicks, not raw impressions.
const HIGH_VALUE_LINKEDIN_COLUMNS = LINKEDIN_COLUMNS.filter((c) =>
  (["organicEngagements", "paidEngagements", "paidClicks"] as (keyof LinkedinMetrics)[]).includes(c.key)
);

const SORT_OPTIONS: SortOption[] = [
  ...HIGH_VALUE_TOUCHPOINT_KEYS.map(
    (k): SortOption => ({
      key: k,
      label: TOUCHPOINTS[k],
      group: SOURCE_GROUP_LABEL[TOUCHPOINT_SOURCE[k]],
      kind: "touchpoint",
      tKey: k,
    })
  ),
  ...HIGH_VALUE_LINKEDIN_COLUMNS.map(
    (c): SortOption => ({ key: `li_${c.key}`, label: c.label, group: "LinkedIn", kind: "linkedin", liKey: c.key })
  ),
  { key: "formFills", label: "Form not submitted", group: "Marketing", kind: "rank", rKey: "formFills" },
  { key: "formSubmits", label: "Form submits", group: "Marketing", kind: "rank", rKey: "formSubmits" },
  { key: "highIntent", label: "🔥 High-intent pages", group: "Intent", kind: "intent" },
  { key: "mediumIntent", label: "☀️ Medium-intent pages", group: "Intent", kind: "intent" },
];

/** Only meaningful for sort-able kinds - "intent" options are filters, handled separately (see the filtered useMemo). */
function sortOptionValue(
  opt: SortOption,
  accountId: string,
  ranks: Record<string, RankEntry>,
  liMetrics: Record<string, LinkedinMetrics> | undefined
): number {
  if (opt.kind === "touchpoint") return ranks[accountId]?.[opt.tKey] ?? 0;
  if (opt.kind === "linkedin") return liMetrics?.[accountId]?.[opt.liKey] ?? 0;
  if (opt.kind === "rank") return ranks[accountId]?.[opt.rKey] ?? 0;
  return 0;
}

/**
 * Click-to-sort-by-column identity - covers every touchpoint column shown
 * across all five tabs (unlike SORT_OPTIONS above, which deliberately omits
 * low-value columns like "opened"/"sent"/"read" since that's a curated
 * "show me who's engaged" quick filter, not a sort-everything mechanism).
 */
type ColumnSortKey =
  | { kind: "websiteSessions" }
  | { kind: "score" }
  | { kind: "rank"; field: "formFills" | "formSubmits" }
  | { kind: "touchpoint"; tKey: TouchpointKey }
  | { kind: "linkedin"; liKey: keyof LinkedinMetrics };

function columnSortKeyId(col: ColumnSortKey): string {
  if (col.kind === "websiteSessions") return "websiteSessions";
  if (col.kind === "score") return "score";
  if (col.kind === "rank") return `rank_${col.field}`;
  if (col.kind === "touchpoint") return `tp_${col.tKey}`;
  return `li_${col.liKey}`;
}

function columnSortValue(
  col: ColumnSortKey,
  accountId: string,
  ranks: Record<string, RankEntry>,
  liMetrics: Record<string, LinkedinMetrics> | undefined,
  scores?: Record<string, number> | null
): number {
  if (col.kind === "score") return scores?.[accountId] ?? 0;
  if (col.kind === "rank") return ranks[accountId]?.[col.field] ?? 0;
  if (col.kind === "websiteSessions") return ranks[accountId]?.websiteSessions ?? 0;
  if (col.kind === "touchpoint") return ranks[accountId]?.[col.tKey] ?? 0;
  return liMetrics?.[accountId]?.[col.liKey] ?? 0;
}

function parseMrr(v: string): number {
  const n = Number(String(v).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Renders a touchpoint/LinkedIn count as "–" for a real zero, so actual activity stands out instead of a page full of zeros. */
function fmtMetric(n: number | undefined): ReactNode {
  if (n === undefined) return "…";
  if (n === 0) return <span className="metric-zero">–</span>;
  return n;
}

function factorClass(level: string | undefined): string {
  if (level === "Hot") return "factor-hot";
  if (level === "Warm") return "factor-warm";
  if (level === "Cool") return "factor-cool";
  if (level === "Ice") return "factor-ice";
  return "factor-unscored";
}

/**
 * Official score thresholds Factors.ai's own "Engagement Category" grading
 * screen is configured with (Grade by: Score) - shown next to each level in
 * the Factor Score filter so it's clear what the label is SUPPOSED to mean,
 * even though real scored accounts don't always land cleanly inside these
 * bands (confirmed from live data - see the earlier staleness investigation).
 */
const FACTOR_LEVEL_SCORE_RANGE: Record<string, string> = {
  Hot: "50+ pts",
  Warm: "25-50 pts",
  Cool: "1-25 pts",
  Ice: "0-1 pts",
};

/** The month this dashboard went live - the month dropdown lists every month from here through the current real month, growing on its own as time passes. */
const DASHBOARD_START_MONTH = "2026-10";

type ModalState =
  | { kind: "contacts"; accountId: string; accountName: string }
  | { kind: "touchpoint"; touchpoint: TouchpointKey; accountId: string; accountName: string }
  | { kind: "website"; accountId: string; accountName: string }
  | { kind: "form"; formKind: "fills" | "submits"; accountId: string; accountName: string }
  | { kind: "factorsHistory"; accountId: string; accountName: string }
  | { kind: "opportunities"; accountId: string; accountName: string }
  | { kind: "customer"; accountId: string; accountName: string }
  | null;

export default function App() {
  // Restores week, filters, search, sort, and page from the last session in
  // this browser, so switching tabs/reloading to dig into something doesn't
  // throw away where you were. Read once at mount, not on every render.
  const persisted = useMemo(() => loadPersistedState(), []);
  // A month/week selection left over from a PAST calendar day is stale, not a
  // deliberate "remember my place" choice - without this check, whichever
  // week happened to be selected the last time the tab was open would stay
  // pinned forever (confirmed real bug: dashboard opened on Nov 11, a Week 3
  // day, still showed Week 2 because that was selected on Nov 8 and persisted
  // across the days in between). Same-day reloads still restore normally.
  const persistedIsFromToday = persisted.savedOnDate === todayIso();

  // Month dropdown lists every month from go-live through the current real
  // month - grows on its own as time passes, no manual upkeep. Weeks are
  // computed for whichever month is currently selected, not always "now".
  const monthOptions = useMemo(
    () => monthOptionsRange(DASHBOARD_START_MONTH, monthValueOf(new Date())),
    []
  );
  const [selectedMonth, setSelectedMonth] = useState(() =>
    persistedIsFromToday && persisted.month ? persisted.month : monthValueOf(new Date())
  );
  const weeks = useMemo(() => {
    const [y, m] = selectedMonth.split("-").map(Number);
    return monthWeeks(new Date(y, m - 1, 1));
  }, [selectedMonth]);

  // One or more weeks can be selected at once (touchpoint counts sum across
  // all of them - see mergeRankMaps). Defaults to just the current week.
  const [selectedWeekNums, setSelectedWeekNums] = useState<Set<number>>(
    () =>
      new Set(
        persistedIsFromToday && persisted.weekNums && persisted.weekNums.length > 0
          ? persisted.weekNums
          : [currentWeekNumber(weeks, todayIso())]
      )
  );

  function selectMonth(month: string) {
    setSelectedMonth(month);
  }

  // Switching months always lands back on the full month overview, not
  // whatever week number happened to be selected before (a "Week 2" from last
  // month means nothing in the new one). Skipped on first mount since the
  // initial state above already restored (or defaulted) correctly.
  const monthChangeIsFirstRun = useRef(true);
  useEffect(() => {
    if (monthChangeIsFirstRun.current) {
      monthChangeIsFirstRun.current = false;
      return;
    }
    setSelectedWeekNums(new Set(weeks.map((w) => w.week)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMonth]);

  // Every selected week, grouped into contiguous date ranges (a selection
  // like Week 2 + Week 3 becomes one combined range; Week 1 + Week 3 becomes
  // two separate ranges) - lets touchpoint data be fetched correctly without
  // ever silently including an unselected week's days in between.
  const selectedRanges: DateRange[] = useMemo(() => {
    const picked = weeks.filter((w) => selectedWeekNums.has(w.week)).sort((a, b) => a.week - b.week);
    if (picked.length === 0) return [{ start: weeks[0]?.start ?? todayIso(), end: weeks[0]?.end ?? todayIso() }];
    const ranges: DateRange[] = [];
    let runStart = picked[0].start;
    let runEnd = picked[0].end;
    for (let i = 1; i < picked.length; i++) {
      if (picked[i].week === picked[i - 1].week + 1) {
        runEnd = picked[i].end;
      } else {
        ranges.push({ start: runStart, end: runEnd });
        runStart = picked[i].start;
        runEnd = picked[i].end;
      }
    }
    ranges.push({ start: runStart, end: runEnd });
    return ranges;
  }, [weeks, selectedWeekNums]);

  // Outer bounds of the full selection - used for display, "does this
  // include today" checks, and per-account drill-down modals (which show a
  // combined range rather than re-querying per sub-range, since a day or two
  // of overlap in a gap between non-contiguous weeks doesn't matter for a
  // human-readable event list the way it would for a summed count).
  const dateRange: DateRange = useMemo(
    () => ({ start: selectedRanges[0].start, end: selectedRanges[selectedRanges.length - 1].end }),
    [selectedRanges]
  );

  // Factor Score always reflects the latest selected week, never a sum -
  // Hot/Warm/Cool/Ice isn't something that can be combined across weeks.
  const latestRange: DateRange = selectedRanges[selectedRanges.length - 1];

  const isAllWeeksSelected = weeks.length > 0 && weeks.every((w) => selectedWeekNums.has(w.week));

  const [accounts, setAccounts] = useState<SheetAccount[]>([]);
  const [instanceUrl, setInstanceUrl] = useState<string>("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState(() => persisted.search ?? "");
  const [page, setPage] = useState(() => persisted.page ?? 0);
  const [pageSize, setPageSize] = useState(() =>
    persisted.pageSize && (PAGE_SIZE_OPTIONS as readonly number[]).includes(persisted.pageSize)
      ? persisted.pageSize
      : DEFAULT_PAGE_SIZE
  );
  const [contactCounts, setContactCounts] = useState<Record<string, number>>({});
  const [modal, setModal] = useState<ModalState>(null);

  const [ranks, setRanks] = useState<Record<string, RankEntry>>({});
  const [rankLoading, setRankLoading] = useState(false);
  const [rankForRange, setRankForRange] = useState<string | null>(null);

  const [liSnapshots, setLiSnapshots] = useState<LinkedinSnapshot[]>([]);
  const [liLoaded, setLiLoaded] = useState(false);

  const [factorsScores, setFactorsScores] = useState<Record<string, FactorsSnapshot>>({});
  const [factorsAsOfDate, setFactorsAsOfDate] = useState<string | null>(null);
  const [factorsIsLive, setFactorsIsLive] = useState(false);
  const [factorsForRange, setFactorsForRange] = useState<string | null>(null);

  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(new Set());
  const [selectedMrr, setSelectedMrr] = useState<Set<string>>(new Set());
  const [selectedFactorLevels, setSelectedFactorLevels] = useState<Set<string>>(new Set());
  const [selectedPriorities, setSelectedPriorities] = useState<Set<string>>(new Set());
  const [selectedStatuses, setSelectedStatuses] = useState<Set<string>>(() => {
    const restored = (persisted.statuses ?? []).filter((s) => ACCOUNT_STATUS_OPTIONS.includes(s));
    return new Set(restored.length > 0 ? restored : ACCOUNT_STATUS_OPTIONS);
  });
  const [sortMetrics, setSortMetrics] = useState<Set<string>>(() => new Set(persisted.sortMetrics ?? []));

  // Click-to-sort on a touchpoint column header (website sessions, any
  // Marketing/LinkedIn/MDR/SDR/Sales column): first click sorts that column
  // ascending, clicking the SAME column again flips to descending (and back),
  // clicking a DIFFERENT column starts that one fresh at ascending. Takes
  // priority over the Engagement Score / "sort by metric" default below,
  // since clicking a column header is a more specific, explicit choice.
  const [columnSort, setColumnSort] = useState<{ col: ColumnSortKey; direction: "asc" | "desc" } | null>(null);

  // UI trial (redesign-tabbed-kpi branch) state - see the GROUP_TABS comment above.
  const [activeTab, setActiveTab] = useState<GroupTab>(
    () => (persisted.groupTab as GroupTab) ?? "marketing"
  );

  // UI trial (redesign-tabbed-kpi branch): leadership wants light mode only
  // on this dashboard. Dark mode isn't deleted - the toggle, the theme.ts
  // logic, and every dark CSS variable are all still here, just not wired
  // up on this branch - this forces light every load, overriding whatever
  // theme was stored from earlier testing, without touching any of that.
  useEffect(() => {
    applyTheme("light");
  }, []);

  useEffect(() => {
    fetchAccounts()
      .then((r) => {
        setAccounts(r.accounts);
        setInstanceUrl(r.instanceUrl);
      })
      .catch((e) => setLoadError(String(e.message || e)));
  }, []);

  // LinkedIn exports land on a confirmed-irregular 4-6 day basis with no
  // fixed schedule, so there's no real "week" to pick for it - instead of a
  // second control, just load every snapshot seen so far once and auto-pick
  // whichever one applies to the selected Week below (one shared control).
  useEffect(() => {
    fetchLinkedinSnapshots()
      .then((r) => setLiSnapshots(r.snapshots))
      .catch((e) => setLoadError(String(e.message || e)))
      .finally(() => setLiLoaded(true));
  }, []);

  const LI_STALENESS_DAYS = 15;

  // The single rule that avoids the overlapping-window double-count problem:
  // always show exactly ONE snapshot's raw numbers, never sum snapshots
  // together. Pick whichever snapshot was the most recent one actually
  // AVAILABLE as of the end of the selected week - i.e. "the latest LinkedIn
  // read we had by then." Eligibility must use receivedDate, not asOfDate:
  // asOfDate is just the window's own end date, and the export for that
  // window doesn't land until several days later - e.g. the Oct 5-11 window
  // wasn't actually pushed until Oct 13, so it must NOT show up when viewing
  // the Oct 5-11 week itself (that would be showing data from the future
  // relative to that week). Using asOfDate for eligibility was the bug.
  //
  // Factors confirmed the export cadence is irregular (observed: Oct 13,
  // Oct 17, Oct 22 - gaps of 4-5 days) with no fixed schedule. 15 days is
  // ~3x the worst gap seen so far, used only as a staleness guard: if the
  // latest eligible snapshot is older than that, treat it as missing rather
  // than silently showing a month-old number as if it were current.
  const currentLiSnapshot = useMemo(() => {
    const eligible = liSnapshots.filter((s) => s.receivedDate <= dateRange.end);
    if (eligible.length === 0) return null;
    // Two exports can land on the same day - break the tie by the newer window.
    const latest = eligible.reduce((latest, s) =>
      s.receivedDate > latest.receivedDate || (s.receivedDate === latest.receivedDate && s.asOfDate > latest.asOfDate)
        ? s
        : latest
    );
    // Age is measured from today (IST) when the selected range runs into the
    // future - "All weeks" of the current month ends on the 31st, and counting
    // from that made a 2-day-old snapshot look 18 days stale and blanked the tab.
    const todayIst = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const ageFrom = dateRange.end < todayIst ? dateRange.end : todayIst;
    const ageDays = (Date.parse(ageFrom) - Date.parse(latest.receivedDate)) / 86400000;
    if (ageDays > LI_STALENESS_DAYS) return null;
    return latest;
  }, [liSnapshots, dateRange.end]);

  const regionOptions = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.marketingRegion).filter(Boolean))).sort(),
    [accounts]
  );
  const mrrOptions = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.potentialMrr).filter(Boolean))).sort(
      (a, b) => parseMrr(a) - parseMrr(b)
    ),
    [accounts]
  );

  // Column filters default to "everything selected" once the option lists
  // are known - but only the FIRST time, and only if there's no restored
  // selection from a previous session; otherwise this would stomp a
  // just-restored narrower filter back to "everything" on every load.
  const regionsInitialized = useRef(false);
  useEffect(() => {
    if (regionOptions.length === 0 || regionsInitialized.current) return;
    regionsInitialized.current = true;
    const restored = (persisted.regions ?? []).filter((r) => regionOptions.includes(r));
    setSelectedRegions(new Set(restored.length > 0 ? restored : regionOptions));
  }, [regionOptions, persisted]);

  const mrrInitialized = useRef(false);
  useEffect(() => {
    if (mrrOptions.length === 0 || mrrInitialized.current) return;
    mrrInitialized.current = true;
    const restored = (persisted.mrr ?? []).filter((m) => mrrOptions.includes(m));
    setSelectedMrr(new Set(restored.length > 0 ? restored : mrrOptions));
  }, [mrrOptions, persisted]);

  // Confirmed against the live Google Sheet (the same source every other
  // identifier column here comes from): P0/P1/P2/blank are the only values
  // this column ever holds across all 5,555 TAL accounts - "Not set" is the
  // bucket for blank. Live Salesforce can drift from this (one account was
  // found as P3 there, still P0 in the sheet), but this dashboard reflects
  // the sheet everywhere else, so the filter matches that, not live SF.
  const priorityOptions = useMemo(() => ["P0", "P1", "P2", "Not set"], []);
  const prioritiesInitialized = useRef(false);
  useEffect(() => {
    if (prioritiesInitialized.current) return;
    prioritiesInitialized.current = true;
    const restored = (persisted.priorities ?? []).filter((p) => priorityOptions.includes(p));
    setSelectedPriorities(new Set(restored.length > 0 ? restored : priorityOptions));
  }, [priorityOptions, persisted]);

  // Fixed list, not derived from data - these are the only values
  // Factors.ai's Engagement_Level__c picklist can hold, plus a bucket for
  // accounts Factors hasn't scored yet (blank level).
  const factorLevelOptions = useMemo(() => ["Hot", "Warm", "Cool", "Ice", "Not scored"], []);
  const factorLevelsInitialized = useRef(false);
  useEffect(() => {
    if (factorLevelsInitialized.current) return;
    factorLevelsInitialized.current = true;
    const restored = (persisted.factorLevels ?? []).filter((f) => factorLevelOptions.includes(f));
    setSelectedFactorLevels(new Set(restored.length > 0 ? restored : factorLevelOptions));
  }, [factorLevelOptions, persisted]);

  const rankRangeKey = selectedRanges.map((r) => `${r.start}|${r.end}`).join(",");
  const factorsRangeKey = `${latestRange.start}|${latestRange.end}`;
  const ranksReady = rankRangeKey === rankForRange;
  const factorsReady = factorsRangeKey === factorsForRange;
  const weekIncludesToday = dateRange.end >= todayIso();

  // Everything the first paint needs is in by the time all of these are
  // true. Before that, the table would otherwise render half-populated
  // (blank scores/touchpoints while ranks/factors are still in flight) -
  // people were scrolling past that mid-load state and assuming the
  // dashboard was broken rather than still loading.
  const appReady = accounts.length > 0 && ranksReady && factorsReady && liLoaded;

  // Latches true the first time appReady is hit, and never goes back to
  // false - this is what the full-screen loading gate below checks, NOT
  // appReady directly. appReady alone briefly goes false on every single
  // filter change too (switching month/week kicks off a fresh rank/factors
  // fetch), and a full month's worth of Salesforce data can legitimately
  // take 20s+ to come back - gating the WHOLE dashboard behind the loading
  // screen on every one of those would hide the table for that whole
  // stretch on every filter click, which read as "stuck in an infinite
  // loop" even though it was always going to finish eventually. Once the
  // dashboard has painted once, later refetches fall back to the table's
  // own per-cell "-" placeholders instead (same as before the loading
  // screen existed) rather than wiping the whole page again.
  const hasLoadedOnceRef = useRef(false);
  if (appReady) hasLoadedOnceRef.current = true;
  const showFullScreenLoader = !hasLoadedOnceRef.current && !appReady && !loadError;

  // After the first load, changing the week/month refetches the numbers. On a
  // fast connection that's instant, but over the network (e.g. combining
  // several weeks on the hosted site) it can take a few seconds, and the
  // table just showed placeholder dashes meanwhile. So an overlay with the
  // Zeno loading screen covers the page while the new period loads. It
  // only appears if the wait lasts more than a moment, so cached switches
  // don't flash it, and never when a load failed (loadError) so it can't
  // get stuck.
  const periodLoading = hasLoadedOnceRef.current && (!ranksReady || !factorsReady) && !loadError;
  const [showPeriodOverlay, setShowPeriodOverlay] = useState(false);
  useEffect(() => {
    if (!periodLoading) {
      setShowPeriodOverlay(false);
      return;
    }
    const delay = setTimeout(() => setShowPeriodOverlay(true), 250);
    return () => clearTimeout(delay);
  }, [periodLoading]);

  // The Engagement Score every account gets for the selected week - a plain
  // sum of marketing touchpoints (see score.ts for the full reasoning,
  // including how LinkedIn impressions are converted to points instead of
  // being summed directly). Needs every account's data at once since
  // LinkedIn metrics come from the shared snapshot, so it's recomputed
  // whenever the week's ranks or LinkedIn snapshot change.
  const engagementScores = useMemo(() => {
    if (!ranksReady) return null;
    return computeConsolidatedScores(
      accounts.map((a) => a.accountId),
      ranks,
      currentLiSnapshot?.metrics
    );
  }, [accounts, ranks, ranksReady, currentLiSnapshot]);

  // The Score is now an unbounded raw sum, not a 0-100 number, so the pill's
  // green/amber/pink color is driven by this week's PERCENTILE rank among
  // all accounts instead of a fixed threshold - "top third this week" always
  // means something, regardless of what the raw sum happens to total up to.
  const scoreTiers = useMemo(() => {
    if (!engagementScores) return null;
    const ids = accounts.map((a) => a.accountId);
    const pcts = percentileRanks(ids.map((id) => engagementScores[id] ?? 0));
    const tiers: Record<string, number> = {};
    ids.forEach((id, idx) => (tiers[id] = pcts[idx]));
    return tiers;
  }, [accounts, engagementScores]);

  // Ranking is a full scan (every touchpoint + website sessions for every
  // account), so it's fetched once per selected combination of weeks and
  // reused for every page/search/filter change. One fetch per contiguous
  // range, summed together - see mergeRankMaps.
  useEffect(() => {
    let cancelled = false;
    setRankLoading(true);
    Promise.all(selectedRanges.map((r) => fetchRank(r)))
      .then((results) => {
        if (cancelled) return;
        setRanks(mergeRankMaps(results.map((r) => r.ranks)));
        setRankForRange(rankRangeKey);
      })
      .catch((e) => !cancelled && setLoadError(String(e.message || e)))
      .finally(() => !cancelled && setRankLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rankRangeKey]);

  // Factor Score (Factors.ai Engagement Level + raw score) - independent
  // fetch from the Salesforce-Task rank scan above, since it comes from a
  // different source (the daily Factors_Score sheet, or live Salesforce for
  // today) and resolves per-period rather than counting anything. Always
  // uses the latest selected week, never a combined range - see latestRange.
  useEffect(() => {
    let cancelled = false;
    fetchFactorsScores(latestRange)
      .then((r) => {
        if (cancelled) return;
        setFactorsScores(r.byAccount);
        setFactorsAsOfDate(r.asOfDate);
        setFactorsIsLive(r.isLive);
        setFactorsForRange(factorsRangeKey);
      })
      .catch((e) => !cancelled && setLoadError(String(e.message || e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factorsRangeKey]);

  function toggleColumnSort(col: ColumnSortKey) {
    setColumnSort((prev) =>
      prev && columnSortKeyId(prev.col) === columnSortKeyId(col)
        ? { col, direction: prev.direction === "desc" ? "asc" : "desc" }
        : { col, direction: "desc" }
    );
  }

  function sortArrow(col: ColumnSortKey): string | null {
    if (!columnSort || columnSortKeyId(columnSort.col) !== columnSortKeyId(col)) return null;
    return columnSort.direction === "asc" ? "▲" : "▼";
  }

  /** "✕ Clear sort" pill shown right above the header of the column that is currently sorted. */
  function clearSortButton(col: ColumnSortKey) {
    if (!columnSort || columnSortKeyId(columnSort.col) !== columnSortKeyId(col)) return null;
    return (
      <button
        className="col-sort-clear-btn col-sort-clear-inline"
        title="Back to default view"
        onClick={(e) => {
          e.stopPropagation();
          setColumnSort(null);
        }}
      >
        ✕ Clear sort
      </button>
    );
  }

  // Lets someone pick several "top accounts by" metrics at once (e.g. most
  // email opens AND most website sessions) instead of only one at a time.
  // Each selected metric is percentile-ranked (same technique as the main
  // Engagement Score, so metrics on very different scales stay comparable)
  // and averaged - an account strong across all the metrics you picked
  // lands at the top, not just one that happens to dominate a single metric.
  const combinedMetricScores = useMemo(() => {
    if (sortMetrics.size === 0 || !ranksReady) return null;
    const ids = accounts.map((a) => a.accountId);
    // "intent" entries are filters (handled below in `filtered`), not
    // percentile-sortable metrics - excluded here so picking only an intent
    // checkbox doesn't silently fall through to an empty, meaningless sort.
    const selectedOpts = SORT_OPTIONS.filter((o) => sortMetrics.has(o.key) && o.kind !== "intent");
    if (selectedOpts.length === 0) return null;

    const percentilesByMetric = selectedOpts.map((opt) =>
      percentileRanks(ids.map((id) => sortOptionValue(opt, id, ranks, currentLiSnapshot?.metrics)))
    );

    const scores: Record<string, number> = {};
    ids.forEach((id, idx) => {
      const sum = percentilesByMetric.reduce((n, pcts) => n + pcts[idx], 0);
      scores[id] = sum / selectedOpts.length;
    });
    return scores;
  }, [accounts, ranks, ranksReady, currentLiSnapshot, sortMetrics]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = accounts
      .filter((a) => selectedRegions.size === 0 || selectedRegions.has(a.marketingRegion))
      .filter((a) => selectedMrr.size === 0 || selectedMrr.has(a.potentialMrr))
      .filter((a) => selectedPriorities.size === 0 || selectedPriorities.has(a.accountPriority || "Not set"))
      .filter((a) => selectedStatuses.size === 0 || selectedStatuses.has(statusOf(a)))
      // Skip entirely until the Factor Score fetch for this week lands -
      // otherwise every account reads as "Not scored" during the loading
      // window and the table would flash down to almost nothing.
      .filter(
        (a) =>
          !factorsReady ||
          selectedFactorLevels.size === 0 ||
          selectedFactorLevels.has(factorsScores[a.accountId]?.level || "Not scored")
      )
      .filter(
        (a) =>
          !q ||
          a.accountName.toLowerCase().includes(q) ||
          a.website.toLowerCase().includes(q)
      )
      .filter((a) => !sortMetrics.has("highIntent") || (ranks[a.accountId]?.highIntentSessions ?? 0) > 0)
      // Medium must exclude accounts that ALSO have a High-intent session -
      // otherwise filtering by Medium still shows fire-glowing (High) rows,
      // since an account can rack up sessions in both tiers across a whole
      // month. The 🔥/☀️ icon already treats these as mutually exclusive
      // (fire wins), so the filter has to match that same precedence or the
      // two disagree with each other, which is exactly the bug reported.
      .filter(
        (a) =>
          !sortMetrics.has("mediumIntent") ||
          ((ranks[a.accountId]?.mediumIntentSessions ?? 0) > 0 && (ranks[a.accountId]?.highIntentSessions ?? 0) === 0)
      );

    if (columnSort) {
      rows.sort((a, b) => {
        const av = columnSortValue(columnSort.col, a.accountId, ranks, currentLiSnapshot?.metrics, engagementScores);
        const bv = columnSortValue(columnSort.col, b.accountId, ranks, currentLiSnapshot?.metrics, engagementScores);
        // Ascending (second click) is meant to surface the lowest NON-ZERO
        // values first (1, 2, 3, ...), not the blanks - a plain ascending
        // sort would put every zero-touchpoint account at the very top,
        // which looks like an empty table. Descending (first click) doesn't
        // need this: a normal highest-to-lowest sort already puts zeros last
        // on its own.
        if (columnSort.direction === "asc") {
          const aBlank = av === 0;
          const bBlank = bv === 0;
          if (aBlank !== bBlank) return aBlank ? 1 : -1;
          if (!aBlank) {
            const diff = av - bv;
            if (diff !== 0) return diff;
          }
        } else {
          const diff = bv - av;
          if (diff !== 0) return diff;
        }
        return parseMrr(b.potentialMrr) - parseMrr(a.potentialMrr);
      });
    } else if (combinedMetricScores) {
      rows.sort((a, b) => {
        const diff = (combinedMetricScores[b.accountId] ?? 0) - (combinedMetricScores[a.accountId] ?? 0);
        if (diff !== 0) return diff;
        return parseMrr(b.potentialMrr) - parseMrr(a.potentialMrr);
      });
    } else if (ranksReady && engagementScores) {
      // Default view: highest consolidated Score first. Same order on every
      // tab, so the same accounts lead whether you're on Marketing, MDR,
      // SDR, Sales or LinkedIn.
      rows.sort((a, b) => {
        const scoreDiff = (engagementScores[b.accountId] ?? 0) - (engagementScores[a.accountId] ?? 0);
        if (scoreDiff !== 0) return scoreDiff;
        return parseMrr(b.potentialMrr) - parseMrr(a.potentialMrr);
      });
    } else {
      rows.sort((a, b) => parseMrr(b.potentialMrr) - parseMrr(a.potentialMrr));
    }
    return rows;
  }, [accounts, search, selectedRegions, selectedMrr, selectedPriorities, selectedStatuses, selectedFactorLevels, factorsReady, factorsScores, sortMetrics, ranks, ranksReady, currentLiSnapshot, combinedMetricScores, engagementScores, columnSort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize);

  // UI trial (redesign-tabbed-kpi): Factor Score split for the KPI strip -
  // computed over every currently-filtered account (not just the visible
  // page), so the glance view reflects the whole filtered set.
  const factorKpis = useMemo(() => {
    if (!factorsReady) return null;
    const counts = { Hot: 0, Warm: 0, Cool: 0, Ice: 0 };
    for (const a of filtered) {
      const level = factorsScores[a.accountId]?.level;
      if (level && level in counts) counts[level as keyof typeof counts]++;
    }
    return counts;
  }, [filtered, factorsReady, factorsScores]);

  // UI trial (redesign-tabbed-kpi): each tab shows a running total for its
  // group across every filtered account, so switching away to another tab
  // doesn't lose all sense of "is there activity I'm not looking at."
  const tabAggregates = useMemo(() => {
    if (!ranksReady) return null;
    const sumKeys = (keys: TouchpointKey[]) =>
      filtered.reduce((sum, a) => sum + keys.reduce((s, k) => s + (ranks[a.accountId]?.[k] ?? 0), 0), 0);
    const marketing =
      filtered.reduce(
        (sum, a) =>
          sum +
          (ranks[a.accountId]?.websiteSessions ?? 0) +
          (ranks[a.accountId]?.formFills ?? 0) +
          (ranks[a.accountId]?.formSubmits ?? 0),
        0
      ) + sumKeys(MARKETING_TOUCHPOINT_KEYS);
    let linkedin = 0;
    if (currentLiSnapshot) {
      for (const a of filtered) {
        const li = currentLiSnapshot.metrics[a.accountId];
        if (li) linkedin += li.organicEngagements + li.paidEngagements + li.paidClicks;
      }
    }
    return {
      marketing,
      linkedin,
      mdr: sumKeys(MDR_TOUCHPOINT_KEYS),
      sdr: sumKeys(SDR_TOUCHPOINT_KEYS),
      sales: sumKeys(SALES_TOUCHPOINT_KEYS),
    };
  }, [filtered, ranksReady, ranks, currentLiSnapshot]);

  const activeFilterCount =
    (selectedRegions.size > 0 && selectedRegions.size < regionOptions.length ? 1 : 0) +
    (selectedMrr.size > 0 && selectedMrr.size < mrrOptions.length ? 1 : 0) +
    (selectedPriorities.size > 0 && selectedPriorities.size < priorityOptions.length ? 1 : 0) +
    (selectedStatuses.size > 0 && selectedStatuses.size < ACCOUNT_STATUS_OPTIONS.length ? 1 : 0) +
    (selectedFactorLevels.size > 0 && selectedFactorLevels.size < factorLevelOptions.length ? 1 : 0) +
    (sortMetrics.size > 0 ? 1 : 0);

  // Skips its first run so it doesn't immediately wipe out a page number
  // restored from a previous session - only resets to page 0 on a genuine
  // later change to one of these.
  const pageResetIsFirstRun = useRef(true);
  useEffect(() => {
    if (pageResetIsFirstRun.current) {
      pageResetIsFirstRun.current = false;
      return;
    }
    setPage(0);
  }, [search, selectedRegions, selectedMrr, selectedPriorities, selectedStatuses, selectedFactorLevels, rankForRange, sortMetrics, selectedMonth, pageSize]);

  // Keyed directly on which accounts are actually visible (not on the things
  // that typically cause that to change) - sorting can reorder the visible
  // set via several different triggers (rank data arriving, the engagement
  // score, a multi-metric quick-sort), and missing any one of those from a
  // narrower dependency list left newly-surfaced rows stuck on "…" forever
  // since their contact count was never fetched.
  const visibleIdsKey = visible.map((a) => a.accountId).join(",");
  useEffect(() => {
    if (visible.length === 0) return;
    const ids = visible.map((a) => a.accountId);
    fetchContactCounts(ids)
      .then((r) => setContactCounts((prev) => ({ ...prev, ...r.counts })))
      .catch((e) => setLoadError(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleIdsKey]);

  // Saves the current week/filters/search/sort/page to this browser so
  // reloading or reopening the tab picks up right where you left off. Waits
  // for accounts (and therefore the region/MRR restore-or-default effects
  // above) to be ready first, so it never overwrites a just-restored filter
  // with the transient empty Set those start as before accounts load.
  useEffect(() => {
    if (regionOptions.length === 0) return;
    savePersistedState({
      savedOnDate: todayIso(),
      month: selectedMonth,
      weekNums: Array.from(selectedWeekNums),
      search,
      regions: Array.from(selectedRegions),
      mrr: Array.from(selectedMrr),
      priorities: Array.from(selectedPriorities),
      statuses: Array.from(selectedStatuses),
      factorLevels: Array.from(selectedFactorLevels),
      sortMetrics: Array.from(sortMetrics),
      page,
      pageSize,
      groupTab: activeTab,
    });
  }, [
    selectedMonth,
    selectedWeekNums,
    search,
    selectedRegions,
    selectedMrr,
    selectedPriorities,
    selectedStatuses,
    selectedFactorLevels,
    sortMetrics,
    page,
    pageSize,
    regionOptions.length,
    activeTab,
  ]);

  const periodLabel = isAllWeeksSelected ? "This month" : selectedWeekNums.size > 1 ? "Selected weeks" : "This week";
  const groupHeaderLabel =
    activeTab === "marketing"
      ? `Marketing Engagement · ${periodLabel}`
      : activeTab === "linkedin"
      ? "LinkedIn"
      : activeTab === "mdr"
      ? `MDR Engagement · ${periodLabel}`
      : activeTab === "sdr"
      ? `SDR Engagement · ${periodLabel}`
      : `Sales Engagement · ${periodLabel}`;
  const groupColCount =
    activeTab === "marketing"
      ? 3 + MARKETING_TOUCHPOINT_KEYS.length
      : activeTab === "linkedin"
      ? LINKEDIN_COLUMNS.length
      : activeTab === "mdr"
      ? MDR_TOUCHPOINT_KEYS.length
      : activeTab === "sdr"
      ? SDR_TOUCHPOINT_KEYS.length
      : SALES_TOUCHPOINT_KEYS.length;

  function clearAllFilters() {
    setSelectedRegions(new Set(regionOptions));
    setSelectedMrr(new Set(mrrOptions));
    setSelectedPriorities(new Set(priorityOptions));
    setSelectedStatuses(new Set(ACCOUNT_STATUS_OPTIONS));
    setSelectedFactorLevels(new Set(factorLevelOptions));
    setSortMetrics(new Set());
  }

  if (showFullScreenLoader) {
    return <ZenoLoader />;
  }

  return (
    <div className="app">
      {showPeriodOverlay && (
        <ZenoLoader overlay />
      )}
      <header className="app-header">
        <div className="app-header-row">
          <div>
            <h1>Ecomm TAL Dashboard</h1>
            <p className="subtitle">
              {accounts.length.toLocaleString()} accounts · LinkedIn shows the most recent data
              available as of the selected period
            </p>
          </div>
        </div>
        <div className="header-period-row">
          <span className="header-period-label">Period</span>
          <ModernSelect
            value={selectedMonth}
            onChange={selectMonth}
            options={monthOptions.map((m) => ({ value: m.value, label: m.label }))}
            title="Which month's data to look at - the week selector next to it narrows within this month, or pick 'All weeks' for the full month total"
          />
          <WeekMultiSelect
            weeks={weeks}
            monthLabel={monthOptions.find((m) => m.value === selectedMonth)?.label ?? selectedMonth}
            selected={selectedWeekNums}
            onChange={setSelectedWeekNums}
          />
        </div>
      </header>

      <div className="kpi-row">
        <div className="bento-card">
          <div className="bento-card-top">
            <span className="bento-card-label">Factor score split</span>
            <span className="bento-card-meta">{filtered.length.toLocaleString()} accounts match filters</span>
          </div>
          {factorKpis ? (
            <>
              <div className="factor-bar">
                {(() => {
                  const total = factorKpis.Hot + factorKpis.Warm + factorKpis.Cool + factorKpis.Ice;
                  const pct = (n: number) => (total > 0 ? (n / total) * 100 : 0);
                  return (
                    <>
                      <div
                        className="factor-bar-segment factor-bar-hot"
                        style={{ flexBasis: `${pct(factorKpis.Hot)}%` }}
                      />
                      <div
                        className="factor-bar-segment factor-bar-warm"
                        style={{ flexBasis: `${pct(factorKpis.Warm)}%` }}
                      />
                      <div
                        className="factor-bar-segment factor-bar-cool"
                        style={{ flexBasis: `${pct(factorKpis.Cool)}%` }}
                      />
                      <div
                        className="factor-bar-segment factor-bar-ice"
                        style={{ flexBasis: `${pct(factorKpis.Ice)}%` }}
                      />
                    </>
                  );
                })()}
              </div>
              <div className="factor-legend">
                {(
                  [
                    ["Hot", factorKpis.Hot, "factor-bar-hot"],
                    ["Warm", factorKpis.Warm, "factor-bar-warm"],
                    ["Cool", factorKpis.Cool, "factor-bar-cool"],
                    ["Ice", factorKpis.Ice, "factor-bar-ice"],
                  ] as const
                ).map(([label, value, dotClass]) => (
                  <div key={label} className="factor-legend-item">
                    <div className="factor-legend-dot-row">
                      <span className={`factor-legend-dot ${dotClass}`} />
                      {label}
                    </div>
                    <div className={`factor-legend-value${value === 0 ? " factor-legend-value-zero" : ""}`}>
                      {value}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="bento-card-meta">…</div>
          )}
        </div>

        <FactorSpikeCard />
      </div>

      <div className="search-filter-bar">
        <input
          className="search-input-huge"
          placeholder="Search account, domain or owner"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="filter-chips-row">
          <ColumnFilter
            label="Region"
            options={regionOptions}
            selected={selectedRegions}
            onChange={setSelectedRegions}
          />
          <ColumnFilter
            label="Potential MRR"
            options={mrrOptions}
            selected={selectedMrr}
            onChange={setSelectedMrr}
          />
          <ColumnFilter
            label="Factor Score"
            options={factorLevelOptions}
            selected={selectedFactorLevels}
            onChange={setSelectedFactorLevels}
            dotClassFor={(opt) =>
              ({ Hot: "factor-bar-hot", Warm: "factor-bar-warm", Cool: "factor-bar-cool", Ice: "factor-bar-ice" }[
                opt
              ])
            }
            subLabelFor={(opt) => FACTOR_LEVEL_SCORE_RANGE[opt]}
          />
          <ColumnFilter
            label="Account Priority"
            options={priorityOptions}
            selected={selectedPriorities}
            onChange={setSelectedPriorities}
          />
          <ColumnFilter
            label="Account Status"
            options={ACCOUNT_STATUS_OPTIONS}
            selected={selectedStatuses}
            onChange={setSelectedStatuses}
          />
          <MetricMultiSelect
            options={SORT_OPTIONS}
            selected={sortMetrics}
            onChange={setSortMetrics}
            defaultLabel="Filters"
          />
          {activeFilterCount > 0 && (
            <button className="clear-all-link" onClick={clearAllFilters}>
              Clear all
            </button>
          )}
        </div>
      </div>

      {loadError && <p className="error">{loadError}</p>}

      {sortMetrics.size > 0 && (
        <p className="warning sort-active-note">
          {(() => {
            const selected = SORT_OPTIONS.filter((o) => sortMetrics.has(o.key));
            const filters = selected.filter((o) => o.kind === "intent");
            const sorts = selected.filter((o) => o.kind !== "intent");
            return (
              <>
                {filters.length > 0 && (
                  <>
                    Showing only accounts matching{" "}
                    <strong>{filters.map((o) => o.label).join(" + ")}</strong>
                    {sorts.length > 0 && ". "}
                  </>
                )}
                {sorts.length > 0 && (
                  <>
                    Sorted by <strong>{sorts.map((o) => o.label).join(" + ")}</strong>, highest
                    combined first.
                  </>
                )}
              </>
            );
          })()}{" "}
          <button className="link-btn" onClick={() => setSortMetrics(new Set())}>
            Clear
          </button>
        </p>
      )}

      <div className="table-head-row">
        <div className="group-tabs">
          {GROUP_TABS.map((t) => (
            <button
              key={t.key}
              className={`group-tab${activeTab === t.key ? " active" : ""}`}
              onClick={() => setActiveTab(t.key)}
            >
              {t.label}
              {tabAggregates && (
                <span className="group-tab-count">{tabAggregates[t.key].toLocaleString()}</span>
              )}
            </button>
          ))}
        </div>
        {activeTab === "linkedin" && (
          <span
            className="sync-lag-note"
            title={
              currentLiSnapshot
                ? `Each LinkedIn export is a trailing 7-day window. Showing the window ${currentLiSnapshot.windowStart} to ${currentLiSnapshot.asOfDate} (landed ${currentLiSnapshot.receivedDate}). New numbers arrive every 4-6 days, a few days after the window ends, and aren't tied to the week selected above.`
                : "Each LinkedIn export is a trailing 7-day window that arrives every 4-6 days, a few days after the window ends. No export is available yet for this period."
            }
          >
            LinkedIn shows the last 7 days · updates every 4-6 days
          </span>
        )}
        {activeTab !== "linkedin" && weekIncludesToday && (
          <span
            className="sync-lag-note"
            title="WhatsApp activity syncs into Salesforce ~1 day behind. The most recent day or two in this week may still be incomplete."
          >
            WhatsApp data lags ~1 day
          </span>
        )}
      </div>

      <div className="table-scroll">
      <table className="account-table">
        <thead>
          <tr>
            <th className="sticky-col sticky-col-1" rowSpan={2}>
              Account
            </th>
            <th className="sticky-col sticky-col-2" rowSpan={2}>
              Owner
            </th>
            <th className="sticky-col sticky-col-3" rowSpan={2}>
              Contacts
            </th>
            <th
              className="sticky-col sticky-col-4 sortable-col"
              rowSpan={2}
              title="Consolidated engagement score - marketing, LinkedIn, MDR, SDR and Sales combined. Click to sort high to low, click again for low to high."
              onClick={() => toggleColumnSort({ kind: "score" })}
            >
              {columnSort?.col.kind === "score" && (
                <button
                  className="col-sort-clear-btn"
                  style={{ display: "block", margin: "0 auto 4px" }}
                  title="Back to default view"
                  onClick={(e) => {
                    e.stopPropagation();
                    setColumnSort(null);
                  }}
                >
                  ✕ Clear sort
                </button>
              )}
              Score
              {sortArrow({ kind: "score" }) && (
                <span className="col-sort-arrow">{sortArrow({ kind: "score" })}</span>
              )}
            </th>
            <th
              className="sticky-col sticky-col-5"
              rowSpan={2}
              title={
                factorsIsLive
                  ? "Factors.ai Engagement Level - LIVE from Salesforce right now, since today hasn't been written to history yet. Click any value for the full day-by-day trend."
                  : `Factors.ai Engagement Level as of ${factorsAsOfDate ?? "the selected period"} - permanent history, click for the full day-by-day trend.`
              }
            >
              Factor
            </th>
            <th colSpan={groupColCount} className="group-header">
              {groupHeaderLabel}
            </th>
          </tr>
          <tr>
            {/* Only the active tab's columns render - a single group header above spans whichever set is showing. */}
            {activeTab === "marketing" && (
              <>
                <th
                  className="group-col-marketing sortable-col"
                  onClick={() => toggleColumnSort({ kind: "websiteSessions" })}
                >
                  {clearSortButton({ kind: "websiteSessions" })}
                  Website sessions
                  {sortArrow({ kind: "websiteSessions" }) && (
                    <span className="col-sort-arrow">{sortArrow({ kind: "websiteSessions" })}</span>
                  )}
                </th>
                {(
                  [
                    ["formFills", "Form not submitted"],
                    ["formSubmits", "Form submits"],
                  ] as const
                ).map(([field, label]) => (
                  <th
                    key={field}
                    className="group-col-marketing sortable-col"
                    onClick={() => toggleColumnSort({ kind: "rank", field })}
                  >
                    {clearSortButton({ kind: "rank", field })}
                    {label}
                    {sortArrow({ kind: "rank", field }) && (
                      <span className="col-sort-arrow">{sortArrow({ kind: "rank", field })}</span>
                    )}
                  </th>
                ))}
                {MARKETING_TOUCHPOINT_KEYS.map((k) => (
                  <th
                    key={k}
                    className="group-col-marketing sortable-col"
                    onClick={() => toggleColumnSort({ kind: "touchpoint", tKey: k })}
                  >
                    {clearSortButton({ kind: "touchpoint", tKey: k })}
                    {TOUCHPOINTS[k]}
                    {sortArrow({ kind: "touchpoint", tKey: k }) && (
                      <span className="col-sort-arrow">{sortArrow({ kind: "touchpoint", tKey: k })}</span>
                    )}
                  </th>
                ))}
              </>
            )}
            {activeTab === "linkedin" &&
              LINKEDIN_COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className="linkedin-col-header sortable-col"
                  title={
                    currentLiSnapshot
                      ? `Last 7 days: ${currentLiSnapshot.windowStart} to ${currentLiSnapshot.asOfDate} (pushed ${currentLiSnapshot.receivedDate})`
                      : "No LinkedIn data available yet as of this week"
                  }
                  onClick={() => toggleColumnSort({ kind: "linkedin", liKey: c.key })}
                >
                  {clearSortButton({ kind: "linkedin", liKey: c.key })}
                  {c.label}
                  {sortArrow({ kind: "linkedin", liKey: c.key }) && (
                    <span className="col-sort-arrow">{sortArrow({ kind: "linkedin", liKey: c.key })}</span>
                  )}
                </th>
              ))}
            {activeTab === "mdr" &&
              MDR_TOUCHPOINT_KEYS.map((k) => (
                <th
                  key={k}
                  className="group-col-mdr sortable-col"
                  onClick={() => toggleColumnSort({ kind: "touchpoint", tKey: k })}
                >
                  {clearSortButton({ kind: "touchpoint", tKey: k })}
                  {TOUCHPOINTS[k]}
                  {sortArrow({ kind: "touchpoint", tKey: k }) && (
                    <span className="col-sort-arrow">{sortArrow({ kind: "touchpoint", tKey: k })}</span>
                  )}
                </th>
              ))}
            {activeTab === "sdr" &&
              SDR_TOUCHPOINT_KEYS.map((k) => (
                <th
                  key={k}
                  className="group-col-sdr sortable-col"
                  onClick={() => toggleColumnSort({ kind: "touchpoint", tKey: k })}
                >
                  {clearSortButton({ kind: "touchpoint", tKey: k })}
                  {TOUCHPOINTS[k]}
                  {sortArrow({ kind: "touchpoint", tKey: k }) && (
                    <span className="col-sort-arrow">{sortArrow({ kind: "touchpoint", tKey: k })}</span>
                  )}
                </th>
              ))}
            {activeTab === "sales" &&
              SALES_TOUCHPOINT_KEYS.map((k) => (
                <th
                  key={k}
                  className="group-col-sales sortable-col"
                  onClick={() => toggleColumnSort({ kind: "touchpoint", tKey: k })}
                >
                  {clearSortButton({ kind: "touchpoint", tKey: k })}
                  {TOUCHPOINTS[k]}
                  {sortArrow({ kind: "touchpoint", tKey: k }) && (
                    <span className="col-sort-arrow">{sortArrow({ kind: "touchpoint", tKey: k })}</span>
                  )}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((a) => {
            const contacts = contactCounts[a.accountId];
            const r = ranksReady ? ranks[a.accountId] ?? EMPTY_RANK_ENTRY : undefined;
            const li = currentLiSnapshot?.metrics[a.accountId];
            return (
              <tr key={a.accountId}>
                <td className="cell-account sticky-col sticky-col-1">
                  <div className="cell-account-stack">
                    <div className="cell-account-name-row">
                      {instanceUrl ? (
                        <a
                          href={
                            a.accountTag === "opportunity" && a.opportunityId
                              ? `${instanceUrl}/lightning/r/Opportunity/${a.opportunityId}/view`
                              : `${instanceUrl}/lightning/r/Account/${a.accountId}/view`
                          }
                          target="_blank"
                          rel="noreferrer"
                          className="account-link"
                        >
                          <HoverCell text={a.accountName} />
                        </a>
                      ) : (
                        <HoverCell text={a.accountName} />
                      )}
                      {a.accountTag && (
                        <button
                          type="button"
                          className={`account-badge${a.accountTag === "customer" ? " account-badge--customer" : ""}`}
                          title={
                            a.accountTag === "customer"
                              ? "Active customer - click for details"
                              : "Has an open opportunity - click for details"
                          }
                          onClick={() =>
                            setModal({
                              kind: a.accountTag === "customer" ? "customer" : "opportunities",
                              accountId: a.accountId,
                              accountName: a.accountName,
                            })
                          }
                        >
                          {a.accountTag === "customer" ? "Customer" : "Opportunity"}
                        </button>
                      )}
                    </div>
                    <span className="cell-account-domain">{a.website}</span>
                  </div>
                </td>
                <td className="cell-owner sticky-col sticky-col-2">
                  <HoverCell text={a.accountOwner} />
                </td>
                <td className="sticky-col sticky-col-3">
                  <button
                    className="metric-btn"
                    disabled={contacts === undefined}
                    onClick={() =>
                      setModal({ kind: "contacts", accountId: a.accountId, accountName: a.accountName })
                    }
                  >
                    {contacts !== undefined ? contacts : "…"}
                  </button>
                </td>
                <td className="sticky-col sticky-col-4">
                  {engagementScores && scoreTiers ? (
                    <span
                      className={
                        "score-pill " +
                        (scoreTiers[a.accountId] >= 66
                          ? "score-high"
                          : scoreTiers[a.accountId] >= 33
                          ? "score-mid"
                          : "score-low")
                      }
                      title="This week's raw engagement sum - color reflects where it ranks vs. other accounts this week"
                    >
                      {engagementScores[a.accountId]}
                    </span>
                  ) : (
                    "…"
                  )}
                </td>
                <td className="sticky-col sticky-col-5">
                  {factorsReady ? (
                    <button
                      className={`factor-pill ${factorClass(factorsScores[a.accountId]?.level)}`}
                      onClick={() =>
                        setModal({ kind: "factorsHistory", accountId: a.accountId, accountName: a.accountName })
                      }
                      title="Click for the full day-by-day history"
                    >
                      {factorsScores[a.accountId]?.level || "—"}
                      {factorsScores[a.accountId]?.score !== undefined && factorsScores[a.accountId]?.score !== null
                        ? ` ${factorsScores[a.accountId]!.score}`
                        : ""}
                    </button>
                  ) : (
                    "…"
                  )}
                </td>
                {activeTab === "marketing" && (
                  <>
                    <td className="group-col-marketing">
                      <button
                        className={`metric-btn${
                          r && r.highIntentSessions > 0
                            ? " metric-btn-fire"
                            : r && r.mediumIntentSessions > 0
                            ? " metric-btn-sun"
                            : ""
                        }`}
                        disabled={!r}
                        title={
                          r && r.highIntentSessions > 0
                            ? "Visited a high-intent page this period"
                            : r && r.mediumIntentSessions > 0
                            ? "Visited a medium-intent page this period"
                            : undefined
                        }
                        onClick={() =>
                          setModal({ kind: "website", accountId: a.accountId, accountName: a.accountName })
                        }
                      >
                        {r && r.highIntentSessions > 0 && <span className="fire-icon">🔥</span>}
                        {r && r.highIntentSessions === 0 && r.mediumIntentSessions > 0 && (
                          <span className="fire-icon">☀️</span>
                        )}
                        {fmtMetric(r?.websiteSessions)}
                      </button>
                    </td>
                    {(["fills", "submits"] as const).map((formKind) => (
                      <td key={formKind} className="group-col-marketing">
                        <button
                          className="metric-btn"
                          disabled={!r}
                          onClick={() =>
                            setModal({ kind: "form", formKind, accountId: a.accountId, accountName: a.accountName })
                          }
                        >
                          {fmtMetric(r?.[formKind === "fills" ? "formFills" : "formSubmits"])}
                        </button>
                      </td>
                    ))}
                    {MARKETING_TOUCHPOINT_KEYS.map((k) => (
                      <td key={k} className="group-col-marketing">
                        <button
                          className="metric-btn"
                          disabled={!r}
                          onClick={() =>
                            setModal({
                              kind: "touchpoint",
                              touchpoint: k,
                              accountId: a.accountId,
                              accountName: a.accountName,
                            })
                          }
                        >
                          {fmtMetric(r?.[k])}
                        </button>
                      </td>
                    ))}
                  </>
                )}
                {activeTab === "linkedin" &&
                  LINKEDIN_COLUMNS.map((c) => (
                    <td key={c.key} className="linkedin-col">
                      {fmtMetric(li ? li[c.key] : currentLiSnapshot ? 0 : undefined)}
                    </td>
                  ))}
                {activeTab === "mdr" &&
                  MDR_TOUCHPOINT_KEYS.map((k) => (
                    <td key={k} className="group-col-mdr">
                      <button
                        className="metric-btn"
                        disabled={!r}
                        onClick={() =>
                          setModal({
                            kind: "touchpoint",
                            touchpoint: k,
                            accountId: a.accountId,
                            accountName: a.accountName,
                          })
                        }
                      >
                        {fmtMetric(r?.[k])}
                      </button>
                    </td>
                  ))}
                {activeTab === "sdr" &&
                  SDR_TOUCHPOINT_KEYS.map((k) => (
                    <td key={k} className="group-col-sdr">
                      <button
                        className="metric-btn"
                        disabled={!r}
                        onClick={() =>
                          setModal({
                            kind: "touchpoint",
                            touchpoint: k,
                            accountId: a.accountId,
                            accountName: a.accountName,
                          })
                        }
                      >
                        {fmtMetric(r?.[k])}
                      </button>
                    </td>
                  ))}
                {activeTab === "sales" &&
                  SALES_TOUCHPOINT_KEYS.map((k) => (
                    <td key={k} className="group-col-sales">
                      <button
                        className="metric-btn"
                        disabled={!r}
                        onClick={() =>
                          setModal({
                            kind: "touchpoint",
                            touchpoint: k,
                            accountId: a.accountId,
                            accountName: a.accountName,
                          })
                      }
                    >
                      {fmtMetric(r?.[k])}
                    </button>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>

      <div className="pager">
        <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
          ← Prev
        </button>
        <span>
          Page {page + 1} of {pageCount} · showing {visible.length} of {filtered.length} matching accounts
        </span>
        <button disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)}>
          Next →
        </button>
        <label className="pager-page-size">
          Rows per page
          <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
            {PAGE_SIZE_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      {modal?.kind === "contacts" && (
        <ContactsModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          range={dateRange}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "touchpoint" && (
        <TouchpointEventsModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          touchpoint={modal.touchpoint}
          range={dateRange}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "website" && (
        <WebsiteSessionsModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          range={dateRange}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "form" && (
        <FormEventsModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          formKind={modal.formKind}
          range={dateRange}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "opportunities" && (
        <OpportunitiesModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          instanceUrl={instanceUrl}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "customer" && (
        <CustomerModal accountId={modal.accountId} accountName={modal.accountName} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "factorsHistory" && (
        <FactorsHistoryModal
          accountId={modal.accountId}
          accountName={modal.accountName}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
