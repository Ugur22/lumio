import { useVideoActions, videoSceneKey } from "../hooks/useVideoActions";
import { useProposals } from "../store/proposals";
import type { FailedVideo } from "../types";
import { VideoIcon } from "./icons";
import { Button } from "./ui";

export function FailedVideoCard({ chatId, seq, failure }: { chatId: string; seq?: number; failure: FailedVideo }) {
  const { busy, propose } = useVideoActions(chatId);
  const error = useProposals((s) => (seq !== undefined ? s.errors[videoSceneKey(chatId, seq)] : undefined));
  return (
    <figure className="my-4 max-w-[62ch] space-y-2 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <VideoIcon width={18} height={18} /> Video failed {failure.status && `(${failure.status})`}
      </figcaption>
      <p>{failure.detail}</p>
      <details className="text-muted">
        <summary className="cursor-pointer">Original prompt</summary>
        {failure.prompt}
      </details>
      {seq !== undefined && (
        <Button variant="secondary" disabled={busy} onClick={() => void propose(seq, failure.prompt)}>
          Edit and redo
        </Button>
      )}
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </figure>
  );
}
