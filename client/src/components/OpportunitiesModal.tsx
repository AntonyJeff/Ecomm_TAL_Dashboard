import { useEffect, useState } from "react";
import { fetchOpportunities, type OpportunityRow } from "../api";
import { Modal } from "./Modal";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "USD 12,000" (deal currency) plus the rupee value in brackets when the deal isn't in INR. */
function money(value: number | null, currency: string, inrValue?: number | null): { main: string; sub: string } {
  if (value === null) return { main: "—", sub: "" };
  const main = `${currency} ${num.format(value)}`;
  return { main, sub: inrValue != null && currency !== "INR" ? `₹${inr.format(inrValue)}` : "" };
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "opp-wide" : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function OpportunitiesModal({
  accountId,
  accountName,
  instanceUrl,
  onClose,
}: {
  accountId: string;
  accountName: string;
  instanceUrl: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchOpportunities>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchOpportunities(accountId)
      .then((r) => !cancelled && setData(r))
      .catch((e) => !cancelled && setError(String(e.message || e)));
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

  const card = (o: OpportunityRow) => {
    const amount = money(o.amount, o.currency, o.amountInr);
    const pastDue = o.closeDate !== null && o.closeDate < today;
    return (
      <div className="opp-card" key={o.id}>
        <div className="opp-card-top">
          {instanceUrl ? (
            <a
              className="opp-name"
              href={`${instanceUrl}/lightning/r/Opportunity/${o.id}/view`}
              target="_blank"
              rel="noreferrer"
            >
              {o.name}
            </a>
          ) : (
            <span className="opp-name">{o.name}</span>
          )}
          <span className="opp-stage">{o.stage}</span>
        </div>
        <dl className="opp-grid">
          <Field label="Account">{accountName}</Field>
          <Field label="Amount">
            {amount.main}
            {amount.sub && <span className="opp-sub"> ({amount.sub})</span>}
          </Field>
          <Field label="Expected close">
            <span className={pastDue ? "opp-pastdue" : undefined}>
              {fmtDate(o.closeDate)}
              {pastDue && <span className="opp-sub"> · past due</span>}
            </span>
          </Field>
          <Field label="Projected revenue (annual)">
            {o.projectedAnnual !== null ? money(o.projectedAnnual, o.currency).main : "—"}
          </Field>
          <Field label="Projected revenue (monthly)">
            {o.projectedMonthly !== null ? money(o.projectedMonthly, o.currency).main : "—"}
          </Field>
          <Field label="Expected amount">
            {o.expectedRevenue !== null ? money(o.expectedRevenue, o.currency).main : "—"}
            {o.probability !== null && <span className="opp-sub"> · {o.probability}%</span>}
          </Field>
          <Field label="Price book">{o.pricebook || "—"}</Field>
          <Field label="Owner">{o.owner || "—"}</Field>
          <Field label="Type">{o.type || "—"}</Field>
          <Field label="Lead source">{o.leadSource || "—"}</Field>
          <Field label="Forecast">{o.forecast || "—"}</Field>
          <Field label="Budget confirmed">{o.budgetConfirmed ? "Yes" : "No"}</Field>
          <Field label="In this stage">
            {o.daysInStage !== null ? `${o.daysInStage} day${o.daysInStage === 1 ? "" : "s"}` : "—"}
            {o.lastStageChange && <span className="opp-sub"> · since {fmtDate(o.lastStageChange)}</span>}
          </Field>
          <Field label="Created">{fmtDate(o.createdDate)}</Field>
          {o.productMix && <Field label="Deal product mix">{o.productMix}</Field>}
          {o.competitors.length > 0 && (
            <Field label="Competitors" wide>
              <div className="opp-chips">
                {o.competitors.map((c) => (
                  <span className="opp-chip opp-chip--comp" key={c}>
                    {c}
                  </span>
                ))}
              </div>
            </Field>
          )}
          {o.nextSteps && <Field label="Next steps" wide>{o.nextSteps}</Field>}
          {o.description && <Field label="Description" wide>{o.description}</Field>}
        </dl>
        {o.products.length > 0 && (
          <table className="opp-products">
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">Quantity</th>
                <th className="num">Unit price</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {o.products.map((p, i) => (
                <tr key={i}>
                  <td>{p.name}</td>
                  <td className="num">{p.quantity !== null ? num.format(p.quantity) : "—"}</td>
                  <td className="num">{p.unitPrice !== null ? num.format(p.unitPrice) : "—"}</td>
                  <td className="num">{p.total !== null ? `${o.currency} ${num.format(p.total)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  };

  return (
    <Modal
      eyebrow="Opportunity"
      badge={data ? `${data.opportunities.length} open` : undefined}
      title={accountName}
      onClose={onClose}
    >
      {error && <p className="error">{error}</p>}
      {!data && !error && <p>Loading…</p>}
      {data && data.opportunities.length === 0 && <p>No open opportunities found.</p>}
      {data && data.opportunities.length > 0 && (
        <>
          <p className="modal-summary">
            {data.openTotalInr > 0 ? `Open pipeline: ₹${inr.format(data.openTotalInr)}. ` : ""}
            Amounts show the deal currency, with the rupee value in brackets.
          </p>
          {data.opportunities.map(card)}
        </>
      )}
    </Modal>
  );
}
