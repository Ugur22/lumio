import { imageUrl } from "../api";
import { Turn } from "../components/Turn";
import { useChat } from "../hooks/useChats";

// The card's turn, fed from the query cache the way the message list feeds it.
export function LiveTurn() {
  const msg = useChat("c").data?.messages[1];
  if (!msg) return null;
  const illustrations = msg.images.map((r) => ({ id: r.id, url: imageUrl("c", r.id), prompt: r.prompt ?? null, model: r.model, size: r.size, editOf: r.edit_of, editSources: r.edit_sources }));
  return <Turn question="q" reply={{ kind: "text", content: msg.content, chatId: "c", seq: 1, illustrations,
    proposedImages: msg.proposed_images, failedImages: msg.failed_images, brainstorm: msg.brainstorm }} />;
}
