import { animated, useTransition } from "@react-spring/web";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { useNotifications } from "../store/notifications";
import { CloseIcon } from "./icons";
import { Button, focusRing } from "./ui";

// Subtle floating notifications when a background chat finishes generating.
export function ReadyToast({ onOpen }: { onOpen: (chatId: string) => void }) {
  const items = useNotifications((s) => s.items);
  const dismiss = useNotifications((s) => s.dismiss);
  const calm = useReducedMotion();

  const transitions = useTransition(items, {
    keys: (item) => item.id,
    from: { opacity: 0, y: -8 },
    enter: { opacity: 1, y: 0 },
    leave: { opacity: 0, y: -6 },
    immediate: calm,
    config: { tension: 320, friction: 28 },
  });

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-16 z-30 flex max-w-[290px] flex-col gap-2 max-[720px]:inset-x-3 max-[720px]:right-auto max-[720px]:top-14 max-[720px]:max-w-none"
    >
      {transitions((style, item) => (
        <animated.div
          style={style}
          role="status"
          className="pointer-events-auto flex items-center gap-2 rounded-xl border border-border bg-surface/95 py-2 pl-3 pr-1.5 text-[13px] shadow-soft backdrop-blur"
        >
          <span aria-hidden="true" className="size-2 flex-none rounded-full bg-accent" />
          <button
            type="button"
            onClick={() => {
              dismiss(item.id);
              onOpen(item.chatId);
            }}
            className={`min-w-0 flex-1 truncate rounded text-left hover:text-accent ${focusRing}`}
          >
            <span className="font-medium text-text">{item.title}</span>{" "}
            <span className="text-muted">· {item.label}</span>
          </button>
          <Button
            variant="bare"
            type="button"
            aria-label="Dismiss notification"
            onClick={() => dismiss(item.id)}
            className="grid size-6 flex-none place-items-center rounded-full text-muted hover:text-text"
          >
            <CloseIcon width={14} height={14} />
          </Button>
        </animated.div>
      ))}
    </div>
  );
}
