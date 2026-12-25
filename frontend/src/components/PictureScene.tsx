import { useChat } from "../hooks/useChats";
import { useProfiles } from "../hooks/useProfiles";
import { useProposalActions } from "../hooks/useProposalActions";
import { effectiveProfile } from "../lib/providers";
import { sceneKey, useProposals } from "../store/proposals";
import { ImageIcon } from "./icons";
import { Button } from "./ui";

// The chat's provider, when it can make pictures.
function useImageProfile(chatId: string) {
  const { profile } = effectiveProfile(useProfiles().data, useChat(chatId).data?.profile_id);
  return profile?.image_model && !profile.managed ? profile : undefined;
}

// Offers a picture of a saved reply. The description is written by the scene writer model, so it also works when the
// chat model would not draw it.
export function PictureScene({ chatId, seq }: { chatId: string; seq: number }) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  const working = useProposals((s) => s.working[sceneKey(chatId, seq)]);
  const error = useProposals((s) => s.errors[sceneKey(chatId, seq)]);
  // An images-only chat has nobody to write the description; its pictures are redone from their own.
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

// Opens a new card with the same description, to change it and generate again. A changed picture starts from the same original.
export function RedoPicture({ chatId, seq, prompt, editOf }: { chatId: string; seq: number; prompt: string; editOf?: string }) {
  const { busy, picture } = useProposalActions(chatId);
  const profile = useImageProfile(chatId);
  if (!profile) return null;
  return <Button variant="link" className="mt-1 text-[13px]" disabled={busy} onClick={() => void picture(seq, prompt, editOf)}>Edit and redo</Button>;
}
