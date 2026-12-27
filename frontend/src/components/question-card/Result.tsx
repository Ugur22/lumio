import { useState } from "react";
import { imageMetaText, type Illustration } from "../../lib/illustrations";
import { AttachedImage } from "../AttachedImage";
import { CheckIcon } from "../icons";
import { RedoPicture } from "../PictureScene";
import { buttonVariants } from "../ui/styles";
import { Heading } from "./Heading";

interface Props {
  chatId: string;
  seq: number;
  illustration: Illustration;
  // Known only when the picture was made while this card was on screen.
  ratio?: string;
  focus: boolean;
}

export function Result({ chatId, seq, illustration, ratio, focus }: Props) {
  const [expired, setExpired] = useState(false);
  const { url, prompt, editOf } = illustration;
  const meta = imageMetaText(illustration);
  return (
    <>
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-accent text-on-accent">
          <CheckIcon size={11} strokeWidth={3} />
        </span>
        <div className="min-w-0 flex-1">
          <Heading focus={focus}>{editOf ? "Your changed picture is ready" : "Your picture is ready"}</Heading>
          {prompt && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{prompt}</p>}
        </div>
      </div>
      <AttachedImage url={url} label="Your picture" wide ratio={ratio} onExpired={() => setExpired(true)} />
      {meta && <p className="text-xs text-muted">{meta}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {prompt && <RedoPicture chatId={chatId} seq={seq} prompt={prompt} editOf={editOf ?? undefined} label="Change something" variant="secondary" className="min-h-[44px]" />}
        {!expired && (
          <a href={url} download="" className={`${buttonVariants.secondary} inline-flex min-h-[44px] items-center`}>Download</a>
        )}
      </div>
    </>
  );
}
