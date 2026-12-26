import { splitReply, type Illustration, type VideoItem } from "../lib/illustrations";
import type { Brainstorm, FailedImage, FailedVideo, ProposedImage, ProposedVideo } from "../types";
import { BrainstormCard, BrainstormPending } from "./question-card/BrainstormCard";
import { FailedImageCard } from "./FailedImageCard";
import { FailedVideoCard } from "./FailedVideoCard";
import { AttachedImage } from "./AttachedImage";
import { AttachedVideo } from "./AttachedVideo";
import { IllustratingBox } from "./IllustratingBox";
import { Markup } from "./Markup";
import { AnimatePicture, RedoPicture, RedoVideo } from "./PictureScene";
import { GenerateAll, ProposedImageCard } from "./ProposedImageCard";
import { ProposedVideoCard } from "./ProposedVideoCard";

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
          return chatId && <ProposedImageCard key={seg.offer.id} chatId={chatId} offer={seg.offer} />;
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
          return (
            <figure key={video.id} className="my-4 max-w-[62ch]">
              <AttachedVideo video={video} label={`Video ${vn}`} />
              {video.prompt && <figcaption className="mt-1.5 break-words text-[13px] italic text-muted">{video.prompt}</figcaption>}
              {video.prompt && chatId && seq !== undefined && <RedoVideo chatId={chatId} seq={seq} prompt={video.prompt} />}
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
          return <IllustratingBox key={i} label={confirm ? "Preparing video" : "Generating video"} ratio="16 / 9" />;
        }
        n += 1;
        const { id, url, prompt, editOf, editSources } = seg.illustration;
        return (
          <figure key={i} className="my-4 max-w-[62ch]">
            <AttachedImage url={url} label={`Illustration ${n}`} />
            {prompt && <figcaption className="mt-1.5 break-words text-[13px] italic text-muted">{prompt}</figcaption>}
            {chatId && seq !== undefined && (
              <div className="flex flex-wrap items-center gap-x-3">
                {prompt && <RedoPicture chatId={chatId} seq={seq} prompt={prompt} editOf={editOf ?? undefined} editSources={editSources} />}
                <AnimatePicture chatId={chatId} seq={seq} imageId={id} />
              </div>
            )}
          </figure>
        );
      })}
      {chatId && standalone.length > 1 && <GenerateAll chatId={chatId} offers={standalone} />}
    </>
  );
}
