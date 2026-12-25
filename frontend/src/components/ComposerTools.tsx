import { Tip, toolBase, toolOff, toolOn } from "./ComposerParts";
import { GlobeIcon, PaperclipIcon, SparklesIcon } from "./icons";
import { PressButton } from "./ui";

interface Props {
  web: boolean;
  onWeb: () => void;
  illustrate: boolean;
  onIllustrate: () => void;
  canIllustrate: boolean;
  vision: boolean;
  // Why images can't be attached.
  unsupported: string;
  locked: boolean;
  onAttach: () => void;
}

// The row of tools under the message box on wide screens; phones use AddSheet.
export function ComposerTools({ web, onWeb, illustrate, onIllustrate, canIllustrate, vision, unsupported, locked, onAttach }: Props) {
  return (
    <>
      <div className="group/tip flex-none">
        <PressButton
          type="button"
          aria-pressed={web}
          disabled={locked}
          aria-label="Search the web"
          aria-describedby="web-tip"
          onClick={onWeb}
          hover={1.04}
          press={0.94}
          className={`${toolBase} disabled:cursor-not-allowed disabled:opacity-50 ${web ? `${toolOn} gap-1.5 px-2.5` : `${toolOff} w-8`}`}
        >
          <GlobeIcon />
          {web && <span className="text-[13px] font-medium">Web on</span>}
        </PressButton>
        <Tip id="web-tip" title={web ? "Web search is on" : "Search the web"}>
          {web
            ? "Each message is looked up online first. Click to turn it off."
            : "Looks your message up online and reads the top results before answering. Links you paste are always read."}
        </Tip>
      </div>
      {canIllustrate && (
        <div className="group/tip flex-none">
          <PressButton
            type="button"
            aria-pressed={illustrate}
            disabled={locked}
            aria-label="Illustrate the reply"
            aria-describedby="illustrate-tip"
            onClick={onIllustrate}
            hover={1.04}
            press={0.94}
            className={`${toolBase} disabled:cursor-not-allowed disabled:opacity-50 ${illustrate ? `${toolOn} gap-1.5 px-2.5` : `${toolOff} w-8`}`}
          >
            <SparklesIcon />
            {illustrate && <span className="text-[13px] font-medium">Illustrate on</span>}
          </PressButton>
          <Tip id="illustrate-tip" title={illustrate ? "Illustrations are on" : "Illustrate the reply"}>
            {illustrate
              ? "Pictures are added between the paragraphs of each reply. Click to turn it off."
              : "Adds pictures between the paragraphs of the reply. Needs an image model, and each picture is a separate image request to your provider."}
          </Tip>
        </div>
      )}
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
          className={`${toolBase} ${toolOff} w-8 disabled:cursor-not-allowed disabled:opacity-50 ${vision ? "" : "cursor-not-allowed opacity-50"}`}
        >
          <PaperclipIcon />
        </PressButton>
        <Tip id="image-tip" title={vision ? "Attach images" : "Images not available"}>
          {vision
            ? "Choose up to 4 images, or paste or drop them here. The model can look at them and answer questions about them."
            : unsupported}
        </Tip>
      </div>
    </>
  );
}
