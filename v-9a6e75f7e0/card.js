import { headline } from './headline.js';

const WIDTH = 1600;
const HEIGHT = 900;
const MARGIN = 120;
const LEADING = 1.14;
const FAMILY = '"Schibsted Grotesk", system-ui, sans-serif';
const NIGHT = '#0B0E14';
const LIGHT = '#F3F5F8';
const YELLOW = '#F2B84B';
const SLEEPING = ['#489497', '#3B7B8C', '#32687D', '#489497', '#32687D', '#3B7B8C', '#2A536F'];
const BLOCK = { width: 85, height: 110, gap: 18 };

// Repeatable "random" numbers, so the same words always give the same picture.
function dice(text) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.codePointAt(0), 16777619);
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x6d2b79f5;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
}

// The scene from the banner: a night sky, and a row of sleeping blocks with one awake.
function drawNight(context, roll) {
  context.fillStyle = NIGHT;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#9BA2AE';
  for (let i = 0; i < 46; i++) {
    context.globalAlpha = 0.25 + roll() * 0.45;
    context.beginPath();
    context.arc(roll() * WIDTH, roll() * HEIGHT, 1.5 + roll() * 2, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;

  const count = SLEEPING.length;
  const awake = Math.floor(roll() * count);
  const unit = BLOCK.width / 34; // the banner's blocks are 34 wide
  for (let i = 0; i < count; i++) {
    const x = WIDTH - MARGIN - (count - i) * (BLOCK.width + BLOCK.gap) + BLOCK.gap;
    const y = HEIGHT - MARGIN - BLOCK.height + 20;
    context.fillStyle = i === awake ? YELLOW : SLEEPING[i];
    context.beginPath();
    context.roundRect(x, y, BLOCK.width, BLOCK.height, 5 * unit);
    context.fill();
    context.fillStyle = context.strokeStyle = NIGHT;
    context.lineWidth = 1.7 * unit;
    context.lineCap = 'round';
    for (const eye of [11, 23]) {
      context.beginPath();
      if (i === awake) context.arc(x + eye * unit, y + 20 * unit, 3 * unit, 0, Math.PI * 2);
      else {
        context.moveTo(x + (eye - 4.2) * unit, y + 18.6 * unit);
        context.quadraticCurveTo(x + eye * unit, y + 23.2 * unit, x + (eye + 4.2) * unit, y + 18.6 * unit);
      }
      if (i === awake) context.fill();
      else context.stroke();
    }
  }
}

function wrap(context, text, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (context.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      // Break a word only when it cannot fit on a line by itself.
      for (const char of word) {
        if (line && context.measureText(line + char).width > width) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Returns a PNG of the post's opening words, or null if there are no words to show.
export async function drawCard(postText) {
  const text = headline(postText);
  if (!text) return null;
  await document.fonts.load(`700 100px ${FAMILY}`, text);

  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
  const context = canvas.getContext('2d');
  const maxWidth = WIDTH - MARGIN * 2;
  const maxHeight = HEIGHT - MARGIN * 2 - BLOCK.height - 30;

  // Uses the largest size, from 180 down to the smallest given, where everything fits.
  let size;
  let lines;
  const fit = (smallest, accept) => {
    for (size = 180; size >= smallest; size -= 4) {
      context.font = `700 ${size}px ${FAMILY}`;
      context.letterSpacing = `${-size * 0.02}px`;
      lines = wrap(context, text, maxWidth);
      if (lines.length * size * LEADING <= maxHeight && accept()) return true;
    }
    return false;
  };
  const wholeWords = () => text.split(/\s+/).every((word) => context.measureText(word).width <= maxWidth);
  // Lists read best with each item on one line, as long as the text stays large enough.
  const rows = text.split('\n').length;
  if (!(rows > 1 && fit(56, () => lines.length === rows)) && !fit(40, wholeWords)) fit(40, () => true);

  // Narrow the column while the line count holds, so no word is left alone on the last line.
  let low = maxWidth / 2;
  let high = maxWidth;
  while (high - low > 4) {
    const middle = (low + high) / 2;
    if (wrap(context, text, middle).length > lines.length) low = middle;
    else high = middle;
  }
  lines = wrap(context, text, high);

  drawNight(context, dice(text));
  context.fillStyle = LIGHT;
  context.textBaseline = 'alphabetic';
  const top = MARGIN - size * 0.1;
  lines.forEach((line, index) => context.fillText(line, MARGIN, top + (index + 0.82) * size * LEADING));

  return new Promise((done, fail) => {
    canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('Couldn’t create the image.'))), 'image/png');
  });
}
