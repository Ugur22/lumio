import { Combobox, ComboboxInput, ComboboxOptions } from "@headlessui/react";
import { useRef, useState } from "react";
import type { PriceFilter } from "../lib/modelOptions";
import { ModelFilters, ModelOptions, type ModelCatalog } from "./ModelOptions";

interface Props extends ModelCatalog {
  value: string;
  onChange: (value: string) => void;
  className: string;
}

export function ModelCombobox({ value, models, prices, onChange, className }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<PriceFilter>("all");
  // Separate from `value`: opening must list every model, not just those matching the id already in the field.
  const [query, setQuery] = useState("");

  return (
    <Combobox
      // Headless UI scrolls to the selection on open. Price views should start at the cheapest row.
      value={filter === "all" || !prices ? value : null}
      immediate
      onChange={(next: string | null) => next !== null && onChange(next)}
      onClose={() => setQuery("")}
    >
      <ModelFilters models={models} prices={prices} filter={filter} onFilter={(next) => {
        setFilter(next);
        input.current?.focus();
      }} />
      <div className="relative">
        <ComboboxInput
          ref={input}
          aria-label="Model"
          displayValue={() => value}
          onChange={(e) => {
            onChange(e.target.value);
            setQuery(e.target.value);
          }}
          autoComplete="off"
          spellCheck={false}
          className={`${className} w-full`}
        />
        {/*
          No `anchor`: that portals the list to <body>, which sits outside the modal <dialog>'s top layer
          and is inert while the dialog is open. Rendering inline keeps it clickable.
        */}
        <ComboboxOptions
          modal={false}
          className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-xl border border-border bg-surface py-1 shadow-lift"
        >
          <ModelOptions models={models} prices={prices} query={query} filter={filter} valueFor={(m) => m}
            empty="No model list yet. Type a model ID, or use Refresh." />
        </ComboboxOptions>
      </div>
    </Combobox>
  );
}
