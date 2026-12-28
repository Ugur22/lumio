import { useEffect, useRef, useState } from "react";
import { prepareImage, rejectReason, type Attachment } from "../lib/images";
import { prepareVideo, rejectVideoReason, type ReferenceClipLimits, type VideoAttachment } from "../lib/videoUploads";

interface Options {
  locked: boolean;
  canAttach: boolean;
  canAttachVideoNow: boolean;
  unsupported: string;
  unsupportedVideo: string;
  videoLimits: ReferenceClipLimits;
}

function revokeUrl(url: string) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

export function useComposerAttachments({ locked, canAttach, canAttachVideoNow, unsupported, unsupportedVideo, videoLimits }: Options) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [videoAttachments, setVideoAttachments] = useState<VideoAttachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [preparingVideos, setPreparingVideos] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // Mirrors state so addFiles/addVideoFiles can count items added earlier in the same batch.
  const count = useRef(0);
  const videoCount = useRef(0);
  const mounted = useRef(true);
  const latest = useRef<Attachment[]>([]);
  const latestVideos = useRef<VideoAttachment[]>([]);

  latest.current = attachments;
  latestVideos.current = videoAttachments;
  count.current = attachments.length + preparing;
  videoCount.current = videoAttachments.length + preparingVideos;

  // Thumbnails still waiting in the composer are ours to free; sent ones belong to the stream store.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current.forEach((a) => revokeUrl(a.preview));
      latestVideos.current.forEach((v) => revokeUrl(v.preview));
    };
  }, []);

  async function queueFiles<T extends { preview: string }>(
    files: File[],
    allowed: boolean,
    deniedMessage: string,
    counter: { current: number },
    reject: (file: File, current: number) => string | null,
    prepare: (file: File) => Promise<T>,
    setPrep: (fn: (n: number) => number) => void,
    append: (item: T) => void,
  ) {
    if (files.length === 0 || locked) return;
    if (!allowed) {
      setNotice(deniedMessage);
      return;
    }
    setNotice(null);
    for (const file of files) {
      const reason = reject(file, counter.current);
      if (reason) {
        setNotice(reason);
        continue;
      }
      counter.current += 1;
      setPrep((n) => n + 1);
      try {
        const prepared = await prepare(file);
        if (!mounted.current) {
          revokeUrl(prepared.preview);
          return;
        }
        append(prepared);
      } catch (err) {
        counter.current -= 1;
        setNotice((err as Error).message);
      } finally {
        setPrep((n) => n - 1);
      }
    }
  }

  async function prepareClip(file: File) {
    const clip = await prepareVideo(file, videoLimits.maxSeconds);
    const total = latestVideos.current.reduce((sum, v) => sum + (v.duration ?? 0), clip.duration ?? 0);
    if (videoLimits.totalSeconds !== undefined && total > videoLimits.totalSeconds) {
      revokeUrl(clip.preview);
      throw new Error(`Reference videos can total at most ${videoLimits.totalSeconds} seconds.`);
    }
    return clip;
  }

  const addFiles = (files: File[]) =>
    queueFiles(files, canAttach, unsupported, count, rejectReason, prepareImage, setPreparing, (item) =>
      setAttachments((list) => [...list, item]),
    );

  const addVideoFiles = (files: File[]) =>
    queueFiles(files, canAttachVideoNow, unsupportedVideo, videoCount, rejectVideoReason, prepareClip, setPreparingVideos, (item) => {
      // Ahead of the re-render, so the next clip of the same batch counts toward the total.
      latestVideos.current = [...latestVideos.current, item];
      setVideoAttachments((list) => [...list, item]);
    });

  function remove(id: string) {
    const gone = attachments.find((a) => a.id === id);
    if (gone) revokeUrl(gone.preview);
    setAttachments((list) => list.filter((a) => a.id !== id));
    setNotice(null);
  }

  function removeVideo(id: string) {
    const gone = videoAttachments.find((v) => v.id === id);
    if (gone) revokeUrl(gone.preview);
    setVideoAttachments((list) => list.filter((v) => v.id !== id));
    setNotice(null);
  }

  // Sent previews are not revoked here: the stream store owns them from now on.
  function clear() {
    setAttachments([]);
    setVideoAttachments([]);
    setNotice(null);
  }

  return { attachments, videoAttachments, preparing, preparingVideos, notice, setNotice, addFiles, addVideoFiles, remove, removeVideo, clear };
}
