import { drawCard } from './card.js';
import { mediaUrl, uploadMedia } from './api.js';

const MAX_FILES = 4;
const MAX_SIZE = 50 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime'];

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};

// These names mark images this app made, so it never replaces one the user attached.
const CARD_NAME = 'created-from-post.png';
const PICTURE_NAME = 'drawn-for-post.png';
export const isTextCard = (media) => media.name === CARD_NAME;
export const isCreated = (media) => isTextCard(media) || media.name === PICTURE_NAME;

// Draws and saves an image from a post's opening words. Null when there are no words to use.
export async function createImage(text) {
  const image = await drawCard(text);
  return image && uploadMedia(image, CARD_NAME);
}

function preview(media) {
  if (media.type.startsWith('video/')) {
    return make('video', { src: mediaUrl(media.id), controls: true, preload: 'metadata', title: media.name });
  }
  const image = make('img', { src: mediaUrl(media.id), alt: media.name, loading: 'lazy' });
  return make('a', { href: mediaUrl(media.id), target: '_blank', title: 'Open full size' }, image);
}

// Browsers can only copy still images. GIFs would lose their animation, so those are download-only.
export function showMedia(media) {
  const actions = make('div', { className: 'media-actions' });
  if (media.type.startsWith('image/') && media.type !== 'image/gif') {
    const button = make('button', { type: 'button', textContent: 'Copy image' });
    button.dataset.act = 'copy-image';
    button.dataset.media = media.id;
    actions.append(button);
  }
  actions.append(make('a', { href: `${mediaUrl(media.id)}&download=${encodeURIComponent(media.name)}`, download: media.name, textContent: 'Download' }));
  return make('li', {}, preview(media), actions);
}

async function toPng(id) {
  const response = await fetch(mediaUrl(id));
  if (!response.ok) throw new Error('missing');
  const blob = await response.blob();
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = make('canvas', { width: bitmap.width, height: bitmap.height });
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return new Promise((done, fail) => canvas.toBlob((png) => (png ? done(png) : fail(new Error('convert'))), 'image/png'));
}

export async function copyImage(id) {
  try {
    // The conversion is passed as a promise so the click still counts as permission to copy.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(id) })]);
  } catch {
    throw new Error('Couldn’t copy that image. Download it and add it to X instead.');
  }
}

export function createAttachments(root, form, { media = [], onChange }) {
  root.append(document.querySelector('#attach').content.cloneNode(true));
  const list = root.querySelector('.media');
  const button = root.querySelector('button');
  const input = root.querySelector('input');
  const problem = root.querySelector('.attach-problem');
  // Each entry is a saved file, or { uploading: name } while it is on its way.
  let entries = [...media];

  const remove = (entry) => {
    entries = entries.filter((item) => item !== entry);
    draw();
    onChange();
  };

  function draw() {
    list.replaceChildren(...entries.map((entry) => {
      if (entry.uploading) return make('li', {}, make('div', { className: 'uploading', textContent: 'Uploading…', title: entry.uploading }));
      const button = make('button', { type: 'button', textContent: 'Remove', onclick: () => remove(entry) });
      button.setAttribute('aria-label', `Remove ${entry.name}`);
      const item = make('li', {}, preview(entry), make('div', { className: 'media-actions' }, button));
      // A draft can outlive its file; drop it rather than fail on submit.
      item.querySelector('img, video').addEventListener('error', () => {
        problem.textContent = `${entry.name} can’t be previewed. Remove it and attach it again if it’s missing.`;
        problem.hidden = false;
      });
      return item;
    }));
    button.disabled = entries.length >= MAX_FILES;
  }

  async function upload(file) {
    const entry = { uploading: file.name };
    entries.push(entry);
    draw();
    onChange();
    try {
      const saved = await uploadMedia(file, file.name);
      entries = entries.map((item) => (item === entry ? saved : item));
      draw();
      onChange();
    } catch (error) {
      problem.textContent = `Couldn’t attach ${file.name}. ${error.message}`;
      problem.hidden = false;
      remove(entry);
    }
  }

  function add(files) {
    const issues = [];
    for (const file of files) {
      if (!TYPES.includes(file.type)) issues.push(`${file.name} isn’t a JPG, PNG, WebP, GIF, MP4 or MOV file.`);
      else if (file.size > MAX_SIZE) issues.push(`${file.name} is larger than 50 MB.`);
      else if (entries.length >= MAX_FILES) issues.push(`${file.name} wasn’t added. X allows up to ${MAX_FILES} files per post.`);
      else upload(file);
    }
    problem.textContent = issues.join(' ');
    problem.hidden = !issues.length;
  }

  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    add([...input.files]);
    input.value = '';
  });
  form.addEventListener('paste', (event) => {
    // Some apps put a picture of the text on the clipboard too; prefer the text.
    if (!event.clipboardData.files.length || event.clipboardData.types.includes('text/plain')) return;
    event.preventDefault();
    add([...event.clipboardData.files]);
  });
  form.addEventListener('dragover', (event) => form.classList.toggle('dropping', event.dataTransfer.types.includes('Files')));
  form.addEventListener('dragleave', (event) => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('dropping');
  });
  form.addEventListener('drop', (event) => {
    form.classList.remove('dropping');
    if (event.dataTransfer.files.length) add([...event.dataTransfer.files]);
  });
  draw();

  return {
    busy: () => entries.some((entry) => entry.uploading),
    media: () => entries.filter((entry) => !entry.uploading),
    ids: () => entries.filter((entry) => !entry.uploading).map((entry) => entry.id),
    clear() {
      entries = [];
      problem.hidden = true;
      draw();
    },
  };
}
