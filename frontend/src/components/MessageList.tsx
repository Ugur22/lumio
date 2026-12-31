import { animated, useSpring, useTrail } from "@react-spring/web";
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { match } from "ts-pattern";
import { imageUrl, videoUrl } from "../api";
import type { JumpTarget } from "../hooks/useChatMediaViewer";
import { scrollMemory } from "../lib/scrollMemory";
import { thoughtOf } from "../lib/thinking";
import { streamKeyFor, useStream } from "../store/stream";
import type { IllustrationFailure, Message, SourceRef } from "../types";
import { BookIcon, GlobeIcon, ImageIcon, LumioMark, PencilIcon } from "./icons";
import { Button, PressButton } from "./ui";
import { FirstRun } from "./FirstRun";
import { Turn, type Reply } from "./Turn";

interface Props {
  messages: Message[];
  chatId: string | null;
  streamKey?: string;
  jumpTarget?: JumpTarget | null;
  // Opens the Providers dialog from the first-run onboarding.
  onManage: () => void;
}

// `send` tiles are complete requests; the others are templates that need the user's own text first.
const SUGGESTIONS = [
  { title: "Open a story", text: "Write the opening scene of a noir story set in a rainy harbour town.", send: true },
  { title: "Continue the scene", text: "Two rivals are stuck in a stalled elevator. Continue the scene, with dialogue.", send: true },
  { title: "Tighten my writing", text: "Review this paragraph and point out what to tighten:\n\n", send: false },
  { title: "Explain simply", text: "Explain a hard idea to me as if I'm new to it, with one concrete example.", send: false },
];

export function MessageList({ messages, chatId, streamKey, jumpTarget = null, onManage }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [highlightedTurn, setHighlightedTurn] = useState<number | null>(null);
  const key = streamKey ?? streamKeyFor(chatId);
  const entry = useStream((s) => s.streams[key]);
  const pending = entry?.pending ?? null;
  const liveSources = entry?.sources ?? [];
  const liveNotes = entry?.notes ?? [];
  const liveQuery = entry?.query ?? null;
  const failures = entry?.failures ?? [];
  const reasoning = entry?.reasoning ?? "";
  const startedAt = entry?.startedAt ?? null;
  const textAt = entry?.textAt ?? null;

  // Follow the stream only while the reader is at the bottom; scrolling up lets go.
  const stick = useRef(true);
  const restoredFor = useRef<string | null>(null);
  const appliedJumpSeq = useRef<number | null>(null);
  const streaming = pending?.status === "streaming";
  const turnCount = Math.ceil(messages.length / 2) + (pending ? 1 : 0);
  const hasPendingJump = Boolean(
    jumpTarget && (!jumpTarget.chatId || jumpTarget.chatId === chatId) && appliedJumpSeq.current !== jumpTarget.seq,
  );

  // Restore saved reading position on chat switch (or jump straight to the bottom if none / previously at bottom).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (restoredFor.current === key) return;
    if (turnCount === 0) {
      restoredFor.current = null;
      stick.current = true;
      return;
    }
    if (hasPendingJump) {
      stick.current = false;
      restoredFor.current = key;
      return;
    }
    const saved = scrollMemory.get(key);
    if (!saved || saved.atBottom) {
      stick.current = true;
      el.scrollTop = el.scrollHeight;
    } else {
      stick.current = false;
      el.scrollTop = Math.min(saved.top, el.scrollHeight);
    }
    restoredFor.current = key;
  }, [key, turnCount, hasPendingJump]);

  // Not cancelled when a new token arrives: that would turn the once-per-frame throttle into a debounce and
  // the list would only follow the reply when tokens pause.
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    if (pending?.status === "thinking") {
      stick.current = true;
      scrollMemory.delete(key);
    }
    const el = ref.current;
    if (!el || !stick.current || hasPendingJump || restoredFor.current !== key) return;
    if (!streaming) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      return;
    }
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (stick.current) el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
    });
  }, [key, messages, pending, streaming, hasPendingJump]);

  // The thinking block grows as reasoning streams in, and images load late, so the list's height changes without
  // `messages` or `pending` changing. Watching the content keeps the reader at the bottom through all of it.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const inner = content.current;
    if (!el || !inner || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  // Jump straight to a turn or media item chosen from the gallery, releasing auto-scroll stickiness.
  useEffect(() => {
    if (!jumpTarget) return;
    if (jumpTarget.chatId && jumpTarget.chatId !== chatId) return;
    if (appliedJumpSeq.current === jumpTarget.seq) return;
    const container = ref.current;
    if (!container) return;
    const target =
      container.querySelector<HTMLElement>(`[data-media-id="${jumpTarget.mediaId}"]`) ??
      container.querySelector<HTMLElement>(`[data-turn-index="${jumpTarget.turnIndex}"]`);
    if (!target) return;
    appliedJumpSeq.current = jumpTarget.seq;
    stick.current = false;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView?.({ behavior: calm ? "auto" : "smooth", block: "center" });
    setHighlightedTurn(jumpTarget.turnIndex);
    const timer = setTimeout(() => setHighlightedTurn(null), 1700);
    return () => clearTimeout(timer);
  }, [jumpTarget, chatId, messages.length]);

  // Messages alternate user/assistant, so pairing them gives one visual turn each.
  const turns: { question: string; images: string[]; videos: string[]; reply: Reply; sources: SourceRef[]; notes: string[]; query: string | null; failures: IllustrationFailure[] }[] = [];
  for (let i = 0; i < messages.length; i += 2) {
    const q = messages[i];
    const a = messages[i + 1];
    if (q) {
      const illustrations = chatId && a ? a.images.map((r) => ({ id: r.id, url: imageUrl(chatId, r.id), prompt: r.prompt ?? null, model: r.model, size: r.size, editOf: r.edit_of, editSources: r.edit_sources })) : [];
      const videos = chatId && a
        ? (a.videos ?? []).map((v) => ({
            id: v.id,
            url: videoUrl(chatId, v.id),
            prompt: v.prompt ?? null,
            model: v.model,
            resolution: v.resolution,
            ratio: v.ratio,
            duration: v.duration,
            audio: v.audio,
            sourceImages: v.source_images,
            sourceVideos: v.source_videos,
          }))
        : [];
      const reply: Reply = a ? { kind: "text", content: a.content, illustrations, videos, chatId, seq: i + 1, failedImages: a.failed_images, proposedImages: a.proposed_images, failedVideos: a.failed_videos, proposedVideos: a.proposed_videos, brainstorm: a.brainstorm, systemNote: a.system_note } : { kind: "none" };
      const images = chatId ? q.images.map((r) => imageUrl(chatId, r.id)) : [];
      const userVideos = chatId ? (q.videos ?? []).map((v) => videoUrl(chatId, v.id)) : [];
      turns.push({ question: q.content, images, videos: userVideos, reply, sources: q.sources, notes: [], query: q.query ?? null, failures: [] });
    }
  }
  if (pending) {
    turns.push({
      question: pending.text,
      images: pending.images,
      videos: pending.videos ?? [],
      reply: match(pending)
        .returnType<Reply>()
        .with({ status: "thinking" }, () => ({ kind: "thinking", startedAt: startedAt ?? Date.now(), reasoning }))
        .with({ status: "streaming" }, (p) => ({ kind: "text", content: p.reply, streaming: true, illustrate: p.illustrate, confirm: p.confirm, thought: thoughtOf(reasoning, startedAt, textAt) }))
        .with({ status: "error" }, (p) => ({ kind: "error", message: p.error, notice: p.notice, busy: p.busy, chatId }))
        .exhaustive(),
      sources: liveSources,
      notes: liveNotes,
      query: liveQuery,
      failures,
    });
  } else if (chatId && failures.length > 0) {
    // The turn just sent is now saved; the notes stay on its reply until the next send or chat switch.
    const last = turns[turns.length - 1];
    if (last && last.reply.kind === "text") last.failures = failures.filter((f) => !f.id);
  }
  // The reasoning of the turn just sent stays folded on its reply until the next send or chat switch; it was never saved.
  if (!pending && chatId && reasoning) {
    const last = turns[turns.length - 1];
    if (last && last.reply.kind === "text") last.reply = { ...last.reply, thought: thoughtOf(reasoning, startedAt, textAt) };
  }

  return (
    <section
      ref={ref}
      data-image-bounds
      aria-live={streaming ? "off" : "polite"}
      onScroll={(e) => {
        if (restoredFor.current !== key || turnCount === 0) return;
        const el = e.currentTarget;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        stick.current = atBottom;
        scrollMemory.set(key, { top: el.scrollTop, atBottom });
      }}
      // Blank chat: the heading hugs the composer below instead of floating at the top.
      className={`relative flex-1 overflow-y-auto overflow-x-hidden px-5 py-6 max-[720px]:px-4 [overflow-wrap:anywhere] ${turns.length === 0 ? "flex flex-col justify-end max-[720px]:justify-center" : ""}`}
    >
      <div ref={content} className="mx-auto w-full max-w-[720px]">
        {turns.length === 0 ? (
          <FirstRun onManage={onManage} fallback={<EmptyHeading />} />
        ) : (
          turns.map((t, i) => (
            <Turn
              key={i}
              turnIndex={i}
              highlighted={highlightedTurn === i}
              question={t.question}
              images={t.images}
              videos={t.videos}
              reply={t.reply}
              sources={t.sources}
              notes={t.notes}
              query={t.query}
              failures={t.failures}
            />
          ))
        )}
      </div>
    </section>
  );
}

function EmptyHeading() {
  const style = useSpring({ from: { opacity: 0, y: 18 }, to: { opacity: 1, y: 0 }, config: { tension: 220, friction: 24 } });
  return (
    <animated.div style={style} className="mb-2 max-[720px]:flex max-[720px]:flex-col max-[720px]:items-center max-[720px]:gap-3.5 max-[720px]:px-1 max-[720px]:text-center">
      <LumioMark size={48} aria-hidden="true" className="min-[721px]:hidden" />
      <h2 className="font-display text-[2.1rem] font-semibold leading-tight max-[720px]:text-2xl">What shall we write?</h2>
      <p className="mt-2 text-muted max-[720px]:hidden">Pick a starting point, or just start typing.</p>
    </animated.div>
  );
}

// Rendered under the composer on a blank chat, so the input sits where the eye already is.
export function Starters({ ref, leavingAt, onPick, onStory, disabled }: { ref?: Ref<HTMLDivElement>; leavingAt?: number; onPick: (text: string, send: boolean) => void; onStory: () => void; disabled: boolean }) {
  const trail = useTrail(SUGGESTIONS.length, {
    from: { opacity: 0, y: 18 },
    to: { opacity: 1, y: 0 },
    config: { tension: 220, friction: 24 },
  });

  return (
    <div
      ref={ref}
      // Leaving: fade in place without holding layout space, so the composer can dock underneath.
      style={leavingAt === undefined ? undefined : { position: "absolute", top: leavingAt, left: 0, right: 0 }}
      className={`mx-auto w-full max-w-[760px] px-5 pb-6 transition-opacity duration-200 ${leavingAt === undefined ? "" : "pointer-events-none opacity-0"}`}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {trail.map((style, i) => {
          const s = SUGGESTIONS[i];
          if (!s) return null;
          return (
            <animated.div key={s.title} style={style}>
              <PressButton
                type="button"
                press={0.98}
                disabled={disabled && s.send}
                onClick={() => onPick(s.text, s.send)}
                className="h-full w-full rounded-2xl border border-border bg-surface p-4 text-left shadow-soft transition-colors hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
              >
                <span className="block font-display text-base font-semibold">{s.title}</span>
                <span className="mt-1 block text-sm text-muted">{s.text.trim()}</span>
              </PressButton>
            </animated.div>
          );
        })}
      </div>
      <p className="mt-6 text-sm text-muted">
        Writing something longer?{" "}
        <Button variant="bare"
          type="button"
          onClick={onStory}
          className="rounded text-accent underline underline-offset-2 hover:brightness-90"
        >
          Set up your story
        </Button>{" "}
        so the characters and world stay consistent.
      </p>
    </div>
  );
}

// Phone counterpart of Starters: plain one-line rows above the composer, gone once typing starts.
// The keyboard check is CSS (root carries data-keyboard="open") so it never waits on a render.
export function QuickActions({
  focused,
  canAttach,
  canWeb = true,
  onStory,
  onScene,
  onWeb,
  onAttach,
}: {
  focused: boolean;
  canAttach: boolean;
  // False for the free trial, which has no web search.
  canWeb?: boolean;
  onStory: () => void;
  onScene: () => void;
  onWeb: () => void;
  onAttach: () => void;
}) {
  if (focused) return null;
  const rows = [
    { label: "Continue my story", Icon: BookIcon, run: onStory },
    { label: "Write a scene", Icon: PencilIcon, run: onScene },
    ...(canWeb ? [{ label: "Search the web", Icon: GlobeIcon, run: onWeb }] : []),
    ...(canAttach ? [{ label: "Attach an image", Icon: ImageIcon, run: onAttach }] : []),
  ];
  return (
    <ul aria-label="Quick actions" className="flex flex-none flex-col px-[18px] pb-2.5 [[data-keyboard=open]_&]:hidden">
      {rows.map(({ label, Icon, run }) => (
        <li key={label}>
          <button
            type="button"
            onClick={run}
            className="flex min-h-12 w-full items-center gap-3.5 rounded-lg text-left text-[16px] text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Icon width={22} height={22} className="flex-none text-muted" />
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}
