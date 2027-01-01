import { CloseIcon } from "./icons";
import { TextInput, focusRing } from "./ui";

interface Props {
  value: string;
  onChange: (value: string) => void;
}

export function GallerySearchField({ value, onChange }: Props) {
  return (
    <div className="relative min-w-[12rem] flex-1">
      <TextInput
        type="search"
        aria-label="Search gallery by prompt or chat"
        placeholder="Search prompts or chats…"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full py-1.5 pr-8 text-[13px] max-[720px]:min-h-11 max-[720px]:text-[16px]"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          className={`absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-bubble hover:text-text ${focusRing}`}
        >
          <CloseIcon width={14} height={14} />
        </button>
      )}
    </div>
  );
}
