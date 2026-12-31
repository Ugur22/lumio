import { useState } from "react";
import { useChat } from "../hooks/useChats";
import { useProfiles } from "../hooks/useProfiles";
import { useProposalActions } from "../hooks/useProposalActions";
import { animateKey, useVideoActions, videoSceneKey } from "../hooks/useVideoActions";
import { effectiveProfile, takesReferences } from "../lib/providers";
import { isVideoEnabled } from "../lib/videos";
import { sceneKey, useProposals } from "../store/proposals";
import { ImageIcon, PencilIcon, SparklesIcon, VideoIcon } from "./icons";
import { Button, fieldClass } from "./ui";
import { cx, mediaActionChip } from "./ui/styles";

function useImageProfile(chatId: string) {
  const { profile } = effectiveProfile(useProfiles().data, useChat(chatId).data?.profile_id);
  return profile?.image_model && !profile.managed ? profile : undefined;
}

function useVideoProfile(chatId: string) {
  const { profile } = effectiveProfile(useProfiles().data, useChat(chatId).data?.profile_id);
  return profile && !profile.managed && isVideoEnabled(profile) ? profile : undefined;
}

export function PictureScene({ chatId, seq }: { chatId: string; seq: number }) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  const working = useProposals((s) => s.working[sceneKey(chatId, seq)]);
  const error = useProposals((s) => s.errors[sceneKey(chatId, seq)]);
  if (!profile || profile.image_only || profile.video_only) return null;
  return (
    <>
      <Button className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-muted" disabled={busy && !working} loading={Boolean(working)}
        title="Writes a description and shows the price first" onClick={() => void picture(seq)}>
        {!working && <ImageIcon width={16} height={16} aria-hidden="true" />}
        {working ? "Preparing the card…" : "Picture this scene"}
      </Button>
      {error && <p role="alert" className="w-full text-sm text-warn-bar">{error}</p>}
    </>
  );
}

interface RedoProps {
  chatId: string;
  seq: number;
  prompt: string;
  editOf?: string;
  editSources?: string[];
  label?: string;
  variant?: "link" | "secondary" | "none";
  className?: string;
}

export function RedoPicture({ chatId, seq, prompt, editOf, editSources, label = "Edit and redo", variant = "none", className }: RedoProps) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  if (!profile) return null;
  const chip = variant === "none" && !className;
  return (
    <Button
      variant={variant}
      className={chip ? mediaActionChip : className}
      disabled={busy}
      onClick={() => void picture(seq, prompt, editOf, editSources)}
    >
      {chip && <PencilIcon width={13} height={13} />}
      {label}
    </Button>
  );
}

export function MakeAfterPicture({ chatId, seq, imageId }: { chatId: string; seq: number; imageId: string }) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  const error = useProposals((s) => s.errors[sceneKey(chatId, seq)]);
  const [open, setOpen] = useState(false);
  const [change, setChange] = useState("");
  if (!profile || !takesReferences(profile.image_provider)) return null;

  if (!open) {
    return (
      <>
        <Button variant="none" className={mediaActionChip} disabled={busy} onClick={() => setOpen(true)}>
          <SparklesIcon width={13} height={13} />
          Make an After
        </Button>
        {profile.image_only && error && <p role="alert" className="w-full text-xs text-warn-bar">{error}</p>}
      </>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = change.trim();
        if (!trimmed || busy) return;
        setOpen(false);
        setChange("");
        void picture(seq, trimmed, imageId);
      }}
      className="mt-2 flex w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-bubble p-2.5"
    >
      <input
        type="text"
        autoFocus
        disabled={busy}
        value={change}
        onChange={(e) => setChange(e.target.value)}
        aria-label="What changes in the After shot"
        placeholder="What changes in the After shot? (e.g. turn the lights on)"
        className={`${fieldClass} min-w-[200px] flex-1 text-[13px]`}
      />
      <Button type="submit" variant="primary" className="px-3 py-1.5 text-xs" disabled={busy || !change.trim()}>
        Prepare After
      </Button>
      <Button
        type="button"
        className="px-2.5 py-1.5 text-xs"
        disabled={busy}
        onClick={() => {
          setOpen(false);
          setChange("");
        }}
      >
        Cancel
      </Button>
    </form>
  );
}

export function VideoScene({ chatId, seq }: { chatId: string; seq: number }) {
  const { busy, propose } = useVideoActions(chatId);
  const profile = useVideoProfile(chatId);
  const key = videoSceneKey(chatId, seq);
  const working = useProposals((s) => s.working[key]);
  const error = useProposals((s) => s.errors[key]);
  if (!profile || profile.image_only || profile.video_only) return null;
  return (
    <>
      <Button
        className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-muted"
        disabled={busy && !working}
        loading={Boolean(working)}
        title="Writes a video description and shows the price first"
        onClick={() => void propose(seq)}
      >
        {!working && <VideoIcon width={16} height={16} aria-hidden="true" />}
        {working ? "Preparing video card…" : "Video this scene"}
      </Button>
      {error && <p role="alert" className="w-full text-sm text-warn-bar">{error}</p>}
    </>
  );
}

export function AnimatePicture({ chatId, seq, imageId }: { chatId: string; seq: number; imageId: string }) {
  const { busy, propose } = useVideoActions(chatId);
  const profile = useVideoProfile(chatId);
  const key = animateKey(chatId, imageId);
  const working = useProposals((s) => s.working[key]);
  const error = useProposals((s) => s.errors[key]);
  if (!profile || profile.image_only || profile.video_only) return null;
  return (
    <>
      <Button
        variant="none"
        className={cx(mediaActionChip)}
        disabled={busy && !working}
        loading={Boolean(working)}
        onClick={() => void propose(seq, undefined, imageId)}
      >
        {!working && <VideoIcon width={13} height={13} />}
        {working ? "Preparing animation…" : "Animate"}
      </Button>
      {error && <p role="alert" className="w-full text-xs text-warn-bar">{error}</p>}
    </>
  );
}

export function RedoVideo({ chatId, seq, prompt, sourceImages, sourceVideos }: { chatId: string; seq: number; prompt: string; sourceImages?: string[]; sourceVideos?: string[] }) {
  const { busy, propose } = useVideoActions(chatId);
  const profile = useVideoProfile(chatId);
  const error = useProposals((s) => s.errors[videoSceneKey(chatId, seq)]);
  if (!profile) return null;
  return (
    <>
      <Button variant="none" className={mediaActionChip} disabled={busy} onClick={() => void propose(seq, prompt, undefined, sourceVideos, sourceImages)}>
        <PencilIcon width={13} height={13} />
        Edit and redo
      </Button>
      {error && <p role="alert" className="w-full text-xs text-warn-bar">{error}</p>}
    </>
  );
}
