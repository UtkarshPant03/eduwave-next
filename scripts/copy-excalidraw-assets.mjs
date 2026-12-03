// Copies Excalidraw's font files into public/ so the whiteboard is self-hosted
// (no third-party CDN, works offline / on a school LAN, and the CSP stays font-src 'self').
// Runs on `npm install` (postinstall) and before every `npm run build` (prebuild, with --required),
// so a build never ships without the fonts the browser is told to load from /excalidraw-assets/.
import { cpSync, existsSync, rmSync } from "node:fs";

const src = "node_modules/@excalidraw/excalidraw/dist/prod/fonts";
const dest = "public/excalidraw-assets/fonts";
const required = process.argv.includes("--required");
if (existsSync(src)) {
  // Start clean so fonts of an older Excalidraw version don't linger.
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });
  console.log("Copied Excalidraw fonts to", dest);
} else if (required) {
  console.error(`Excalidraw fonts not found at ${src}; run npm ci first.`);
  process.exit(1);
}
