import { useEffect, useMemo, useState } from "react";
import { fetchFormEvents, type DateRange, type FormEvent } from "../api";
import { Modal } from "./Modal";
import { Timeline, TimelineItem } from "./Timeline";

export function FormEventsModal({
  accountId,
  accountName,
  formKind,
  range,
  onClose,
}: {
  accountId: string;
  accountName: string;
  formKind: "fills" | "submits";
  range: DateRange;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<FormEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const label = formKind === "submits" ? "Form submits" : "Form not submitted";

  useEffect(() => {
    let cancelled = false;
    setEvents(null);
    fetchFormEvents(accountId, formKind, range)
      .then((r) => !cancelled && setEvents(r.events))
      .catch((e) => !cancelled && setError(String(e.message || e)));
    return () => {
      cancelled = true;
    };
  }, [accountId, formKind, range.start, range.end]);

  const filtered = useMemo(() => {
    if (!events) return [];
    const q = search.trim().toLowerCase();
    return events.filter(
      (e) =>
        !q ||
        e.email.toLowerCase().includes(q) ||
        e.pageUrl.toLowerCase().includes(q) ||
        e.pageTitle.toLowerCase().includes(q)
    );
  }, [events, search]);

  return (
    <Modal
      eyebrow={label}
      badge={events ? `${events.length} event${events.length === 1 ? "" : "s"}` : undefined}
      title={`${accountName} (${range.start} to ${range.end})`}
      onClose={onClose}
    >
      {error && <p className="error">{error}</p>}
      {!events && !error && <p>Loading…</p>}
      {events && events.length === 0 && <p>No {label.toLowerCase()} recorded in this range.</p>}
      {events && events.length > 0 && (
        <>
          <p className="modal-summary">
            {formKind === "submits"
              ? "Someone at this account submitted a form on the website."
              : "Someone at this account started filling in a form on the website, whether or not they submitted it."}
          </p>
          <div className="modal-search-wrap">
            <span className="modal-search-icon">🔍</span>
            <input
              className="modal-search"
              placeholder="Search by email or page…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {filtered.length === 0 && <p>No events match.</p>}
          {filtered.length > 0 && (
            <Timeline>
              {filtered.map((e, i) => (
                <TimelineItem
                  key={i}
                  icon={formKind === "submits" ? "✅" : "📝"}
                  title={e.email || "Unknown contact"}
                  subtitle={e.pageTitle ? `${e.pageTitle} · ${e.pageUrl}` : e.pageUrl || "—"}
                  pill={e.date}
                />
              ))}
            </Timeline>
          )}
        </>
      )}
    </Modal>
  );
}
