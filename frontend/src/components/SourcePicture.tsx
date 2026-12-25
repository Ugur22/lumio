import { imageUrl } from "../api";

export function SourcePicture({ chatId, id }: { chatId: string; id: string }) {
  // `self-start`: a flex column would stretch the width while the height is capped, which squashes the picture.
  return <img src={imageUrl(chatId, id)} alt="The picture that will be changed" className="h-auto max-h-40 w-auto max-w-full self-start rounded-lg border border-border" />;
}
