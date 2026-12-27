import { useSpring } from "@react-spring/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

// FLIP animation when the blank-chat composer docks from the center to the bottom.
export function useDockSpring(centered: boolean) {
  const dock = useRef<HTMLDivElement>(null);
  const tiles = useRef<HTMLDivElement>(null);
  const tilesTop = useRef(0);
  const last = useRef<{ top: number; centered: boolean } | null>(null);
  const [fading, setFading] = useState(false);
  const [dockStyle, dockApi] = useSpring(() => ({ y: 0 }));

  useLayoutEffect(() => {
    const top = dock.current?.getBoundingClientRect().top;
    if (top === undefined) return;
    if (centered && tiles.current) tilesTop.current = tiles.current.offsetTop;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (last.current?.centered && !centered && !calm) {
      dockApi.set({ y: last.current.top - top });
      dockApi.start({ y: 0, config: { tension: 170, friction: 22 } });
    }
    last.current = { top, centered };
  });

  const wasCentered = useRef(centered);
  useLayoutEffect(() => {
    if (wasCentered.current && !centered && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setFading(true);
    wasCentered.current = centered;
  }, [centered]);

  // The tiles linger, out of flow, just long enough to fade.
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => setFading(false), 220);
    return () => clearTimeout(t);
  }, [fading]);

  return { dock, tiles, tilesTop, fading, dockStyle };
}
