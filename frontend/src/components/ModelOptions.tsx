import { ComboboxOption } from "@headlessui/react";
import { useId, useMemo } from "react";
import { customCandidate, groupModels, isFree, type PriceFilter } from "../lib/modelOptions";
import type { ModelsResult } from "../types";
import { focusRing } from "./ui/styles";

export interface ModelCatalog {
  models: readonly string[];
  prices?: ModelsResult["prices"];
}

interface FilterProps extends ModelCatalog {
  filter: PriceFilter;
  onFilter: (filter: PriceFilter) => void;
}

export function ModelFilters({ models, prices, filter, onFilter }: FilterProps) {
  if (!prices) return null;
  const ids = [...new Set(models)];
  const free = ids.filter((id) => isFree(prices[id])).length;
  const filters = [
    ["all", `All ${ids.length}`], ["free", `Free ${free}`], ["input", "Input ↑"], ["output", "Output ↑"],
  ] as const;
  return (
    <div className="mb-2 space-y-1">
      <div role="group" aria-label="Filter or sort models" className="flex flex-wrap gap-1 rounded-xl bg-bg p-1 text-xs tabular-nums">
        {filters.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={filter === id}
            title={id === "input" || id === "output" ? `Lowest ${id} price first` : undefined}
            className={`grow rounded-lg px-2 py-1.5 font-medium text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft max-[720px]:py-2 ${focusRing}`}
            onClick={() => onFilter(id)}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-right text-xs text-muted">Input / output · USD per 1M tokens</p>
    </div>
  );
}

interface OptionsProps extends ModelCatalog {
  query: string;
  filter: PriceFilter;
  valueFor: (model: string) => unknown;
  empty?: string;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumSignificantDigits: 6 });
const row =
  "mx-1.5 cursor-pointer rounded-lg px-2.5 py-1.5 text-text data-[focus]:bg-bg data-[selected]:bg-accent/10 data-[selected]:font-medium data-[selected]:text-accent max-[720px]:py-3 max-[720px]:text-base";

export function ModelOptions({ models, prices, query, filter, valueFor, empty }: OptionsProps) {
  const uid = useId();
  const mode = prices ? filter : "all";
  const groups = useMemo(() => groupModels(models, query, mode, prices), [models, query, mode, prices]);
  const custom = mode === "all" && customCandidate(models, query);

  return (
    <>
      {groups.map((g, gi) => (
        <div key={g.vendor} role="group" aria-labelledby={g.vendor ? `${uid}-g-${gi}` : undefined}>
          {g.vendor && (
            <div id={`${uid}-g-${gi}`} className="px-3 pb-0.5 pt-1.5 text-[12px] font-medium text-muted">
              {g.vendor}
            </div>
          )}
          {g.items.map((m) => {
            const price = prices?.[m];
            return (
              <ComboboxOption key={m} value={valueFor(m)} className={`${row} flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5`}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{m}</span>
                {price && (isFree(price) ?
                  <span className="rounded-md bg-note-bg px-1.5 py-0.5 text-xs font-medium text-note-bar">Free</span> :
                  <span className="ml-auto whitespace-nowrap text-xs tabular-nums text-muted">
                    {usd.format(price.input)} / {usd.format(price.output)}
                  </span>
                )}
              </ComboboxOption>
            );
          })}
        </div>
      ))}
      {custom && (
        <ComboboxOption value={valueFor(custom)} className={`${row} truncate`}>Use &ldquo;{custom}&rdquo;</ComboboxOption>
      )}
      {groups.length === 0 && !custom && empty && (
        <div role="status" className="px-3 py-2 text-[13px] text-muted">
          {mode === "free" ? (query.trim() ? "No free models match your search." : "This provider lists no free chat models.") :
            models.length ? "No matching models." : empty}
        </div>
      )}
    </>
  );
}
