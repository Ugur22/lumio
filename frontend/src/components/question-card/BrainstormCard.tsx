import { useState } from "react";
import { imageUrl } from "../../api";
import { useBrainstormSend } from "../../hooks/useBrainstormSend";
import { useDeletedPictures } from "../../hooks/useDeletedPictures";
import { cardStage, cardView, shownSteps, type SentAnswer } from "../../lib/brainstorm";
import { aspectOf, editSourcesOf, withSize, type BrainstormResult } from "../../lib/illustrations";
import { useProposals } from "../../store/proposals";
import type { Brainstorm } from "../../types";
import { FailedImageCard } from "../FailedImageCard";
import { SourcePicture } from "../SourcePicture";
import { Button } from "../ui";
import { AnswerRows } from "./AnswerRows";
import { CardFrame } from "./CardFrame";
import { Description } from "./Description";
import { Failure } from "./Failure";
import { Loading, OptionsSkeleton, PictureFrame, TextSkeleton } from "./Loading";
import { Question } from "./Question";
import { Result } from "./Result";

const FIRST_QUESTION = { title: "Writing the first question", detail: "Based on what you asked for" };
const SLOW = "Taking longer than usual.";

export function BrainstormPending() {
  return (
    <CardFrame stage={0} status={FIRST_QUESTION.title}>
      <div className="flex flex-col gap-3">
        <Loading {...FIRST_QUESTION} slow={SLOW}>
          <OptionsSkeleton />
        </Loading>
      </div>
    </CardFrame>
  );
}

function loadingText(writingDescription: boolean, sent: SentAnswer | null, answers: string[][]) {
  const slow = answers.length ? `${SLOW} Your answers are saved.` : SLOW;
  const retry = sent && sent.step === undefined && !sent.finish;
  if (retry && answers.length) return { title: "Trying again", detail: "Your answers are saved", slow };
  if (writingDescription) return { title: "Writing the description", detail: "Turning your answers into one clear text", slow };
  const last = (sent?.answers ?? answers.at(-1))?.join(", ");
  if (!last) return { ...FIRST_QUESTION, slow };
  return { title: "Writing the next question", detail: `Building on "${last}"`, slow };
}

interface Props {
  chatId: string;
  seq: number;
  storm: Brainstorm;
  result: BrainstormResult | null;
  pictureAfter: boolean;
}

export function BrainstormCard({ chatId, seq, storm, result, pictureAfter }: Props) {
  const { busy, editing, sent, draft, acted, kept, card, area, act, edit, send } = useBrainstormSend(chatId, seq, storm);
  const writing = useProposals((s) => Boolean(s.working[storm.id]));
  const error = useProposals((s) => s.errors[storm.id]);
  const offer = result?.kind === "proposed" ? result.offer : null;
  const picked = useProposals((s) => (offer ? s.sizes[offer.id] : undefined));
  const making = useProposals((s) => Boolean(offer && s.working[offer.id] === "generating"));
  const [status, setStatus] = useState("");
  const [ratio, setRatio] = useState<string>();

  const current = editing ?? storm.steps.findIndex((s) => s.answers.length === 0);
  const view = cardView({ storm, current, writing, finishing: Boolean(sent?.finish), making, result });
  // Older chats kept no link to their picture, so one standing under the card is what these answers led to.
  const madeBefore = pictureAfter && !result && storm.offer_id !== storm.id;
  const stage = cardStage(view, madeBefore);
  const saved = storm.steps.filter((s) => s.answers.length > 0);
  const rows = shownSteps(storm.steps, writing ? sent : null).filter((s) => view !== "question" || s.index !== current);
  const sources = editSourcesOf(storm);
  const sourceDeleted = useDeletedPictures(chatId, sources).length > 0;
  // The server refuses every further answer about a picture that is gone, so none of the controls for one are offered.
  const stuck = sourceDeleted && !madeBefore && ["question", "question-failed", "description-failed", "dismissed"].includes(view);
  const step = view === "question" && !stuck ? storm.steps[current] : undefined;
  const mayDescribe = saved.some((s) => s !== step) && !madeBefore;
  const describe = () => void send({ finish: true });
  const holds = view === "question" || view === "asking" || view === "describing";

  return (
    <CardFrame cardRef={card} stage={stage} status={status}>
      <AnswerRows key={stage >= 2 ? "folded" : "open"} steps={rows} disabled={busy} folded={stage >= 2} arriving={writing ? sent?.step : null} onEdit={sourceDeleted ? undefined : edit} />
      <div ref={area} className="flex flex-col gap-3 empty:hidden" style={{ minHeight: holds ? kept?.height : undefined }}>
        {stuck && (
          <>
            <SourcePicture chatId={chatId} ids={sources} />
            <p role="status" className="text-warn-bar">The picture you wanted to change was deleted, so this can't go on. Ask for a new picture in the chat.</p>
          </>
        )}
        {step && (
          <>
            {sources.length > 0 && <SourcePicture chatId={chatId} ids={sources} />}
            <Question key={`${current}:${step.question}`} step={step} restore={draft?.step === current ? draft.answers : undefined}
              disabled={busy} canFinish={mayDescribe} focus={acted}
              onAnswer={(answers) => void send({ step: current, answers })}
              onFinish={(answers) => (answers.length ? void send({ step: current, answers, finish: true }) : describe())}
              onKeep={editing === null ? undefined : () => edit(null)} />
            {error && <p role="alert" className="text-warn-bar">{error}</p>}
          </>
        )}
        {(view === "asking" || view === "describing") && (
          <Loading key={view} {...loadingText(view === "describing", sent, rows.map((s) => s.answers))} onStatus={setStatus}>
            {view === "asking" ? <OptionsSkeleton /> : <TextSkeleton />}
          </Loading>
        )}
        {!stuck && (view === "question-failed" || view === "description-failed") && (
          <Failure missing={view === "question-failed" ? "question" : "description"} error={error} answers={saved.length} disabled={busy} focus={acted}
            onRetry={() => void send({})} onDescribe={view === "question-failed" && mayDescribe ? describe : undefined} />
        )}
        {view === "proposed" && offer && (
          <Description chatId={chatId} cardId={storm.id} offer={offer} focus={acted} onAct={() => { setRatio(aspectOf(withSize(offer, picked).size)); act(); }} />
        )}
        {view === "making" && offer && (
          <Loading title={offer.edit_of ? "Changing your picture" : "Making your picture"} detail="Your description is saved" onStatus={setStatus}>
            <PictureFrame
              ratio={ratio ?? aspectOf(withSize(offer, picked).size)}
              sourceUrl={editSourcesOf(offer)[0] ? imageUrl(chatId, editSourcesOf(offer)[0]!) : undefined}
            />
          </Loading>
        )}
        {view === "done" && result?.kind === "image" && (
          <Result chatId={chatId} seq={seq} illustration={result.illustration} ratio={ratio} focus={acted} />
        )}
        {view === "image-failed" && result?.kind === "failed" && <FailedImageCard chatId={chatId} failure={result.failure} bare alwaysConfirmRetry />}
        {view === "dismissed" && !stuck && (
          <>
            {error && <p role="alert" className="text-warn-bar">{error}</p>}
            {mayDescribe && <Button variant="secondary" className="min-h-[44px] self-start" disabled={busy} onClick={describe}>Describe it now</Button>}
          </>
        )}
      </div>
    </CardFrame>
  );
}
