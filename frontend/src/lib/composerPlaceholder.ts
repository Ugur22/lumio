interface PlaceholderState {
  locked: boolean;
  imageOnly: boolean;
  videoOnly: boolean;
  webOn: boolean;
  // How many images and videos are attached.
  images: number;
  videos: number;
}

export function composerPlaceholder({ locked, imageOnly, videoOnly, webOn, images, videos }: PlaceholderState): string {
  return locked
    ? "Add a provider to start chatting"
    : imageOnly
      ? images > 1
        ? "Describe what to make with these reference images…"
        : images === 1
          ? "Describe what to make with this reference image…"
          : "Describe the picture you want…"
      : videoOnly && (images > 0 || videos > 0)
        ? images > 0 && videos > 0
          ? "Describe the video to generate from these references…"
          : videos > 1
            ? "Describe how to use these reference videos…"
            : videos === 1
              ? "Describe how to use this reference video…"
              : images > 1
                ? "Describe the video to generate from these reference images…"
                : "Describe how to animate or use this image…"
        : videos > 1
          ? "Describe how to use these reference videos…"
          : videos === 1
            ? "Describe how to use this reference video…"
            : videoOnly
              ? "Describe the video you want…"
              : images > 0
                ? "Ask something about the image…"
                : webOn
                  ? "Ask anything — Lumio will search the web first…"
                  : "Write a message…";
}
