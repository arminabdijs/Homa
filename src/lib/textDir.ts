/**
 * Detects whether a given text (comment, video title, description) is primarily RTL (Persian/Arabic)
 * or LTR (English/Latin), ignoring URLs, @handles, timestamps, numbers, and emojis.
 */
const RTL_CHAR_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LTR_CHAR_RX = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g;

export function detectTextDirection(raw?: string): "rtl" | "ltr" {
  const s = String(raw || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/@[A-Za-z0-9._-]+/g, " ")
    .replace(/\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b/g, " ")
    .trim();
  if (!s) return "rtl";

  const rtlCount = (s.match(RTL_CHAR_RX) || []).length;
  const ltrCount = (s.match(LTR_CHAR_RX) || []).length;

  if (rtlCount === 0 && ltrCount > 0) return "ltr";
  if (ltrCount === 0 && rtlCount > 0) return "rtl";
  if (rtlCount === 0 && ltrCount === 0) return "ltr";

  // Mixed text: if Persian/Arabic represents >= 30% of alphabetic chars, render RTL (typical Persian tech/code text)
  return rtlCount >= ltrCount * 0.45 ? "rtl" : "ltr";
}

export function getBidiTextClasses(raw?: string): {
  dir: "rtl" | "ltr";
  className: string;
} {
  const dir = detectTextDirection(raw);
  return {
    dir,
    className: dir === "rtl" ? "font-fa text-right" : "font-en text-left",
  };
}
