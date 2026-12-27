const SHORT = 160; // comfortable to read at a glance in the feed
const LONG = 280;
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

// Picks the words to put on an image: the opening of the post, in the author's own words.
export function headline(text) {
  const clean = text
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/(\s*#[\p{L}\p{N}_]+)+\s*$/u, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const blocks = clean.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  if (!blocks.length) return '';
  let [first] = blocks;

  // "Three things I check:" means nothing alone, so bring the next part if it fits.
  if (first.endsWith(':')) {
    const both = blocks[1] && `${first}\n\n${blocks[1]}`;
    return both?.length <= LONG ? both : first.slice(0, -1);
  }
  if (first.length <= SHORT) return first;

  let opening = '';
  for (const { segment } of sentences.segment(first)) {
    if (opening && (opening + segment).trim().length > SHORT) break;
    opening += segment;
  }
  opening = opening.trim();
  return opening.length <= LONG ? opening : `${opening.slice(0, LONG).replace(/\s+\S*$/, '')}…`;
}
