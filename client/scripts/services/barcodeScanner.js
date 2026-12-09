// Reads a barcode from the device camera.
// Uses the browser's built-in BarcodeDetector where there is one (Chrome on
// Android/macOS/ChromeOS). Elsewhere, including Chrome/Edge on Windows, it
// loads a WebAssembly version (the barcode-detector package) the first time
// someone scans.
const FALLBACK_URL =
  "https://fastly.jsdelivr.net/npm/barcode-detector@3.2.5/dist/es/ponyfill.js";
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

export const cameraAvailable = Boolean(navigator.mediaDevices?.getUserMedia);

let detectorPromise = null;

async function createDetector() {
  const Native = globalThis.BarcodeDetector;
  if (Native) {
    try {
      const supported = await Native.getSupportedFormats();
      const formats = FORMATS.filter((format) => supported.includes(format));
      if (formats.length) return new Native({ formats });
    } catch {
      // Fall through to the WebAssembly version.
    }
  }
  const { BarcodeDetector } = await import(FALLBACK_URL);
  return new BarcodeDetector({ formats: FORMATS });
}

function getDetector() {
  detectorPromise ??= createDetector().catch((error) => {
    detectorPromise = null; // let the next attempt try again
    throw error;
  });
  return detectorPromise;
}

// Shows the camera in `video` and resolves with the first barcode's digits.
// Abort `signal` to stop early (it then rejects with an AbortError).
// Always turns the camera off before settling.
export async function scanBarcode(video, { signal } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
  try {
    if (signal?.aborted) throw new DOMException("Scan cancelled", "AbortError");
    video.srcObject = stream;
    await video.play();
    const detector = await getDetector();
    while (true) {
      if (signal?.aborted) throw new DOMException("Scan cancelled", "AbortError");
      if (video.readyState >= 2) {
        const [found] = await detector.detect(video);
        if (found?.rawValue) return found.rawValue;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
}
