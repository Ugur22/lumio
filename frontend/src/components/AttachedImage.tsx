import { useRef, useState } from "react";
import { useChatMedia } from "./ChatMediaContext";
import { ImageLightbox, type Origin } from "./ImageLightbox";
import { SpoilerVeil } from "./SpoilerVeil";
import { Button } from "./ui";

interface Props {
  url: string;
  label: string;
  // Stored image id; when inside a chat, clicking opens the chat-wide media viewer at this item.
  mediaId?: string;
  // Fills its container; `ratio` holds the space until the file has loaded.
  wide?: boolean;
  ratio?: string;
  onExpired?: () => void;
}

// Images are pruned after a while; the server then answers 410 and the chat keeps a placeholder.
export function AttachedImage({ url, label, mediaId, wide = false, ratio, onExpired }: Props) {
  const [expired, setExpired] = useState(false);
  const [open, setOpen] = useState(false);
  const thumb = useRef<HTMLButtonElement>(null);
  const chatMedia = useChatMedia();

  const getOrigin = (): Origin | null => {
    const el = thumb.current;
    if (!el) return null;
    const bounds = el.closest("[data-image-bounds]")?.getBoundingClientRect() ?? null;
    return { thumb: el.getBoundingClientRect(), bounds };
  };

  function handleOpen() {
    if (chatMedia && mediaId) {
      chatMedia.openMedia(mediaId, getOrigin);
      return;
    }
    setOpen(true);
  }

  if (expired) {
    return (
      <span className="grid h-28 w-28 place-items-center rounded-xl border border-dashed border-border px-2 text-center text-[12px] text-muted">
        Image no longer stored
      </span>
    );
  }
  return (
    <>
      <SpoilerVeil mediaId={mediaId} kind="image" className={wide ? "block w-full" : undefined}>
        <Button variant="none"
          ref={thumb}
          type="button"
          data-media-id={mediaId}
          aria-label={`View ${label.toLowerCase()} full size`}
          title="View full size"
          onClick={handleOpen}
          // Hidden while the lightbox shows it, so the image looks lifted off the page rather than copied.
          className={`block cursor-zoom-in rounded-xl ${wide ? "w-full " : ""}focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            open ? "invisible" : ""
          }`}
        >
          <img
            src={url}
            alt={label}
            onError={() => {
              setExpired(true);
              onExpired?.();
            }}
            style={ratio ? { aspectRatio: `auto ${ratio}` } : undefined}
            className={wide ? "w-full rounded-lg border border-border" : "max-h-48 max-w-full rounded-xl border border-border object-cover shadow-soft sm:max-h-56"}
          />
        </Button>
      </SpoilerVeil>
      {open && (
        <ImageLightbox
          src={url}
          alt={label}
          getOrigin={getOrigin}
          onClose={() => {
            setOpen(false);
            // preventScroll: refocusing a partly hidden thumbnail must not scroll the chat.
            thumb.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
