import { useEffect, useRef, useState } from "react";
import { currentWeekNumber, type MonthWeek } from "../weeks";

/**
 * Date ranges where source data was lost. Tied to dates (not week numbers) so
 * the warning only shows on the weeks that actually overlap, in whichever month
 * is being viewed.
 */
const DATA_LOSS_PERIODS: { start: string; end: string }[] = [
  { start: "2026-11-02", end: "2026-11-15" }, // November weeks 2 and 3
];

function dataLossFor(w: MonthWeek): boolean {
  return DATA_LOSS_PERIODS.some((p) => w.start <= p.end && w.end >= p.start);
}

/**
 * Week picker with checkboxes instead of a single-select, so you can combine
 * several weeks (e.g. Week 2 + Week 3) into one view - touchpoint counts sum
 * across every selected week, while the Factor Score column always reflects
 * only the most recent selected week (see App.tsx for why: Hot/Warm/Cool/Ice
 * isn't something that can be summed across weeks).
 */
export function WeekMultiSelect({
  weeks,
  monthLabel,
  selected,
  onChange,
}: {
  weeks: MonthWeek[];
  monthLabel: string;
  selected: Set<number>;
  onChange: (next: Set<number>) => void;
}) {
  const [open, setOpen] = useState(false);
  // Checkbox changes are staged in `draft` and only sent to the parent (which
  // triggers the data load) when Apply is clicked.
  const [draft, setDraft] = useState<Set<number>>(selected);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) closeMenu();
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  });

  function closeMenu() {
    setOpen(false);
    setDraft(selected); // unapplied changes are discarded
  }

  function toggleOpen() {
    if (open) closeMenu();
    else {
      setDraft(selected);
      setOpen(true);
    }
  }

  const draftChanged =
    draft.size !== selected.size || Array.from(draft).some((w) => !selected.has(w));

  function apply() {
    if (draft.size === 0) return;
    if (draftChanged) onChange(new Set(draft));
    setOpen(false);
  }

  const allWeekNums = weeks.map((w) => w.week);
  const isAllSelected = allWeekNums.length > 0 && allWeekNums.every((w) => draft.has(w));
  const isAllApplied = allWeekNums.length > 0 && allWeekNums.every((w) => selected.has(w));

  function toggleWeek(week: number) {
    const next = new Set(draft);
    if (next.has(week)) next.delete(week);
    else next.add(week);
    setDraft(next);
  }

  // Clicking "All weeks" while everything is already selected unselects the
  // weeks again. The table needs a period to query, so that falls back to the
  // current week (or the month's first week when viewing a past month) -
  // there is no "no weeks" view to show.
  function toggleAll() {
    if (isAllSelected) {
      setDraft(new Set([currentWeekNumber(weeks, new Date().toISOString().slice(0, 10))]));
    } else {
      setDraft(new Set(allWeekNums));
    }
  }

  const triggerLabel = isAllApplied
    ? "All weeks"
    : selected.size === 1
    ? `Week ${Array.from(selected)[0]}`
    : `${selected.size} weeks`;

  return (
    <div className="modern-select week-multiselect" ref={ref}>
      <button className={`modern-select-trigger${open ? " open" : ""}`} onClick={toggleOpen} type="button">
        <span className="modern-select-value">{triggerLabel}</span>
        <span className="modern-select-caret">▾</span>
      </button>
      {open && (
        <div className="modern-select-menu">
          <button
            type="button"
            className={`modern-select-option${isAllSelected ? " selected" : ""}`}
            onClick={toggleAll}
          >
            <input type="checkbox" className="col-filter-checkbox" checked={isAllSelected} readOnly />
            <span className="modern-select-option-text">
              <span className="modern-select-option-label">All weeks</span>
              <span className="modern-select-option-sublabel">{monthLabel} total</span>
            </span>
          </button>
          {weeks.map((w) => (
            <button
              key={w.week}
              type="button"
              className={`modern-select-option${draft.has(w.week) ? " selected" : ""}`}
              onClick={() => toggleWeek(w.week)}
            >
              <input type="checkbox" className="col-filter-checkbox" checked={draft.has(w.week)} readOnly />
              <span className="modern-select-option-text">
                <span className="modern-select-option-label">
                  Week {w.week}
                  {dataLossFor(w) && (
                    <span
                      className="week-data-loss"
                      title={`Data loss in this period (${w.start} to ${w.end}) - some activity was not captured, so counts for this week may be lower than actual.`}
                      aria-label="Data loss in this period"
                      style={{ marginLeft: 6, color: "#d97706", cursor: "help" }}
                    >
                      ⚠️
                    </span>
                  )}
                </span>
                <span className="modern-select-option-sublabel">
                  {w.start} to {w.end}
                </span>
              </span>
            </button>
          ))}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", padding: "8px 10px", borderTop: "1px solid var(--border, #e5e7eb)" }}>
            <button type="button" className="modern-select-option" style={{ width: "auto" }} onClick={closeMenu}>
              Cancel
            </button>
            <button
              type="button"
              className="modern-select-option selected"
              style={{ width: "auto", fontWeight: 600 }}
              disabled={draft.size === 0}
              onClick={apply}
            >
              Apply{draft.size > 0 ? ` (${draft.size})` : ""}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
