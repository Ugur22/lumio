import { Dialog, DialogBackdrop, DialogPanel } from "@headlessui/react";
import { animated, useTransition } from "@react-spring/web";
import type { ReactNode } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useReducedMotion } from "../hooks/useReducedMotion";

interface Props {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function GalleryFrame({ open, onClose, children }: Props) {
  const phone = useMediaQuery("(max-width: 720px)");
  const calm = useReducedMotion();
  const transition = useTransition(open, {
    from: { o: 0, offset: phone ? 100 : 12, scale: phone ? 1 : 0.98 },
    enter: { o: 1, offset: 0, scale: 1 },
    leave: { o: 0, offset: phone ? 100 : 10, scale: phone ? 1 : 0.98 },
    immediate: calm,
    config: (_item, _index, phase) =>
      phase === "leave" ? { tension: 380, friction: 34 } : { tension: 320, friction: 30 },
  });

  return transition(
    (style, show) =>
      show && (
        <Dialog static open onClose={onClose} className="relative z-40">
          <DialogBackdrop
            as={animated.div}
            style={{ opacity: style.o }}
            className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
          />
          <div
            className={
              phone ? "fixed inset-x-0 bottom-0 flex justify-center" : "fixed inset-0 flex items-center justify-center p-4"
            }
          >
            <DialogPanel
              as={animated.div}
              style={{
                opacity: phone ? 1 : style.o,
                transform: phone
                  ? style.offset.to((v) => `translateY(${v}%)`)
                  : style.scale.to((s) => `scale(${s})`),
              }}
              className={
                phone
                  ? "flex h-[92dvh] w-full flex-col rounded-t-3xl border border-b-0 border-border bg-surface text-text shadow-lift"
                  : "flex h-[min(88dvh,54rem)] w-[min(96vw,70rem)] flex-col rounded-2xl border border-border bg-surface text-text shadow-lift"
              }
            >
              {phone && (
                <div aria-hidden="true" className="mx-auto mt-2.5 h-[5px] w-9 shrink-0 rounded-full bg-border" />
              )}
              {children}
            </DialogPanel>
          </div>
        </Dialog>
      ),
  );
}
