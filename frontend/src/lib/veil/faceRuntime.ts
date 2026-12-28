// Lazily imported only when a veiled image/video renders in a browser.
// Vite turns these ?url imports into hashed local assets in dist/assets so runtime needs zero external CDN calls.
import { FaceDetector } from "@mediapipe/tasks-vision";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";

const MODEL_ASSET_PATH = "/mediapipe/blaze_face_short_range.tflite";
// Favor recall over precision: an extra coarse patch is harmless, while a missed face should stay hidden.
const MIN_DETECTION_CONFIDENCE = 0.35;

let detectorPromise: Promise<FaceDetector | null> | null = null;

export function loadFaceDetector(): Promise<FaceDetector | null> {
  detectorPromise ??= FaceDetector.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    {
      baseOptions: { modelAssetPath: MODEL_ASSET_PATH },
      runningMode: "IMAGE",
      minDetectionConfidence: MIN_DETECTION_CONFIDENCE,
    },
  ).catch(() => null);
  return detectorPromise;
}
