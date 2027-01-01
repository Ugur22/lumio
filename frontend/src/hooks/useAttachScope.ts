import { useState } from "react";
import { defaultAttachScope, type AttachScope } from "../lib/imagePicks";

export function useAttachScope(chatPictures: number, chatLoading: boolean) {
  const [settled, setScope] = useState<AttachScope | null>(null);
  const initial = defaultAttachScope(chatPictures, chatLoading);
  if (settled === null && !chatLoading) setScope(initial);
  return [settled ?? initial, setScope] as const;
}
