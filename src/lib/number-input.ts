/**
 * Reading a number a person typed (numerical quiz answers). Shared by the quiz runner and
 * the unit tests; no imports, so it is safe in the browser bundle.
 *
 * The decimal separator is a dot. Commas are accepted ONLY as digit grouping, in the
 * Indian (1,00,000) or international (100,000) style, and are then ignored. Anything else
 * with a comma ("1,5", "1,0,0") is refused rather than guessed, so "1,024" can never be
 * silently read as 1.024.
 */
const GROUPED_INTEGER = /^(\d{1,2}(,\d{2})*,\d{3}|\d{1,3}(,\d{3})+)$/;
const PLAIN_NUMBER = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** null for an empty answer, undefined for text that isn't a number, otherwise the number. */
export function parseNumberInput(input: string): number | null | undefined {
  let s = input.trim();
  if (s === "") return null;
  let sign = "";
  if (s[0] === "-" || s[0] === "+") {
    sign = s[0];
    s = s.slice(1);
  }
  if (s.includes(",")) {
    const [whole, ...rest] = s.split(".");
    if (rest.length > 1 || !GROUPED_INTEGER.test(whole) || rest.some((r) => r.includes(","))) return undefined;
    s = [whole.replace(/,/g, ""), ...rest].join(".");
  }
  // Number() alone would also accept "0x10", "0b1" and "Infinity".
  if (!PLAIN_NUMBER.test(s)) return undefined;
  const n = Number(sign + s);
  return Number.isFinite(n) ? n : undefined;
}
