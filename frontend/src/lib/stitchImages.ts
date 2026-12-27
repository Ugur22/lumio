function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image for export."));
    img.src = url;
  });
}

const GAP_PX = 4;
const GAP_COLOR = "#e5e5e5";

// Draws two images side-by-side at full native height (matching heights proportionally) and returns a PNG blob.
export async function stitchSideBySide(beforeUrl: string, afterUrl: string): Promise<Blob> {
  const [before, after] = await Promise.all([loadImage(beforeUrl), loadImage(afterUrl)]);
  const bh = before.naturalHeight || before.height;
  const bw = before.naturalWidth || before.width;
  const ah = after.naturalHeight || after.height;
  const aw = after.naturalWidth || after.width;
  if (!bw || !bh || !aw || !ah) throw new Error("Image dimensions were unavailable.");

  const targetH = Math.max(bh, ah);
  const leftW = Math.round((bw / bh) * targetH);
  const rightW = Math.round((aw / ah) * targetH);

  const canvas = document.createElement("canvas");
  canvas.width = leftW + GAP_PX + rightW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas export is unavailable in this browser.");

  ctx.fillStyle = GAP_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(before, 0, 0, leftW, targetH);
  ctx.drawImage(after, leftW + GAP_PX, 0, rightW, targetH);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode side-by-side PNG."));
    }, "image/png");
  });
}

export async function downloadSideBySide(beforeUrl: string, afterUrl: string, filename = "before-after.png"): Promise<void> {
  const blob = await stitchSideBySide(beforeUrl, afterUrl);
  const href = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}
