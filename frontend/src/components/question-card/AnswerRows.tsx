import { animated, useSpring } from "@react-spring/web";
import { useState, type ReactNode } from "react";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import type { BrainstormStep } from "../../types";
import { CheckIcon } from "../icons";
import { Button } from "../ui";

interface RowProps {
  topic: string;
  answer: string;
  arriving?: boolean;
  truncate?: boolean;
  children: ReactNode;
}

function Row({ topic, answer, arriving = false, truncate = false, children }: RowProps) {
  const still = useReducedMotion();
  // Comes up from where the options were, so the pick is seen to become this row.
  const style = useSpring({ from: arriving ? { opacity: 0, y: 48 } : { opacity: 1, y: 0 }, to: { opacity: 1, y: 0 }, immediate: still });
  return (
    <animated.li style={style} className="flex items-center gap-2.5 border-b border-border">
      <CheckIcon size={14} className="shrink-0 text-accent" />
      <span title={topic} className={`shrink-0 truncate text-muted ${truncate ? "" : "w-20"}`}>{topic}</span>
      <span className={`min-w-0 flex-1 ${truncate ? "truncate" : "py-1"}`}>{answer}</span>
      {children}
    </animated.li>
  );
}

const change = "min-h-[44px] min-w-[44px] shrink-0 rounded text-right font-medium text-accent disabled:opacity-50";

interface Props {
  steps: (BrainstormStep & { index: number })[];
  disabled: boolean;
  // One summary row until asked for the rest.
  folded: boolean;
  arriving?: number | null;
  // Left out when the answers can no longer be changed.
  onEdit?: (index: number) => void;
}

export function AnswerRows({ steps, disabled, folded, arriving, onEdit }: Props) {
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  return (
    <ul aria-label="Your answers">
      {folded && !open ? (
        <Row topic="Your answers" answer={steps.map((s) => s.answers.join(", ")).join(", ")} truncate>
          {onEdit && (
            <Button variant="bare" className={change} disabled={disabled} aria-expanded={false} aria-label="Change your answers" onClick={() => setOpen(true)}>
              Change
            </Button>
          )}
        </Row>
      ) : (
        steps.map((s, i) => (
          <Row key={s.index} topic={s.topic} answer={s.answers.join(", ")} arriving={arriving === s.index}>
            {/* The button that unfolded the rows is gone, so the focus moves to the first of them. */}
            {onEdit && (
              <Button variant="bare" autoFocus={folded && i === 0} className={change} disabled={disabled} aria-label={`Change ${s.topic}: ${s.answers.join(", ")}`} onClick={() => onEdit(s.index)}>
                Change
              </Button>
            )}
          </Row>
        ))
      )}
    </ul>
  );
}
