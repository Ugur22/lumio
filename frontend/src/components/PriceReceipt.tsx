export interface ReceiptRow {
  label: string;
  detail: string;
  amount: string;
}

// What a price is made of, shown right above the button that spends it.
export function PriceReceipt({ rows, total, hint }: { rows: ReceiptRow[]; total: string; hint: string }) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface p-3">
      <dl aria-label="Price breakdown" className="space-y-1.5 tabular-nums">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3">
            <dt className="flex min-w-0 flex-wrap gap-x-2">
              {row.label} <span className="text-muted">{row.detail}</span>
            </dt>
            <dd className="shrink-0">{row.amount}</dd>
          </div>
        ))}
        <div aria-live="polite" aria-atomic="true" className="flex items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold">
          <dt>Estimated total</dt>
          <dd className="shrink-0">{total}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted">{hint}</p>
    </div>
  );
}
