import { useSpring, useTransition } from "@react-spring/web";
import { useReducedMotion } from "./useReducedMotion";

export function useDrawerMotion(menuOpen: boolean, phone: boolean) {
  const calm = useReducedMotion();
  const scrim = useTransition(menuOpen, {
    from: { opacity: 0 },
    enter: { opacity: 1 },
    leave: { opacity: 0 },
    config: { tension: 260, friction: 30 },
  });

  // On phones the chat steps back as the drawer opens, like the lumio-mobile app. The transform is dropped at rest because it would
  // make `main` the containing block of fixed descendants.
  const stepBack = useSpring({ p: phone && menuOpen ? 1 : 0, immediate: calm, config: { tension: 300, friction: 32 } });
  const mainStyle = phone
    ? {
        transform: stepBack.p.to((v) => (v === 0 ? "none" : `scale(${1 - 0.06 * v})`)),
        borderRadius: stepBack.p.to((v) => `${28 * v}px`),
      }
    : undefined;

  return { scrim, mainStyle };
}
