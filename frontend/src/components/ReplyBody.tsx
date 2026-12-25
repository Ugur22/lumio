import { splitReply, type Illustration } from "../lib/illustrations";
import type { Brainstorm, FailedImage, ProposedImage } from "../types";
import { BrainstormCard, BrainstormPending } from "./question-card/BrainstormCard";
import { FailedImageCard } from "./FailedImageCard";
import { AttachedImage } from "./AttachedImage";
import { IllustratingBox } from "./IllustratingBox";
import { Markup } from "./Markup";
import { RedoPicture } from "./PictureScene";
import { GenerateAll, ProposedImageCard } from "./ProposedImageCard";

interface Props {
  content: string;
  chatId?: string | null;
  seq?: number;
  failedImages?: FailedImage[];
  proposedImages?: ProposedImage[];
  brainstorm?: Brainstorm | null;
  illustrations?: Illustration[];
  streaming?: boolean;
  // Whether the turn in flight was sent with Illustrate on; only matters while streaming.
  illustrate?: boolean;
  confirm?: boolean;
}

export function ReplyBody({ chatId, seq, failedImages, proposedImages = [], brainstorm = null, content, illustrations = [], streaming = false, illustrate = true, confirm = false }: Props) {
  const segments = splitReply(content, illustrations, streaming, illustrate, failedImages, proposedImages, brainstorm);
  // Plain replies keep the exact single-Markup tree they always had.
  if (segments.length === 1 && segments[0]?.kind === "text") return <Markup text={segments[0].text} streaming={streaming} />;

  let n = 0;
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
        if (seg.kind === "brainstorm") {
          return chatId && seq !== undefined && <BrainstormCard key={seg.storm.id} chatId={chatId} seq={seq} storm={seg.storm} result={seg.result} pictureAfter={seg.pictureAfter} />;
        }
        if (seg.kind === "asking") return <BrainstormPending key={i} />;
        if (seg.kind === "pending") {
          return <IllustratingBox key={i} label={confirm ? "Preparing illustration" : undefined} />;
        }
        n += 1;
        const { url, prompt, editOf } = seg.illustration;
        return (
          <figure key={i} className="my-4 max-w-[62ch]">
            <AttachedImage url={url} label={`Illustration ${n}`} />
            {prompt && <figcaption className="mt-1.5 break-words text-[13px] italic text-muted">{prompt}</figcaption>}
            {prompt && chatId && seq !== undefined && <RedoPicture chatId={chatId} seq={seq} prompt={prompt} editOf={editOf ?? undefined} />}
          </figure>
        );
      })}
      {chatId && standalone.length > 1 && <GenerateAll chatId={chatId} offers={standalone} />}
    </>
  );
}
