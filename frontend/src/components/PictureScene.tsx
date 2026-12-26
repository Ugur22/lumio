import { useChat } from "../hooks/useChats";
import { useProfiles } from "../hooks/useProfiles";
import { useProposalActions } from "../hooks/useProposalActions";
import { animateKey, useVideoActions, videoSceneKey } from "../hooks/useVideoActions";
import { effectiveProfile } from "../lib/providers";
import { isVideoEnabled } from "../lib/videos";
import { sceneKey, useProposals } from "../store/proposals";
import { ImageIcon, VideoIcon } from "./icons";
import { Button } from "./ui";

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
  variant?: "link" | "secondary";
  className?: string;
}

export function RedoPicture({ chatId, seq, prompt, editOf, editSources, label = "Edit and redo", variant = "link", className = "mt-1 text-[13px]" }: RedoProps) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  if (!profile) return null;
  return <Button variant={variant} className={className} disabled={busy} onClick={() => void picture(seq, prompt, editOf, editSources)}>{label}</Button>;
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
        variant="link"
        className="mt-1 text-[13px]"
        disabled={busy && !working}
        loading={Boolean(working)}
        onClick={() => void propose(seq, undefined, imageId)}
      >
        {working ? "Preparing animation…" : "Animate"}
      </Button>
      {error && <p role="alert" className="text-xs text-warn-bar">{error}</p>}
    </>
  );
}

export function RedoVideo({ chatId, seq, prompt }: { chatId: string; seq: number; prompt: string }) {
  const { busy, propose } = useVideoActions(chatId);
  const profile = useVideoProfile(chatId);
  const error = useProposals((s) => s.errors[videoSceneKey(chatId, seq)]);
  if (!profile) return null;
  return (
    <>
      <Button variant="link" className="mt-1 text-[13px]" disabled={busy} onClick={() => void propose(seq, prompt)}>
        Edit and redo
      </Button>
      {error && <p role="alert" className="text-xs text-warn-bar">{error}</p>}
    </>
  );
}
