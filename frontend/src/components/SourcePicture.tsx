import { imageUrl } from "../api";

export function SourcePicture({ chatId, id, ids }: { chatId: string; id?: string | null; ids?: string[] }) {
  const list = ids && ids.length > 0 ? ids : id ? [id] : [];
  if (list.length === 0) return null;
  if (list.length === 1) {
    // `self-start`: a flex column would stretch the width while the height is capped, which squashes the picture.
    return <img src={imageUrl(chatId, list[0]!)} alt="The picture that will be changed" className="h-auto max-h-40 w-auto max-w-full self-start rounded-lg border border-border" />;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((srcId, i) => (
        <img
          key={srcId}
          src={imageUrl(chatId, srcId)}
          alt={`Reference picture ${i + 1}`}
          className="h-24 w-auto max-w-full rounded-lg border border-border object-cover"
        />
      ))}
    </div>
  );
}
