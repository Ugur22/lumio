import { useEffect, useRef, type ReactNode } from "react";

// `focus` is set after the user did something, so opening a chat never moves the focus.
export function Heading({ focus, children, detail }: { focus: boolean; children: ReactNode; detail?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = useRef(focus);
  useEffect(() => {
    const el = heading.current;
    const active = document.activeElement;
    // Someone who has moved on to the composer while waiting keeps their place.
    if (wanted.current && el && (active === document.body || el.closest("section")?.contains(active))) el.focus({ preventScroll: true });
  }, []);
  return (
    <div>
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold leading-tight outline-none">{children}</h3>
      {detail && <p className="mt-0.5 text-[13px] text-muted">{detail}</p>}
    </div>
  );
}
