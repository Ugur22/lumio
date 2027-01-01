import { imageUrl } from "../api";
import { useDeletedPictures } from "../hooks/useDeletedPictures";

function DeletedPicture() {
  return <p className="grid h-24 place-items-center self-start rounded-lg border border-dashed border-border px-4 text-xs text-muted">Picture deleted</p>;
}

export function SourcePicture({ chatId, id, ids }: { chatId: string; id?: string | null; ids?: string[] }) {
  const list = ids && ids.length > 0 ? ids : id ? [id] : [];
  const deleted = useDeletedPictures(chatId, list);
  if (list.length === 0) return null;
  if (list.length === 1) {
    if (deleted.length > 0) return <DeletedPicture />;
    // `self-start`: a flex column would stretch the width while the height is capped, which squashes the picture.
    return <img src={imageUrl(chatId, list[0]!)} alt="The picture that will be changed" className="h-auto max-h-40 w-auto max-w-full self-start rounded-lg border border-border" />;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((srcId, i) => deleted.includes(srcId) ? <DeletedPicture key={srcId} /> : (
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
