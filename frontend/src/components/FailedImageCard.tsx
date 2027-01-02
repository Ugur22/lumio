import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { chatKey, visualsKey } from "../hooks/useChats";
import { useProfileActions, useProfiles } from "../hooks/useProfiles";
import { veilNewGeneratedMedia } from "../store/spoilers";
import { takesReferences } from "../lib/providers";
import type { Chat, FailedImage } from "../types";
import { ImageIcon } from "./icons";
import { Button, ConfirmDialog } from "./ui";

// `bare` drops the box, for when the question card already provides one.
export function FailedImageCard({ chatId, failure, bare = false }: { chatId: string; failure: FailedImage; bare?: boolean }) {
  const qc = useQueryClient();
  const profiles = useProfiles();
  const profile = profiles.data?.profiles.find((p) => p.id === failure.profile_id);
  const actions = useProfileActions();
  const [confirm, setConfirm] = useState(false);
  const retry = useMutation({
    // The question card adds its characters to an offer, so there a retry always makes one first.
    mutationFn: () => api.retryImage(chatId, failure.id, bare || (profile?.image_confirm ?? true)),
    onSuccess: (chat) => {
      const prevChat = qc.getQueryData<Chat>(chatKey(chat.id));
      veilNewGeneratedMedia(prevChat, chat);
      qc.setQueryData(chatKey(chat.id), chat);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: visualsKey(chatId) }),
  });
  const change = useMutation({
    mutationFn: () => actions.edit(failure.profile_id, { image_model: failure.recommended_model }),
  });
  const busy = change.isPending || retry.isPending;
  const error = change.error ?? retry.error;
  return (
    <figure className={bare ? "space-y-2" : "my-4 max-w-[62ch] space-y-2 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]"}>
      <figcaption className="flex items-center gap-2 font-medium">
        <ImageIcon width={18} height={18} /> Illustration failed {failure.status && `(${failure.status})`}
      </figcaption>
      <p>{failure.detail} {failure.status === 402 && !takesReferences(failure.image_provider) && (
        <a className="text-accent underline" href="https://venice.ai/settings/api" target="_blank" rel="noreferrer">Manage credits</a>
      )}</p>
      {failure.credits_refunded != null && (
        <p className="text-xs text-muted">{failure.credits_refunded ? "Credits refunded." : "Credits were not refunded."}</p>
      )}
      <details className="text-muted"><summary className="cursor-pointer">Original prompt</summary>{failure.prompt}</details>
      {failure.suggested_prompt && <p className="whitespace-pre-wrap">Suggested prompt: {failure.suggested_prompt}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {failure.suggested_prompt && (
          <Button variant="secondary" disabled={busy} loading={retry.isPending} onClick={() => retry.mutate()}>Retry with suggestion</Button>
        )}
        {failure.recommended_model && profile && !takesReferences(profile.image_provider) && profile.image_model !== failure.recommended_model && (
          <Button variant="link" disabled={busy} onClick={() => setConfirm(true)}>Switch model to {failure.recommended_model}</Button>
        )}
      </div>
      {change.isSuccess && <p role="status">{profile?.image_warning ?? `Image model changed to ${profile?.image_model}.`}</p>}
      {error && <p role="alert" className="text-warn-bar">{error.message}</p>}
      <ConfirmDialog open={confirm} title="Switch image model?" confirmLabel="Switch model"
        description={`Use ${failure.recommended_model} for all chats using ${profile?.name}? Image prices may change.`}
        onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); change.mutate(); }} />
    </figure>
  );
}
