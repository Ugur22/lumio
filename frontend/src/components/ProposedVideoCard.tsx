import { useState } from "react";
import { imageUrl } from "../api";
import { useDeletedPictures } from "../hooks/useDeletedPictures";
import { useVideoActions } from "../hooks/useVideoActions";
import { sourceImagesOf, sourceVideosOf } from "../lib/illustrations";
import { beatapiReceipt, videoPriceLabel } from "../lib/receipts";
import {
  RESOLUTIONS_FOR,
  durationBoundsFor,
  isBeatapiWan,
  supportedRatio,
  videoAspectOf,
  videoDurationsFor,
  videoModelName,
  videoModelsFor,
  videoPrice,
  videoProviderOf,
  videoRatiosFor,
} from "../lib/videos";
import { useProposals } from "../store/proposals";
import type { ProposedVideo, VideoModel, VideoRatio, VideoResolution } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { VideoIcon } from "./icons";
import { PriceReceipt } from "./PriceReceipt";
import { VideoRatioPicker } from "./RatioPicker";
import { SourcePicture } from "./SourcePicture";
import { SourceVideo } from "./SourceVideo";
import { Button, CheckboxField, fieldClass, focusRing } from "./ui";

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

  // Offers stored before `provider` existed only have a model id to go on.
  const provider = offer.provider && offer.provider !== "none" ? offer.provider : videoProviderOf(offer.model);
  const models = videoModelsFor(provider);
  const activeModel = models.find((m) => m.value === model);
  const resolutions = RESOLUTIONS_FOR[model];
  const effectiveResolution: VideoResolution = resolutions.includes(resolution) ? resolution : "720p";
  const effectiveRatio = supportedRatio(model, ratio, provider);
  const beatapiWan = isBeatapiWan(model, provider);
  const durations = videoDurationsFor(model, duration, provider);
  const sourceVideos = sourceVideosOf(offer);
  const footage = sourceVideos.length === 0 ? 0 : (offer.reference_seconds ?? null);
  const estPrice = videoPrice(model, effectiveResolution, duration, provider, footage);
  const receipt = provider === "beatapi" ? beatapiReceipt(model, effectiveResolution, duration, sourceVideos.length, footage) : null;

  function selectModel(next: VideoModel) {
    setModel(next);
    if (!RESOLUTIONS_FOR[next].includes(resolution)) setResolution("720p");
    const { min, max } = durationBoundsFor(next, provider);
    if (duration < min || duration > max) setDuration(Math.min(max, Math.max(min, duration)));
  }

  const sourceImages = sourceImagesOf(offer);
  const sourceDeleted = useDeletedPictures(chatId, sourceImages).length > 0;
  const firstFrameOnly = sourceImages.length === 1 && sourceVideos.length === 0;

  if (working === "generating") {
    return (
      <IllustratingBox
        kind="video"
        label={firstFrameOnly ? "Animating image" : "Generating video"}
        ratio={videoAspectOf(effectiveRatio)}
        sourceUrl={sourceImages[0] ? imageUrl(chatId, sourceImages[0]) : undefined}
        meta={`${videoModelName(model)} · ${effectiveResolution} · ${duration}s`}
      />
    );
  }

  const pill = `cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;

  const matchesImage = firstFrameOnly && !beatapiWan;
  const mixedInputs = beatapiWan && sourceImages.length > 0 && sourceVideos.length > 0;
  const heading =
    sourceImages.length > 0 && sourceVideos.length > 0
      ? "Video from references ready to generate"
      : sourceImages.length > 1
        ? `Video from ${sourceImages.length} reference images ready to generate`
        : sourceImages.length === 1
          ? "Image animation ready to generate"
          : sourceVideos.length > 1
            ? `Video from ${sourceVideos.length} reference clips ready to generate`
            : sourceVideos.length === 1
              ? "Video from reference clip ready to generate"
              : "Video ready to generate";

  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <VideoIcon width={18} height={18} aria-hidden="true" /> {heading}
      </figcaption>
      {offer.note && <p className="text-muted">{offer.note}</p>}
      {sourceImages.length > 0 && <SourcePicture chatId={chatId} ids={sourceImages} />}
      {sourceDeleted && <p role="status" className="text-warn-bar">A picture this needs was deleted, so it can't be made. Choose Skip to remove this card.</p>}
      {sourceVideos.length > 0 && <SourceVideo chatId={chatId} ids={sourceVideos} />}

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
          {activeModel?.note && <p className="text-xs text-muted">{activeModel.note}</p>}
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

        <div role="group" aria-label="Duration" className="space-y-1">
          <p className="text-[13px] font-medium">Duration</p>
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-bg p-0.5">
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

      {!matchesImage && (
        <VideoRatioPicker
          value={effectiveRatio}
          allowed={videoRatiosFor(model, provider).map((r) => r.value)}
          disabled={busy}
          onChange={setRatio}
        />
      )}

      {!beatapiWan && (
        <CheckboxField
          label="Generate synchronized audio"
          checked={audio}
          disabled={busy}
          onChange={setAudio}
        />
      )}

      <p className="text-xs text-muted">
        {videoModelName(model)} · {effectiveResolution} · {matchesImage ? "Matches image" : effectiveRatio} · {duration}s{!beatapiWan && (audio ? " · Audio" : " · Silent")}
      </p>

      {mixedInputs && (
        <p className="text-warn-bar">{videoModelName(model)} on BeatAPI takes pictures or clips, not both. Choose HappyWan or Seedance.</p>
      )}

      {receipt && <PriceReceipt {...receipt} />}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={busy || !prompt.trim() || mixedInputs || sourceDeleted}
          onClick={() =>
            void generate(offer.id, {
              price: estPrice,
              prompt,
              model,
              resolution: effectiveResolution,
              ratio: effectiveRatio,
              duration,
              audio,
            })
          }
        >
          Generate · {videoPriceLabel(estPrice)}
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
