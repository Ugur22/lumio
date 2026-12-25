import { useState, type FormEvent } from "react";
import { useWebKeyActions, useWebStatus } from "../hooks/useWebSearch";
import { keyHome } from "../lib/providers";
import { TrashIcon } from "./icons";
import { Button, PressButton, TextInput } from "./ui";

export function WebSearchSection({ locked }: { locked: boolean }) {
  const { data } = useWebStatus();
  const actions = useWebKeyActions();
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (err) {
      setFailure((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const typed = key.trim();
    if (!typed || locked) return;
    // Cleared before the request settles so the secret never lingers in the DOM or state.
    setKey("");
    return run(async () => {
      await actions.save(typed);
      setReplacing(false);
    });
  }

  const showForm = data !== undefined && (!data.configured || replacing || locked);

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="text-[13px] font-medium">Web search</h3>
      {data?.configured && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
          <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-note-bar" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">Tavily</div>
            <div className="truncate text-[12px] text-muted">
              Key {keyHome(data.key_store)}{data.last4 ? ` ending in ${data.last4}` : ""}
            </div>
          </div>
          <Button disabled={locked} onClick={() => setReplacing((on) => !on)}>{replacing ? "Cancel" : "Replace"}</Button>
          <Button variant="danger" disabled={busy || locked} onClick={() => run(actions.remove)}>
            <TrashIcon width={16} height={16} />
            Remove
          </Button>
        </div>
      )}
      {locked && (
        <p id="web-key-locked" className="text-[12px] text-muted">
          Web search is not part of the free trial. You can add a Tavily key when it ends.
        </p>
      )}
      {data && !data.configured && !locked && (
        <p className="text-[12px] text-muted">No Tavily key. The Web toggle needs one; pasted links work without it.</p>
      )}
      {showForm && (
        <form onSubmit={onSubmit} className="flex items-center gap-2">
          <TextInput
            type="password"
            aria-label="Tavily API key"
            disabled={locked}
            aria-describedby={locked ? "web-key-locked" : undefined}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your Tavily API key"
            className="min-w-0 flex-1"
          />
          <PressButton type="submit" disabled={busy || locked || !key.trim()} hover={1.02} press={0.97} variant="secondary">
            Save
          </PressButton>
        </form>
      )}
      {failure && <p role="alert" className="text-warn-bar">{failure}</p>}
    </div>
  );
}
