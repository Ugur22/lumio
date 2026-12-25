import { useChat } from "../hooks/useChats";
import { useProfiles } from "../hooks/useProfiles";
import { useProposalActions } from "../hooks/useProposalActions";
import { effectiveProfile } from "../lib/providers";
import { sceneKey, useProposals } from "../store/proposals";
import { ImageIcon } from "./icons";
import { Button } from "./ui";

function useImageProfile(chatId: string) {
  const { profile } = effectiveProfile(useProfiles().data, useChat(chatId).data?.profile_id);
  return profile?.image_model && !profile.managed ? profile : undefined;
}

export function PictureScene({ chatId, seq }: { chatId: string; seq: number }) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  const working = useProposals((s) => s.working[sceneKey(chatId, seq)]);
  const error = useProposals((s) => s.errors[sceneKey(chatId, seq)]);
  if (!profile || profile.image_only) return null;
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
  label?: string;
  variant?: "link" | "secondary";
  className?: string;
}

export function RedoPicture({ chatId, seq, prompt, editOf, label = "Edit and redo", variant = "link", className = "mt-1 text-[13px]" }: RedoProps) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  if (!profile) return null;
  return <Button variant={variant} className={className} disabled={busy} onClick={() => void picture(seq, prompt, editOf)}>{label}</Button>;
}
