import { savedLine } from "../../lib/brainstorm";
import { AlertIcon } from "../icons";
import { Button } from "../ui";
import { Heading } from "./Heading";

interface Props {
  missing: "question" | "description";
  error?: string;
  answers: number;
  disabled: boolean;
  focus: boolean;
  onRetry: () => void;
  onDescribe?: () => void;
}

export function Failure({ missing, error, answers, disabled, focus, onRetry, onDescribe }: Props) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-xl bg-warn-bg p-3.5">
      <AlertIcon className="mt-0.5 shrink-0 text-warn-bar" />
      <div className="min-w-0 space-y-2.5">
        <Heading focus={focus}>{missing === "question" ? "The next question did not arrive" : "The description did not arrive"}</Heading>
        {error && <p>{error}</p>}
        {answers > 0 && <p>{savedLine(answers)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" className="min-h-[44px]" disabled={disabled} onClick={onRetry}>Try again</Button>
          {onDescribe && <Button variant="secondary" className="min-h-[44px]" disabled={disabled} onClick={onDescribe}>Describe it now</Button>}
        </div>
      </div>
    </div>
  );
}
