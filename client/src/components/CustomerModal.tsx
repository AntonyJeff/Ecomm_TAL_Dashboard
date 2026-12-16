import { useEffect, useState } from "react";
import { fetchCustomerDetails, type CustomerDetails } from "../api";
import { Modal } from "./Modal";

const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

const pretty = (s: string) => (s ? s.replace(/_/g, " ") : "—");

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "opp-wide" : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function CustomerModal({
  accountId,
  accountName,
  onClose,
}: {
  accountId: string;
  accountName: string;
  onClose: () => void;
}) {
  const [c, setC] = useState<CustomerDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchCustomerDetails(accountId)
      .then((r) => !cancelled && setC(r))
      .catch((e) => !cancelled && setError(String(e.message || e)));
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const amt = (v: number | null) => (v === null ? "—" : `${c?.currency || "INR"} ${money.format(v)}`);

  return (
    <Modal eyebrow="Customer" badge={c ? c.status || undefined : undefined} title={accountName} onClose={onClose}>
      {error && <p className="error">{error}</p>}
      {!c && !error && <p>Loading…</p>}
      {c && (
        <>
          <p className="modal-summary">
            Active customer
            {c.statusUpdated ? ` since ${fmtDate(c.statusUpdated)}` : ""}
            {c.wonDeals > 0
              ? ` · ${c.wonDeals} Closed Won deal${c.wonDeals === 1 ? "" : "s"}${c.lastWonDate ? `, latest ${fmtDate(c.lastWonDate)}` : ""}`
              : ""}
            .
          </p>
          <div className="opp-card">
            <dl className="opp-grid">
              <Field label="Customer entity">{c.entity || "—"}</Field>
              <Field label="Account type">{pretty(c.accountType)}</Field>
              <Field label="Business type">{c.businessType || "—"}</Field>
              <Field label="Client type">{c.clientType || "—"}</Field>
              <Field label="Type of business">{c.type || "—"}</Field>
              <Field label="Industry">{c.industry || "—"}</Field>
              <Field label="Contract start">{fmtDate(c.contractStart)}</Field>
              <Field label="Contract end">{fmtDate(c.contractEnd)}</Field>
              <Field label="Current ARR">{amt(c.currentArr)}</Field>
              <Field label="Renewal ARR">{amt(c.renewalArr)}</Field>
              <Field label="Account owner">{c.owner || "—"}</Field>
              <Field label="CSM">{c.csm || "—"}</Field>
              <Field label="CRS (retention)">{c.crs || "—"}</Field>
              <Field label="Products (Salesforce account field)" wide>
                {c.products.length > 0 ? (
                  <div className="opp-chips">
                    {c.products.map((p) => (
                      <span className="opp-chip" key={p}>
                        {p}
                      </span>
                    ))}
                  </div>
                ) : (
                  "Not filled in"
                )}
              </Field>
              {c.expiries.length > 0 && (
                <Field label="Contract expiry by product" wide>
                  {c.expiries.map((e) => `${e.product}: ${fmtDate(e.date)}`).join(" · ")}
                </Field>
              )}
            </dl>
          </div>
          {c.wonProducts.length > 0 && (
            <>
              <div className="opp-section-title">Products bought (from Closed Won deals)</div>
              <div className="opp-card">
                <table className="opp-products" style={{ marginTop: 0 }}>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Deals</th>
                      <th className="num">Last won</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.wonProducts.map((p) => (
                      <tr key={p.name}>
                        <td>{p.name}</td>
                        <td className="num">{p.deals}</td>
                        <td className="num">{fmtDate(p.lastWon)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
