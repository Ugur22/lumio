import { animated, useSpring } from "@react-spring/web";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ComponentPropsWithoutRef } from "react";
import { match } from "ts-pattern";
import { api } from "../api";
import { chatKey } from "../hooks/useChats";
import { APP_NAME } from "../lib/brand";
import { copyText } from "../lib/illustrations";
import { hostOf } from "../lib/providers";
import type { Illustration, VideoItem } from "../lib/illustrations";
import type { Thought } from "../lib/thinking";
import { useStream } from "../store/stream";
import type { Brainstorm, FailedImage, FailedVideo, IllustrationFailure, ProposedImage, ProposedVideo, SourceRef } from "../types";
import { AlertIcon, CheckIcon, CopyIcon, InfoIcon, LumioMark } from "./icons";
import { AttachedImage } from "./AttachedImage";
import { IllustrationNotes } from "./IllustrationNotes";
import { AnimatePicture, MakeAfterPicture, PictureScene, VideoScene } from "./PictureScene";
import { ReplyBody } from "./ReplyBody";
import { ThinkingStatus, ThoughtToggle } from "./ThinkingStatus";
import { Button } from "./ui";

export type Reply =
  // `thought` is the reasoning streamed live for this turn; it is never saved, so a reloaded chat has none.
  | { kind: "text"; content: string; streaming?: boolean; illustrate?: boolean; illustrations?: Illustration[]; videos?: VideoItem[]; chatId?: string | null; seq?: number; failedImages?: FailedImage[]; proposedImages?: ProposedImage[]; failedVideos?: FailedVideo[]; proposedVideos?: ProposedVideo[]; brainstorm?: Brainstorm | null; confirm?: boolean; systemNote?: string | null; thought?: Thought | null }
  | { kind: "thinking"; startedAt: number; reasoning: string }
  | { kind: "error"; message: string; notice?: boolean; busy?: boolean; chatId?: string | null }
  | { kind: "none" };

type AppearProps = ComponentPropsWithoutRef<"div"> & { live: boolean };

// Only new content animates in; history that was already there stays still.
function Appear({ live, ...rest }: AppearProps) {
  const style = useSpring({
    from: live ? { opacity: 0, y: 14, scale: 0.985 } : { opacity: 1, y: 0, scale: 1 },
    to: { opacity: 1, y: 0, scale: 1 },
    config: { tension: 240, friction: 24 },
  });
  return <animated.div {...rest} style={style} />;
}

interface TurnProps {
  question: string;
  // URLs of the images attached to the question (stored ones, or local previews while sending).
  images?: string[];
  // URLs of the videos attached to the question (stored ones, or local previews while sending).
  videos?: string[];
  reply: Reply;
  sources?: SourceRef[];
  notes?: string[];
  // The rewritten search query the app sent, shown next to the sources.
  query?: string | null;
  // Illustrations that failed during the send that produced this reply (live only).
  failures?: IllustrationFailure[];
  turnIndex?: number;
  highlighted?: boolean;
}

export function Turn({ question, images = [], videos = [], reply, sources = [], notes = [], query = null, failures = [], turnIndex, highlighted = false }: TurnProps) {
  // A turn that mounts while still waiting for its reply is new; history mounts with its reply.
  const [live] = useState(reply.kind === "thinking");

  const attachedTarget =
    reply.kind === "text" && !reply.streaming && reply.chatId && reply.seq !== undefined
      ? { chatId: reply.chatId, seq: reply.seq }
      : null;

  return (
    <div
      data-turn-index={turnIndex}
      className={`mb-8 max-[720px]:mb-5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-8 max-[720px]:[&:not(:first-child)]:border-t-0 max-[720px]:[&:not(:first-child)]:pt-0 ${
        highlighted ? "turn-highlight -mx-2 rounded-2xl px-2" : ""
      }`}
    >
      <AttachedImages urls={images} live={live} target={attachedTarget} />
      <AttachedUserVideos urls={videos} live={live} />
      {question && (
        <Appear
          live={live}
          className="ml-auto w-fit max-w-[85%] origin-right whitespace-pre-wrap break-words rounded-[12px_12px_3px_12px] bg-bubble px-4 py-2.5 shadow-soft [overflow-wrap:anywhere] max-[720px]:max-w-[82%] max-[720px]:rounded-[18px_18px_4px_18px] max-[720px]:px-3.5 max-[720px]:py-[9px] max-[720px]:text-[15px] max-[720px]:shadow-none"
        >
          {question}
        </Appear>
      )}
      {/* While thinking, the status line shows the query and the domains itself. */}
      {reply.kind !== "thinking" && <SourceChips sources={sources} notes={notes} query={query} />}
      {match(reply)
        .with({ kind: "text" }, (r) => (
          <Appear live={live} className="mt-5">
            <Who />
            {r.thought && <ThoughtToggle thought={r.thought} />}
            <ReplyBody chatId={r.chatId} seq={r.seq} failedImages={r.failedImages} proposedImages={r.proposedImages} videos={r.videos} failedVideos={r.failedVideos} proposedVideos={r.proposedVideos} brainstorm={r.brainstorm} content={r.content} illustrations={r.illustrations} streaming={r.streaming} illustrate={r.illustrate} confirm={r.confirm} />
            {r.systemNote && <p role="status" className="mt-3 rounded-xl bg-note-bg px-3 py-2 text-sm">{r.systemNote}</p>}
            {!r.streaming && <IllustrationNotes failures={failures} />}
            {!r.streaming && (
              <div className="flex flex-wrap items-center gap-x-2">
                <CopyButton text={copyText(r.content)} />
                {r.chatId && r.seq !== undefined && <PictureScene chatId={r.chatId} seq={r.seq} />}
                {r.chatId && r.seq !== undefined && <VideoScene chatId={r.chatId} seq={r.seq} />}
              </div>
            )}
          </Appear>
        ))
        .with({ kind: "thinking" }, (r) => (
          <div className="mt-5">
            <ThinkingStatus startedAt={r.startedAt} reasoning={r.reasoning} query={query} sources={sources} />
          </div>
        ))
        .with({ kind: "error" }, (r) => (
          <Appear
            live
            role={r.notice ? "status" : "alert"}
            className={`mt-5 flex items-start gap-3 rounded-xl border px-4 py-3 ${
              r.notice ? "border-border bg-note-bg text-text" : "border-warn-bar/40 bg-warn-bg text-warn-bar"
            }`}
          >
            {r.notice ? <InfoIcon className="mt-0.5 shrink-0" /> : <AlertIcon className="mt-0.5 shrink-0" />}
            <div className="min-w-0 flex-1 space-y-2">
              <span className="block [overflow-wrap:anywhere]">{r.notice ? r.message : `Failed: ${r.message}`}</span>
              {r.busy && r.chatId && <CancelRunningButton chatId={r.chatId} />}
            </div>
          </Appear>
        ))
        .with({ kind: "none" }, () => null)
        .exhaustive()}
    </div>
  );
}

function CancelRunningButton({ chatId }: { chatId: string }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api.cancelReply(chatId),
    onSuccess: () => {
      useStream.getState().drop(chatId);
      void qc.invalidateQueries({ queryKey: chatKey(chatId) });
    },
  });
  return (
    <div className="space-y-1">
      <Button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
        {cancel.isPending ? "Stopping…" : "Stop running reply"}
      </Button>
      {cancel.isError && <p className="text-xs">{cancel.error.message}</p>}
    </div>
  );
}

const STORED_IMAGE_RE = /\/images\/([0-9a-f]{32})$/;
const STORED_VIDEO_RE = /\/videos\/([0-9a-f]{32})$/;

function AttachedImages({ urls, live, target }: { urls: string[]; live: boolean; target: { chatId: string; seq: number } | null }) {
  if (urls.length === 0) return null;
  return (
    <Appear live={live} className="mb-2 ml-auto flex max-w-[85%] max-[720px]:max-w-[82%] flex-wrap justify-end gap-2">
      {urls.map((url, i) => {
        const storedId = STORED_IMAGE_RE.exec(url)?.[1];
        const imageId = target ? storedId : undefined;
        return (
          <div key={url} className="flex flex-col items-end">
            <AttachedImage url={url} label={`Attached image ${i + 1}`} mediaId={storedId} />
            {target && imageId && (
              <div role="group" aria-label={`Attached image ${i + 1} actions`} className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5 empty:hidden">
                <MakeAfterPicture chatId={target.chatId} seq={target.seq} imageId={imageId} />
                <AnimatePicture chatId={target.chatId} seq={target.seq} imageId={imageId} />
              </div>
            )}
          </div>
        );
      })}
    </Appear>
  );
}

function AttachedUserVideos({ urls, live }: { urls: string[]; live: boolean }) {
  if (urls.length === 0) return null;
  return (
    <Appear live={live} className="mb-2 ml-auto flex max-w-[85%] max-[720px]:max-w-[82%] flex-wrap justify-end gap-2">
      {urls.map((url, i) => (
        <video
          key={url}
          data-media-id={STORED_VIDEO_RE.exec(url)?.[1]}
          controls
          playsInline
          preload="metadata"
          aria-label={`Attached video ${i + 1}`}
          src={url}
          className="max-h-56 w-auto max-w-full rounded-xl border border-border bg-black shadow-soft"
        />
      ))}
    </Appear>
  );
}

// Page URLs come from the web, so only http(s) ones become links.
const isWebUrl = (url: string) => /^https?:\/\//i.test(url);

function SourceChips({ sources, notes, query }: { sources: SourceRef[]; notes: string[]; query: string | null }) {
  const searched = query?.trim() ?? "";
  if (sources.length === 0 && notes.length === 0 && !searched) return null;
  const chip = "max-w-full truncate rounded-lg border border-border bg-surface px-2 py-1";
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
      {searched && (
        <span className="max-w-full truncate text-muted" title={searched}>
          Searched: {searched}
        </span>
      )}
      {sources.length > 0 && (
        <span className="text-muted">
          Read {sources.length} {sources.length === 1 ? "source" : "sources"}
        </span>
      )}
      {sources.map((s) =>
        isWebUrl(s.url) ? (
          <a
            key={s.url}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            title={s.title || s.url}
            className={`${chip} text-accent hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent`}
          >
            {hostOf(s.url)}
          </a>
        ) : null,
      )}
      {notes.map((n) => (
        <span key={n} role="status" className="rounded-lg bg-warn-bg px-2 py-1 text-warn-bar">
          {n}
        </span>
      ))}
    </div>
  );
}

function Who() {
  return (
    // Phone replies run straight into the serif, like the mockup; the name row would only push them down.
    <div className="mb-2.5 flex items-center max-[720px]:hidden gap-2 text-[13px] font-semibold leading-none text-muted">
      <LumioMark size={20} />
      {APP_NAME}
    </div>
  );
}

// Copies the raw reply, not the rendered markup, so Markdown survives a paste.
function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1500);
  }

  const label = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy message";
  return (
    <Button variant="bare"
      type="button"
      onClick={copy}
      aria-label={label}
      title={label}
      className="-ml-1.5 mt-2 grid size-7 place-items-center rounded-lg text-muted hover:bg-surface hover:text-text"
    >
      {state === "copied" ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
    </Button>
  );
}
