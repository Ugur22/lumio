import { ApiError, fetchImage } from "../api";
import { prepareImage, type Attachment } from "./images";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const reportedWhenAwaited = () => undefined;

export interface StoredImage {
  chatId: string;
  id: string;
}

// They download side by side, but are decoded one at a time (full-size pictures take a lot of memory) and handed over
// in the order picked.
export async function prepareStoredImages(
  images: readonly StoredImage[],
  onEach: (attachment: Attachment | null) => void,
): Promise<unknown[]> {
  const errors: unknown[] = [];
  const downloads = images.map(({ chatId, id }) => {
    const download = fetchImage(chatId, id, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS));
    download.catch(reportedWhenAwaited);
    return download;
  });
  for (const download of downloads) {
    let attachment: Attachment | null = null;
    try {
      attachment = await prepareImage(await download);
    } catch (err) {
      errors.push(err);
    }
    onEach(attachment);
  }
  return errors;
}

export function storedFailureText(errors: readonly unknown[]): string {
  const many = errors.length > 1;
  const gone = errors.every((err) => err instanceof ApiError && (err.status === 404 || err.status === 410));
  if (gone) return many ? `${errors.length} pictures are no longer stored.` : "That picture is no longer stored.";
  return `Could not load ${many ? `${errors.length} pictures` : "that picture"}. Try again in a moment.`;
}
