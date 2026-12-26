import { useState } from "react";
import { useProfiles } from "../hooks/useProfiles";
import { useSaveSummary, useSummarize } from "../hooks/useStory";
import { effectiveProfile } from "../lib/providers";
import { failure, MAX_SUMMARY } from "../lib/story";
import type { Chat } from "../types";
import { CheckIcon } from "./icons";
import { Counter } from "./StoryParts";
import { Button, PressButton, TextAreaField } from "./ui";

export interface SummaryDraft {
  text: string;
  upto: number;
  // Came from Generate and has never been saved.
  proposed: boolean;
}

export function SummaryTab({ chat, draft, onChange }: { chat: Chat; draft: SummaryDraft; onChange: (d: SummaryDraft) => void }) {
  const summarize = useSummarize(chat.id);
  const save = useSaveSummary(chat.id);
  const summarizer = effectiveProfile(useProfiles().data, chat.profile_id).profile;
  const canGenerate = !summarizer?.managed && !summarizer?.image_only && !summarizer?.video_only;
  const [error, setError] = useState<string | null>(null);
  const busy = summarize.isPending || save.isPending;
  const edited = !draft.proposed && draft.text !== chat.summary;
  const total = chat.messages.length;

  async function generate() {
    setError(null);
    try {
      const res = await summarize.mutateAsync();
      onChange({ text: res.summary, upto: res.summary_upto, proposed: true });
    } catch (err) {
      setError(failure("summarize", err));
    }
  }

  async function persist(next: { summary: string; summary_upto: number }) {
    setError(null);
    try {
      const saved = await save.mutateAsync(next);
      onChange({ text: saved.summary, upto: saved.summary_upto, proposed: false });
    } catch (err) {
      setError(failure("save-summary", err));
    }
  }

  const status = draft.proposed
    ? `Not saved yet. This proposal would cover the first ${draft.upto} of ${total} messages. Edit it if you like, then Save to use it.`
    : edited
      ? "Unsaved edits."
      : chat.summary_upto > 0
        ? `Saved. Covers the first ${chat.summary_upto} of ${total} messages.`
        : "No summary yet.";

  return (
    <div className="flex flex-col gap-2">
      <TextAreaField
        label="Story so far"
        description="Replaces the older messages in what the model reads, which frees up context. Your chat itself is not changed."
        value={draft.text}
        maxLength={MAX_SUMMARY}
        rows={10}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
        className={`min-h-40 ${draft.proposed ? "border-accent" : ""}`}
        footer={<Counter n={draft.text.length} max={MAX_SUMMARY} />}
      >
        <p
          role="status"
          className={`rounded-xl px-3 py-2 text-[13px] ${draft.proposed ? "bg-note-bg text-text" : "text-muted"}`}
        >
          {status}
        </p>
      </TextAreaField>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
      {!canGenerate && <p className="text-[12px] text-muted">{summarizer?.image_only ? `${summarizer.name} only makes pictures, so it can't write a summary.` : summarizer?.video_only ? `${summarizer.name} only makes videos, so it can't write a summary.` : "Generating a summary is not part of the free trial."} You can still write one yourself.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canGenerate && (
          <PressButton
            type="button"
            onClick={generate}
            disabled={busy || edited}
            loading={summarize.isPending}
            title={edited ? "Save or discard your edits first" : undefined}
            hover={1.02}
            press={0.97}
            variant="secondary"
          >
            {summarize.isPending ? "Generating…" : "Generate"}
          </PressButton>
        )}
        <PressButton
          type="button"
          onClick={() => persist({ summary: draft.text, summary_upto: draft.text.trim() ? draft.upto : 0 })}
          disabled={busy || !(draft.proposed || edited)}
          loading={save.isPending}
          hover={1.02}
          press={0.97}
          variant="primary"
        >
          {!save.isPending && <CheckIcon width={16} height={16} />}
          {save.isPending ? "Saving…" : "Save"}
        </PressButton>
        {(draft.proposed || edited) && (
          <Button disabled={busy} onClick={() => onChange({ text: chat.summary, upto: chat.summary_upto, proposed: false })}>
            Discard changes
          </Button>
        )}
        <Button
          variant="danger"
          disabled={busy || (chat.summary_upto === 0 && !chat.summary && !draft.text)}
          onClick={() => persist({ summary: "", summary_upto: 0 })}
          className="ml-auto"
        >
          Reset
        </Button>
      </div>
    </div>
  );
}
