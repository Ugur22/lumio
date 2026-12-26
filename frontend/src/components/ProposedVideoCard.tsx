import { useState } from "react";
import { Field, Label } from "@headlessui/react";
import { useVideoActions } from "../hooks/useVideoActions";
import { priceLabel } from "../lib/illustrations";
import {
  RESOLUTIONS_FOR,
  VIDEO_RATIOS,
  durationBoundsFor,
  videoAspectOf,
  videoDurationsFor,
  videoModelName,
  videoModelsFor,
  videoPrice,
  videoProviderOf,
} from "../lib/videos";
import { useProposals } from "../store/proposals";
import type { ProposedVideo, VideoModel, VideoRatio, VideoResolution } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { VideoIcon } from "./icons";
import { SourcePicture } from "./SourcePicture";
import { Button, CheckboxField, Select, fieldClass, focusRing } from "./ui";

export function ProposedVideoCard({ chatId, offer }: { chatId: string; offer: ProposedVideo }) {
  const { busy, generate, skip } = useVideoActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  const prompt = useProposals((s) => s.edits[offer.id]) ?? offer.prompt;

  const [model, setModel] = useState<VideoModel>(offer.model);
  const [resolution, setResolution] = useState<VideoResolution>(offer.resolution);
  const [ratio, setRatio] = useState<VideoRatio>(offer.ratio);
  const [duration, setDuration] = useState<number>(offer.duration);
  const [audio, setAudio] = useState<boolean>(offer.audio);

  const provider = videoProviderOf(offer.model);
  const models = videoModelsFor(provider);
  const resolutions = RESOLUTIONS_FOR[model];
  const effectiveResolution: VideoResolution = resolutions.includes(resolution) ? resolution : "720p";
  const durations = videoDurationsFor(model, duration);
  const estPrice = videoPrice(model, effectiveResolution, duration);

  function selectModel(next: VideoModel) {
    setModel(next);
    if (!RESOLUTIONS_FOR[next].includes(resolution)) setResolution("720p");
    const { min, max } = durationBoundsFor(next);
    if (duration < min || duration > max) setDuration(Math.min(max, Math.max(min, duration)));
  }

  if (working === "generating") {
    return <IllustratingBox label="Generating video" ratio={videoAspectOf(ratio)} />;
  }

  const pill = `cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;

  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <VideoIcon width={18} height={18} aria-hidden="true" />{" "}
        {offer.source_image ? "Image animation ready to generate" : "Video ready to generate"}
      </figcaption>
      {offer.note && <p className="text-muted">{offer.note}</p>}
      {offer.source_image && <SourcePicture chatId={chatId} id={offer.source_image} />}

      <div className="space-y-1">
        <textarea
          aria-label="Video description"
          rows={3}
          disabled={busy}
          value={prompt}
          maxLength={offer.max_chars}
          onChange={(e) => useProposals.setState((s) => ({ edits: { ...s.edits, [offer.id]: e.target.value } }))}
          className={`${fieldClass} w-full resize-y text-[14px] leading-relaxed`}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div role="group" aria-label="Video model" className="space-y-1 sm:col-span-2">
          <p className="text-[13px] font-medium">Model</p>
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-bg p-0.5">
            {models.map((m) => (
              <button
                key={m.value}
                type="button"
                disabled={busy}
                aria-pressed={model === m.value}
                onClick={() => selectModel(m.value)}
                className={pill}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div role="group" aria-label="Resolution" className="space-y-1">
          <p className="text-[13px] font-medium">Resolution</p>
          <div className="inline-flex rounded-lg border border-border bg-bg p-0.5">
            {resolutions.map((r) => (
              <button
                key={r}
                type="button"
                disabled={busy}
                aria-pressed={effectiveResolution === r}
                onClick={() => setResolution(r)}
                className={pill}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {!offer.source_image && (
          <Field className="flex flex-col gap-1">
            <Label className="text-[13px] font-medium">Aspect ratio</Label>
            <Select
              disabled={busy}
              value={ratio}
              onChange={(value) => setRatio(value as VideoRatio)}
              options={VIDEO_RATIOS}
            />
          </Field>
        )}

        <div role="group" aria-label="Duration" className="space-y-1">
          <p className="text-[13px] font-medium">Duration</p>
          <div className="inline-flex rounded-lg border border-border bg-bg p-0.5">
            {durations.map((sec) => (
              <button
                key={sec}
                type="button"
                disabled={busy}
                aria-pressed={duration === sec}
                onClick={() => setDuration(sec)}
                className={pill}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>
      </div>

      <CheckboxField
        label="Generate synchronized audio"
        checked={audio}
        disabled={busy}
        onChange={setAudio}
      />

      <p className="text-xs text-muted">
        {videoModelName(model)} · {effectiveResolution} · {offer.source_image ? "Matches image" : ratio} · {duration}s · {audio ? "Audio" : "Silent"}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={busy || !prompt.trim()}
          onClick={() =>
            void generate(offer.id, {
              price: estPrice,
              prompt,
              model,
              resolution: effectiveResolution,
              ratio,
              duration,
              audio,
            })
          }
        >
          Generate · {priceLabel(estPrice)}
        </Button>
        <Button disabled={busy} loading={working === "skipping"} onClick={() => void skip(offer.id)}>
          Skip
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-warn-bar">
          {error}
        </p>
      )}
    </figure>
  );
}
