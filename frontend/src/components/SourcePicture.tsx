import { imageUrl } from "../api";

export function SourcePicture({ chatId, id }: { chatId: string; id: string }) {
  return <img src={imageUrl(chatId, id)} alt="The picture that will be changed" className="max-h-28 rounded-lg border border-border" />;
}
