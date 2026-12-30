import { SendIcon } from "./icons";
import { PressButton } from "./ui";
import { cx } from "./ui/styles";

const base =
  "relative grid flex-none place-items-center rounded-full transition-[background-color,color,box-shadow] duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";

// One round button in one place: it sends, and while a reply is being written it stops that reply.
export function SendButton({
  disabled,
  ready,
  phone,
  disabledReason,
  onStop,
}: {
  disabled: boolean;
  ready: boolean;
  phone: boolean;
  disabledReason?: string;
  onStop: () => void;
}) {
  const size = phone ? "size-10" : "size-8";
  if (disabled) {
    // Stopping is an ordinary choice, not an error, so it is not red. The turning ring says the reply is still coming.
    return (
      <PressButton key="stop" type="button" aria-label="Stop" onClick={onStop} className={cx(base, size, "bg-bubble text-text hover:bg-border")}>
        <svg viewBox="0 0 36 36" fill="none" strokeWidth="2" aria-hidden="true" className="absolute inset-0 size-full animate-spin [animation-duration:1.6s] motion-reduce:animate-none">
          <circle cx="18" cy="18" r="17" className="stroke-border" />
          <circle cx="18" cy="18" r="17" pathLength="100" strokeDasharray="28 72" strokeLinecap="round" className="stroke-accent" />
        </svg>
        <span aria-hidden="true" className="size-3 rounded-[3px] bg-current" />
      </PressButton>
    );
  }
  return (
    <PressButton
      key="send"
      type="submit"
      aria-label="Send"
      disabled={!ready}
      title={ready ? undefined : disabledReason}
      // Flat desaturated stone circle with a lighter, AA-legible arrow so inactive state never relies on colour alone.
      className={cx(
        base,
        size,
        ready
          ? "bg-accent text-on-accent shadow-soft hover:shadow-lift forced-colors:border forced-colors:border-[ButtonText]"
          : "cursor-not-allowed bg-[var(--disabled)] text-[var(--on-disabled)] shadow-none forced-colors:border forced-colors:border-[GrayText] forced-colors:text-[GrayText]",
      )}
    >
      <SendIcon size={phone ? 18 : 16} strokeWidth={ready ? 2.2 : 1.75} />
    </PressButton>
  );
}
