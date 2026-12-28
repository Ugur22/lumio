import { IS_LOCAL } from "../lib/brand";

export function LocalBadge() {
  if (!IS_LOCAL) return null;
  return <span title="Running on this computer" className="rounded-md bg-warn-bar px-1.5 py-0.5 text-xs font-semibold leading-none text-bg">Local</span>;
}
