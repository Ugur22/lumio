import { MAX_IMAGES } from "../lib/images";
import { clipLimitsLabel, DEFAULT_CLIP_LIMITS, type ReferenceClipLimits } from "../lib/videoUploads";
import { Tip, toolBase, toolGhost, toolOff, toolOn } from "./ComposerParts";
import { GlobeIcon, PaperclipIcon, BrushIcon, VideoIcon } from "./icons";
import { PressButton } from "./ui";

interface Props {
  web: boolean;
  onWeb: () => void;
  illustrate: boolean;
  onIllustrate: () => void;
  canIllustrate: boolean;
  video?: boolean;
  onVideo?: () => void;
  canVideo?: boolean;
  canAttachVideo?: boolean;
  videoLimits?: ReferenceClipLimits;
  vision: boolean;
  imageOnly?: boolean;
  videoOnly?: boolean;
  unsupported: string;
  locked: boolean;
  onAttach: () => void;
  onAttachVideo?: () => void;
}

export function ComposerTools({
  web,
  onWeb,
  illustrate,
  onIllustrate,
  canIllustrate,
  video = false,
  onVideo,
  canVideo = false,
  canAttachVideo = false,
  videoLimits = DEFAULT_CLIP_LIMITS,
  vision,
  imageOnly = false,
  videoOnly = false,
  unsupported,
  locked,
  onAttach,
  onAttachVideo,
}: Props) {
  const mediaOnly = imageOnly || videoOnly;
  return (
    <>
      {(!videoOnly || canAttachVideo) && (
        <div className="group/tip flex-none">
          {/* aria-disabled, not disabled: it must stay focusable so keyboard users can read why it is off. */}
          <PressButton
            type="button"
            aria-label="Attach images"
            aria-disabled={!vision}
            disabled={locked}
            aria-describedby="image-tip"
            onClick={onAttach}
            hover={vision ? 1.04 : 1}
            press={vision ? 0.94 : 1}
            className={`${toolBase} ${toolGhost} w-8 disabled:cursor-not-allowed disabled:opacity-50 ${vision ? "" : "cursor-not-allowed opacity-50"}`}
          >
            <PaperclipIcon size={16} />
          </PressButton>
          <Tip id="image-tip" title={vision ? "Attach images" : "Images not available"}>
            {vision
              ? videoOnly
                ? `Choose up to ${MAX_IMAGES} reference images (or a first frame to animate), or paste or drop them here for your video.`
                : imageOnly
                  ? `Choose up to ${MAX_IMAGES} reference images, or paste or drop them here. Seedream uses them as visual references (+$0.008 each).`
                  : `Choose up to ${MAX_IMAGES} images, or paste or drop them here. The model can look at them and answer questions about them.`
              : unsupported}
          </Tip>
        </div>
      )}
      {canAttachVideo && onAttachVideo && (
        <div className="group/tip flex-none">
          <PressButton
            type="button"
            aria-label="Attach reference videos"
            disabled={locked}
            aria-describedby="video-attach-tip"
            onClick={onAttachVideo}
            hover={1.04}
            press={0.94}
            className={`${toolBase} ${toolGhost} w-8 disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <VideoIcon size={16} />
          </PressButton>
          <Tip id="video-attach-tip" title="Attach reference videos">
            Choose up to 5 MP4 or MOV clips ({clipLimitsLabel(videoLimits)}; max 100 MB per file), or paste or drop them here as references.
          </Tip>
        </div>
      )}
      {!mediaOnly && (
        <div className="group/tip flex-none">
          <PressButton
            type="button"
            aria-pressed={web}
            disabled={locked}
            aria-label="Search the web"
            aria-describedby="web-tip"
            onClick={onWeb}
            hover={1.03}
            press={0.95}
            className={`${toolBase} gap-1.5 px-2.5 disabled:cursor-not-allowed disabled:opacity-50 ${web ? toolOn : toolOff}`}
          >
            <GlobeIcon size={15} />
            <span className="text-[13px] font-medium">{web ? "Web on" : "Web"}</span>
          </PressButton>
          <Tip id="web-tip" title={web ? "Web search is on" : "Search the web"}>
            {web
              ? "Each message is looked up online first. Click to turn it off."
              : "Looks your message up online and reads the top results before answering. Links you paste are always read."}
          </Tip>
        </div>
      )}
      {!mediaOnly && canIllustrate && (
        <div className="group/tip flex-none">
          <PressButton
            type="button"
            aria-pressed={illustrate}
            disabled={locked}
            aria-label="Illustrate the reply"
            aria-describedby="illustrate-tip"
            onClick={onIllustrate}
            hover={1.03}
            press={0.95}
            className={`${toolBase} gap-1.5 px-2.5 disabled:cursor-not-allowed disabled:opacity-50 ${illustrate ? toolOn : toolOff}`}
          >
            <BrushIcon size={15} />
            <span className="text-[13px] font-medium">{illustrate ? "Illustrate on" : "Illustrate"}</span>
          </PressButton>
          <Tip id="illustrate-tip" title={illustrate ? "Illustrations are on" : "Illustrate the reply"}>
            {illustrate
              ? "Replies can include pictures. It stays on for every chat in this browser until you click to turn it off."
              : "Lets the model add pictures to its replies, and stays on until you turn it off. Each picture is a separate image request to your provider."}
          </Tip>
        </div>
      )}
      {!mediaOnly && canVideo && onVideo && (
        <div className="group/tip flex-none">
          <PressButton
            type="button"
            aria-pressed={video}
            disabled={locked}
            aria-label="Create videos from replies"
            aria-describedby="video-tip"
            onClick={onVideo}
            hover={1.03}
            press={0.95}
            className={`${toolBase} gap-1.5 px-2.5 disabled:cursor-not-allowed disabled:opacity-50 ${video ? toolOn : toolOff}`}
          >
            <VideoIcon size={15} />
            <span className="text-[13px] font-medium">{video ? "Video on" : "Video"}</span>
          </PressButton>
          <Tip id="video-tip" title={video ? "Videos are on" : "Create videos from replies"}>
            {video
              ? "When you ask for a video, the chat model writes the prompt and drops a confirmation card for your video provider."
              : "Lets the chat model write video prompts when you ask for a video, showing a confirmation card first."}
          </Tip>
        </div>
      )}
    </>
  );
}
