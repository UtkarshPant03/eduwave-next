/**
 * Self-hosted whiteboard fonts (5.1).
 *
 * Excalidraw 0.18.1 builds every font's `src` as "url(<EXCALIDRAW_ASSET_PATH>/fonts/…), url(<esm.sh
 * fallback>)" and has no option to leave the fallback out (`ExcalidrawFontFace.createUrls` always
 * appends `https://esm.sh/@excalidraw/excalidraw@<version>/dist/prod/`). Chromium checks the CSP for
 * every source when a FontFace is constructed, so even though the self-hosted file is the one that
 * loads, each of the ~230 font faces logged a blocked esm.sh request. We keep `font-src 'self' data:`
 * and remove that one fallback source instead.
 */

/**
 * Removes Excalidraw's esm.sh sources from a CSS `src` list, but only when another source remains,
 * so a misconfigured asset path still fails visibly (CSP error) rather than silently showing no font.
 * Any other source (another CDN, data: URLs, local()) is left alone.
 */
export function withoutCdnFallback(src: string): string {
  // Split only at a comma that starts a new url()/local() entry: commas inside a data: URL stay.
  const parts = src.split(/,\s*(?=(?:url|local)\()/);
  const kept = parts.filter((p) => !/^\s*url\(\s*["']?https:\/\/esm\.sh\/@excalidraw\//.test(p));
  return kept.length > 0 && kept.length < parts.length ? kept.join(", ") : src;
}
