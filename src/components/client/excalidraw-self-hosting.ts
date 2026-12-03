// Serves the whiteboard's fonts from our own origin, with no third-party CDN and the CSP left at
// font-src 'self' data:. The fonts are copied from node_modules into public/excalidraw-assets by
// scripts/copy-excalidraw-assets.mjs on install and before every build.
//
// Imported first by excalidraw-canvas.tsx, so both steps happen before Excalidraw creates any
// FontFace (it does so lazily, the first time it needs its fonts).
import { withoutCdnFallback } from "@/lib/whiteboard/fonts";

if (typeof window !== "undefined") {
  // 1. Excalidraw's documented setting: load fonts from /excalidraw-assets/fonts/...
  (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/";

  // 2. Excalidraw 0.18.1 always adds an esm.sh fallback after that source, and Chromium reports a
  //    CSP violation for it as soon as the FontFace is constructed. Drop that fallback source (see
  //    lib/whiteboard/fonts.ts); every other FontFace is passed through unchanged.
  const w = window as unknown as { FontFace: typeof FontFace; __eduwaveFontFace?: true };
  if (!w.__eduwaveFontFace) {
    const Native = w.FontFace;
    class SelfHostedFontFace extends Native {
      constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
        super(family, typeof source === "string" ? withoutCdnFallback(source) : source, descriptors);
      }
    }
    w.FontFace = SelfHostedFontFace;
    w.__eduwaveFontFace = true;
  }
}

export {};
