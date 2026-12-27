export const LIMIT = 280;
const URL_LENGTH = 23;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

// X counts most Latin text as 1, and emoji, CJK and other scripts as 2.
const isLight = (code) =>
  code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247);

export function countChars(text) {
  let total = 0;
  const rest = text.normalize('NFC').replace(/https?:\/\/[^\s]+/gi, () => {
    total += URL_LENGTH;
    return '';
  });
  for (const { segment } of graphemes.segment(rest)) {
    if (/\p{Emoji_Presentation}|\p{Regional_Indicator}|\uFE0F|\u20E3/u.test(segment)) total += 2;
    else for (const char of segment) total += isLight(char.codePointAt(0)) ? 1 : 2;
  }
  return total;
}

// A line containing only --- separates several posts pasted at once.
export function splitPosts(text) {
  return text.split(/^[ \t]*---[ \t]*$/m).map((part) => part.trim()).filter(Boolean);
}
