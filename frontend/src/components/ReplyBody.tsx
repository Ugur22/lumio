import { useId, useLayoutEffect, useRef, useState } from "react";
import { imageUrl } from "../api";
import { aspectOf, imageMetaText, isAutoSize, splitReply, type Illustration, type VideoItem } from "../lib/illustrations";
import type { Brainstorm, FailedImage, FailedVideo, ProposedImage, ProposedVideo } from "../types";
import { BrainstormCard, BrainstormPending } from "./question-card/BrainstormCard";
import { BeforeAfterView } from "./BeforeAfterView";
import { FailedImageCard } from "./FailedImageCard";
import { FailedVideoCard } from "./FailedVideoCard";
import { AttachedImage } from "./AttachedImage";
import { AttachedVideo } from "./AttachedVideo";
import { useChatMedia } from "./ChatMediaContext";
import { ChevronDownIcon, ChevronUpIcon, GalleryIcon, ImageIcon, UserIcon } from "./icons";
import { IllustratingBox } from "./IllustratingBox";
import { Markup } from "./Markup";
import { AnimatePicture, MakeAfterPicture, RedoPicture, RedoVideo } from "./PictureScene";
import { GenerateAll, ProposedImageCard } from "./ProposedImageCard";
import { ProposedVideoCard } from "./ProposedVideoCard";
import { openNewShot } from "../store/shots";
import { Button } from "./ui";
import { cx, focusRing, mediaActionChip, mediaActionChipActive } from "./ui/styles";

interface Props {
  content: string;
  chatId?: string | null;
  seq?: number;
  failedImages?: FailedImage[];
  proposedImages?: ProposedImage[];
  videos?: VideoItem[];
  failedVideos?: FailedVideo[];
  proposedVideos?: ProposedVideo[];
  brainstorm?: Brainstorm | null;
  illustrations?: Illustration[];
  streaming?: boolean;
  // Whether the turn in flight was sent with Illustrate on; only matters while streaming.
  illustrate?: boolean;
  confirm?: boolean;
}

export function ReplyBody({
  chatId,
  seq,
  failedImages,
  proposedImages = [],
  videos = [],
  failedVideos = [],
  proposedVideos = [],
  brainstorm = null,
  content,
  illustrations = [],
  streaming = false,
  illustrate = true,
  confirm = false,
}: Props) {
  // Media present on first mount belongs to chat history and renders still; newly finished items animate in.
  const [initialMediaIds] = useState(
    () => new Set([...illustrations.map((item) => item.id), ...videos.map((item) => item.id)]),
  );
  const segments = splitReply(content, illustrations, streaming, illustrate, failedImages, proposedImages, brainstorm, videos, failedVideos, proposedVideos);
  // Plain replies keep the exact single-Markup tree they always had.
  if (segments.length === 1 && segments[0]?.kind === "text") return <Markup text={segments[0].text} streaming={streaming} />;

  let n = 0;
  let vn = 0;
  const inCard = segments.find((s) => s.kind === "brainstorm")?.storm.offer_id;
  const standalone = proposedImages.filter((o) => o.id !== inCard);
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === "text") {
          // Only the last text can still be growing.
          const live = streaming && i === segments.length - 1;
          return <Markup key={i} text={seg.text} streaming={live} />;
        }
        if (seg.kind === "failed") {
          return chatId && <FailedImageCard key={seg.failure.id} chatId={chatId} failure={seg.failure} />;
        }
        if (seg.kind === "proposed") {
          return chatId && <ProposedImageCard key={seg.offer.id} chatId={chatId} seq={seq} offer={seg.offer} />;
        }
        if (seg.kind === "failed_video") {
          return chatId && <FailedVideoCard key={seg.failure.id} chatId={chatId} seq={seq} failure={seg.failure} />;
        }
        if (seg.kind === "proposed_video") {
          return chatId && <ProposedVideoCard key={seg.offer.id} chatId={chatId} offer={seg.offer} />;
        }
        if (seg.kind === "video") {
          vn += 1;
          const { video } = seg;
          const arrived = !initialMediaIds.has(video.id);
          return (
            <figure key={video.id} data-media-id={video.id} className={cx("my-4 max-w-[62ch]", arrived && "media-reveal")}>
              <AttachedVideo video={video} label={`Video ${vn}`} />
              {video.prompt && chatId && seq !== undefined && (
                <div role="group" aria-label={`Video ${vn} actions`} className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                  <RedoVideo chatId={chatId} seq={seq} prompt={video.prompt} sourceImages={video.sourceImages} sourceVideos={video.sourceVideos} />
                </div>
              )}
              {video.prompt && <PromptCaption prompt={video.prompt} />}
            </figure>
          );
        }
        if (seg.kind === "brainstorm") {
          return chatId && seq !== undefined && <BrainstormCard key={seg.storm.id} chatId={chatId} seq={seq} storm={seg.storm} result={seg.result} pictureAfter={seg.pictureAfter} />;
        }
        if (seg.kind === "asking") return <BrainstormPending key={i} />;
        if (seg.kind === "pending") {
          return <IllustratingBox key={i} label={confirm ? "Preparing illustration" : undefined} />;
        }
        if (seg.kind === "pending_video") {
          return <IllustratingBox key={i} kind="video" label={confirm ? "Preparing video" : "Generating video"} ratio="16 / 9" />;
        }
        n += 1;
        const { editOf, editSources } = seg.illustration;
        // Only auto-open side-by-side when the Before image is also a generated illustration in this reply
        // (e.g. from Chain an After shot or Make an After); single images made from a reference photo stay single.
        const defaultCompare = Boolean(
          chatId && editOf && (!editSources || editSources.length <= 1) && illustrations.some((other) => other.id === editOf),
        );
        return (
          <IllustrationItem
            key={seg.illustration.id}
            chatId={chatId}
            seq={seq}
            n={n}
            illustration={seg.illustration}
            defaultCompare={defaultCompare}
            arrived={!initialMediaIds.has(seg.illustration.id)}
          />
        );
      })}
      {chatId && standalone.length > 1 && <GenerateAll chatId={chatId} offers={standalone} />}
    </>
  );
}

function IllustrationItem({
  chatId,
  seq,
  n,
  illustration,
  defaultCompare,
  arrived,
}: {
  chatId?: string | null;
  seq?: number;
  n: number;
  illustration: Illustration;
  defaultCompare: boolean;
  arrived: boolean;
}) {
  const { id, url, prompt, size, editOf, editSources } = illustration;
  const media = useChatMedia();
  const canCompare = Boolean(chatId && editOf && (!editSources || editSources.length <= 1));
  const [comparing, setComparing] = useState(defaultCompare);
  const label = `Illustration ${n}`;
  const meta = imageMetaText(illustration);
  const ratio = size && !isAutoSize(size) ? aspectOf(size) : undefined;

  return (
    <figure data-media-id={id} className={cx("my-4 max-w-[62ch]", arrived && "media-reveal")}>
      {canCompare && comparing ? (
        <BeforeAfterView
          beforeUrl={imageUrl(chatId!, editOf!)}
          afterUrl={url}
          afterId={id}
          label={label}
          filename={`before-after-${id.slice(0, 8)}.png`}
        />
      ) : (
        <AttachedImage url={url} label={label} mediaId={id} ratio={ratio} />
      )}
      {chatId && seq !== undefined && (
        <div role="group" aria-label={`${label} actions`} className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
          {prompt && <RedoPicture chatId={chatId} seq={seq} prompt={prompt} editOf={editOf ?? undefined} editSources={editSources} />}
          {canCompare && !defaultCompare && (
            <Button
              variant="none"
              aria-pressed={comparing}
              className={cx(mediaActionChip, comparing && mediaActionChipActive)}
              onClick={() => setComparing((v) => !v)}
            >
              <GalleryIcon width={13} height={13} />
              {comparing ? "Hide comparison" : "Compare before/after"}
            </Button>
          )}
          <MakeAfterPicture chatId={chatId} seq={seq} imageId={id} />
          <AnimatePicture chatId={chatId} seq={seq} imageId={id} />
          {media?.saveAsCharacter && (
            <Button
              variant="none"
              className={mediaActionChip}
              onClick={() => media.saveAsCharacter?.({ chatId, imageId: id, url, prompt })}
            >
              <UserIcon width={13} height={13} />
              Save as character
            </Button>
          )}
          {media?.saveAsCharacter && prompt && (
            <Button variant="none" className={mediaActionChip} onClick={() => openNewShot(prompt)}>
              <ImageIcon width={13} height={13} />
              Save as shot
            </Button>
          )}
        </div>
      )}
      {meta && <p className="mt-2 text-xs text-muted">{meta}</p>}
      {prompt && <PromptCaption prompt={prompt} />}
    </figure>
  );
}

const LONG_PROMPT_CHARS = 180;

// Clamps long prompts to 2 lines directly under the action bar so huge prompts never bury media controls or flood the thread.
function PromptCaption({ prompt }: { prompt: string }) {
  const promptId = useId();
  const textRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(
    () => prompt.length > LONG_PROMPT_CHARS || prompt.split("\n").length > 2,
  );

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || expanded) return;
    const measure = () => {
      if (el.clientHeight > 0) {
        setClamped(el.scrollHeight > el.clientHeight + 1);
      } else {
        setClamped(prompt.length > LONG_PROMPT_CHARS || prompt.split("\n").length > 2);
      }
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [prompt, expanded]);

  return (
    <figcaption className="mt-1.5">
      <p
        id={promptId}
        ref={textRef}
        className={cx(
          "break-words text-[13px] leading-relaxed italic text-muted",
          expanded ? "whitespace-pre-wrap" : "line-clamp-2",
        )}
      >
        {prompt}
      </p>
      {(clamped || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={promptId}
          onClick={() => setExpanded((v) => !v)}
          className={`mt-1 inline-flex min-h-7 items-center gap-1 rounded px-1 -ml-1 text-xs font-medium text-accent hover:underline ${focusRing}`}
        >
          {expanded ? (
            <>
              Show less
              <ChevronUpIcon width={13} height={13} />
            </>
          ) : (
            <>
              Show full prompt
              <ChevronDownIcon width={13} height={13} />
            </>
          )}
        </button>
      )}
    </figcaption>
  );
}
