import { countChars, splitPosts, LIMIT } from './count.js';
import {
  addPosts as savePosts, getSamples, laptopSeen, linkMedia, listPosts, reorderPosts, requestPicture, rewritePost, setSamples, updatePost,
} from './api.js';
import { createAttachments, createImage, isCreated, isTextCard, showMedia, copyImage } from './media.js';
import { createTone, lastTone, rememberTone } from './tone.js';
import { installPlugins } from './plugins.js';

const $ = (selector, root = document) => root.querySelector(selector);
const list = $('#list');
const draft = $('#draft');
const planned = $('#planned');
const autoImage = $('#auto-image');
const toast = $('#toast');
const drawing = new Map(); // posts waiting for a picture, with the files they had before
const pictureNotes = new Map(); // what is typed in each new image form
const requests = new Map(); // what is typed in each rewrite form: { tone, note }

// What optional features add. See plugins.js.
const panels = new Map(); // tabs that show something other than posts: name to { element, onShow }
const cardActions = [];
const refreshers = [];

let posts = [];
let view = null; // 'idea', 'queued', 'posted' or the name of a panel. Chosen on first load
let postView = 'queued'; // the list to return to when the Posts tab is opened again
let editing = null;
let rewriting = null; // the queued post whose rewrite form is open
let picturing = null; // the post whose new image form is open
const narrow = matchMedia('(max-width: 56rem)');
let writing = false; // on a small screen, whether the writing form is showing instead of a list
let drawingText = 'Drawing an image…'; // a feature that draws differently can change this
let offline = false; // whether the laptop that writes and draws is away
let toastTimer;

// Runs an action and shows any failure instead of losing it silently.
async function attempt(action) {
  try {
    await action();
    $('#problem').hidden = true;
    return true;
  } catch (error) {
    $('#problem').textContent = error.message;
    $('#problem').hidden = false;
    return false;
  }
}

function say(message, label, action) {
  clearTimeout(toastTimer);
  $('span', toast).textContent = message;
  const button = $('button', toast);
  button.hidden = !label;
  button.textContent = label ?? '';
  button.onclick = () => {
    toast.classList.remove('show');
    attempt(action);
  };
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 8000);
}

let pollTimer;
const isWaiting = (post) => post.draft_state === 'writing' || post.picture_state === 'waiting';

function setPosts(latest) {
  posts = latest;
  for (const [id, before] of drawing) {
    const post = posts.find((item) => item.id === id);
    if (post?.picture_state === 'waiting') continue;
    drawing.delete(id);
    if (!post || post.picture_state === 'failed' || post.media.some((item) => before.includes(item.id))) continue;
    say('New image added.', 'Undo', async () => {
      await updatePost(id, { media: before });
      await load();
    });
  }
  // Check back often while something is being written or drawn.
  clearTimeout(pollTimer);
  if (posts.some(isWaiting)) pollTimer = setTimeout(poll, 3000);
}

async function load() {
  const [latest, seen] = await Promise.all([listPosts(), laptopSeen()]);
  showLaptop(seen);
  setPosts(latest);
  if (!view) {
    view = posts.some((post) => post.status === 'idea') ? 'idea' : 'queued';
    writing = view === 'queued';
  }
  render();
}

async function poll() {
  try {
    if (editing === null && !document.hidden) {
      const latest = await listPosts();
      if (JSON.stringify(latest) !== JSON.stringify(posts)) return await load();
    }
  } catch {} // the next click or refresh reports it
  pollTimer = setTimeout(poll, 3000);
}

function showLaptop(seen) {
  offline = !seen || Date.now() - seen > 3 * 60 * 1000;
  $('#laptop').hidden = !offline;
  $('#laptop').textContent = seen
    ? `Your laptop has been offline since ${formatTime(seen)}. New drafts and images will be made when it’s back. Everything else works.`
    : 'Your laptop hasn’t connected yet. Drafts and images will be made once it does.';
}

async function setStatus(id, status) {
  await updatePost(id, { status });
  await load();
}

const inView = () => {
  const shown = posts.filter((post) => post.status === view);
  if (view === 'idea') return shown.reverse(); // newest thought first
  return view === 'posted' ? shown.sort((a, b) => b.posted_at.localeCompare(a.posted_at)) : shown;
};

const formatTime = (value) =>
  new Date(value).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function showCount(element, text) {
  const count = countChars(text);
  element.textContent = `${count} / ${LIMIT}`;
  element.classList.toggle('over', count > LIMIT);
  element.title = count > LIMIT ? 'Over the limit for accounts without X Premium' : '';
}

function buildIdea(post) {
  const card = $('#idea').content.cloneNode(true).firstElementChild;
  const { versions = [], understood, error } = post.draft;
  const busy = post.draft_state === 'writing';
  const state = $('.state', card);
  card.dataset.id = post.id;
  $('.source', card).textContent = post.source;
  fillPictures(card, post);
  state.classList.toggle('failed', post.draft_state === 'failed');
  if (busy && offline) state.textContent = 'Saved. Drafts will be written when your laptop is back.';
  else if (busy) state.textContent = 'Writing 3 versions… this usually takes under half a minute.';
  else if (error) state.textContent = `Couldn’t write drafts. ${error}`;
  else state.textContent = `Understood as: ${understood}`;

  $('.versions', card).append(...versions.map((version, index) => {
    const item = $('#version').content.cloneNode(true).firstElementChild;
    $('.text', item).textContent = version.text;
    $('.use', item).dataset.index = index;
    showCount($('.count', item), version.text);
    return item;
  }));

  if (!busy) {
    const again = buildRewrite(post, post.draft.tone ?? '');
    $('[data-act=cancel-rewrite]', again).hidden = true;
    if (!versions.length) {
      $('.ask', again).textContent = 'Anything to change?';
      $('[type=submit]', again).textContent = 'Try again';
    }
    $('.again-slot', card).append(again);
  }
  return card;
}

function buildRewrite(post, tone) {
  const form = $('#again').content.cloneNode(true).firstElementChild;
  const request = requests.get(post.id) ?? { tone, note: '' };
  const note = $('[data-field=note]', form);
  const save = () => requests.set(post.id, request);
  createTone($('.tone-slot', form), request.tone, (value) => {
    request.tone = value;
    save();
  });
  note.value = request.note;
  note.addEventListener('input', () => {
    request.note = note.value;
    save();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    $('[type=submit]', form).disabled = true;
    attempt(async () => {
      await rewritePost(post.id, request);
      rememberTone(request.tone);
      requests.delete(post.id);
      rewriting = null;
      view = 'idea';
      await load();
    }).then((worked) => { if (!worked) $('[type=submit]', form).disabled = false; });
  });
  return form;
}

// Asks the laptop for a new picture. setPosts notices when it arrives.
async function newImage(id, note = '') {
  const post = posts.find((item) => item.id === id);
  await requestPicture(id, note);
  drawing.set(id, post?.media.map((item) => item.id) ?? []);
  await load();
}

// Shows a post's files, the buttons to switch between its pictures, and how drawing is going.
function fillPictures(card, post) {
  const mayDraw = ['idea', 'queued'].includes(post.status) && post.text && post.media.every(isCreated);
  const waiting = post.picture_state === 'waiting';
  $('.media', card).append(...post.media.map((media) => showMedia(media)));

  const current = post.pictures.findIndex((picture) => picture.id === post.media[0]?.id);
  $('.switch', card).hidden = !mayDraw || post.pictures.length < 2;
  $('.switch span', card).textContent = current < 0 ? `${post.pictures.length} images` : `Image ${current + 1} of ${post.pictures.length}`;
  $('[data-act=previous-image]', card).disabled = current === 0;
  $('[data-act=next-image]', card).disabled = current === post.pictures.length - 1;

  const state = $('.picture-state', card);
  state.hidden = !mayDraw || !post.picture_state;
  state.classList.toggle('failed', post.picture_state === 'failed');
  if (!waiting) state.textContent = `Couldn’t draw an image. ${post.picture_error}`;
  else state.textContent = offline ? 'An image will be drawn when your laptop is back.' : drawingText;

  const button = $('[data-act=new-image]', card);
  button.hidden = !mayDraw;
  button.disabled = waiting;
  button.setAttribute('aria-expanded', picturing === post.id);
  if (mayDraw && !waiting && picturing === post.id) $('.picture-slot', card).append(buildPictureForm(post.id));
}

function buildPictureForm(id) {
  const form = $('#picture').content.cloneNode(true).firstElementChild;
  const input = $('input', form);
  const submit = $('[type=submit]', form);
  input.value = pictureNotes.get(id) ?? '';
  input.addEventListener('input', () => pictureNotes.set(id, input.value));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit.disabled = true;
    attempt(async () => {
      await newImage(id, input.value);
      picturing = null;
      pictureNotes.delete(id);
      render();
    }).then((worked) => { if (!worked) submit.disabled = false; });
  });
  return form;
}

async function switchImage(post, step) {
  const current = post.pictures.findIndex((picture) => picture.id === post.media[0]?.id);
  // From a text image, "Previous" goes to the latest picture and "Next" to the first.
  const target = current < 0 && step < 0 ? post.pictures.at(-1) : post.pictures[current + step];
  if (!target) return;
  await updatePost(post.id, { media: [target.id] });
  await load();
}

// Moves an idea into the queue with the chosen words. It keeps the picture drawn with the
// drafts. If there is none yet, a text image stands in until one is ready.
async function approve(post, text, imageLine) {
  let media = post.media.filter((item) => !isTextCard(item));
  let failed = false;
  const needsPicture = !media.length && (autoImage.checked || post.picture_state === 'waiting');
  if (needsPicture) {
    try {
      media = [await createImage(imageLine)].filter(Boolean);
    } catch {
      failed = true;
    }
  }
  await updatePost(post.id, { text, status: 'queued', media: media.map((item) => item.id) });
  requests.delete(post.id);
  await load();
  if (needsPicture && post.picture_state !== 'waiting') await newImage(post.id);
  say(failed ? 'Added to the queue, but an image couldn’t be created.' : 'Added to the queue.', 'Edit it', () => {
    view = 'queued';
    editing = post.id;
    render();
    $('textarea', list)?.focus();
  });
}

function buildCard(post, index, total) {
  const card = $('#card').content.cloneNode(true).firstElementChild;
  const queued = post.status === 'queued';
  const isDue = queued && post.planned_for && new Date(post.planned_for) <= new Date();
  const flags = [];
  if (queued && index === 0) flags.push('Next up');
  if (queued && post.planned_for) flags.push(`${isDue ? 'Due since' : 'Planned for'} ${formatTime(post.planned_for)}`);
  if (!queued) flags.push(`Posted ${formatTime(post.posted_at)}`);

  card.dataset.id = post.id;
  card.classList.toggle('next', queued && index === 0);
  $('.flag', card).textContent = flags.join(' · ');
  $('.flag', card).classList.toggle('due', Boolean(isDue));
  $('.flag', card).hidden = !flags.length;
  $('.text', card).textContent = post.text;
  $('.text', card).hidden = $('[data-act=copy]', card).hidden = !post.text;
  fillPictures(card, post);
  showCount($('.count', card), post.text);
  $('[data-act=posted]', card).hidden = !queued;
  $('[data-act=queue]', card).hidden = queued;
  $('[data-act=edit]', card).hidden = !queued;
  $('[data-act=rewrite]', card).hidden = !queued || !post.text;
  $('[data-act=rewrite]', card).setAttribute('aria-expanded', rewriting === post.id);
  if (queued && rewriting === post.id) {
    const form = buildRewrite(post, lastTone());
    $('.ask', form).textContent = 'Anything to change?';
    $('[data-field=note]', form).placeholder = 'Shorter, funnier, different angle…';
    $('[type=submit]', form).textContent = 'Write 3 versions';
    $('.again-slot', card).append(form);
  }
  $('.order', card).hidden = !queued || total < 2;
  $('[data-act=top]', card).disabled = $('[data-act=up]', card).disabled = index === 0;
  $('[data-act=down]', card).disabled = index === total - 1;
  for (const add of cardActions) add(card, post);
  return card;
}

function buildEditor(post) {
  const card = $('#editor').content.cloneNode(true).firstElementChild;
  const text = $('textarea', card);
  const time = $('input', card);
  card.dataset.id = post.id;
  text.value = post.text;
  time.value = post.planned_for ?? '';
  const update = () => showCount($('.count', card), text.value);
  text.addEventListener('input', update);
  text.addEventListener('keydown', submitOnCtrlEnter);
  update();
  const files = createAttachments($('.attach', card), $('form', card), {
    media: post.media,
    onChange: () => { $('[type=submit]', card).disabled = files.busy(); },
  });
  $('form', card).addEventListener('submit', (event) => {
    event.preventDefault();
    if (files.busy()) return;
    attempt(async () => {
      let media = files.media();
      if (text.value.trim() !== post.text && media.some(isTextCard)) {
        const redrawn = await createImage(text.value);
        media = media.map((item) => (isTextCard(item) ? redrawn : item)).filter(Boolean);
      }
      await updatePost(post.id, { text: text.value, planned_for: time.value, media: media.map((item) => item.id) });
      editing = null;
      await load();
    });
  });
  return card;
}

function render() {
  // Rebuilding the list would drop keyboard focus, so remember where it was.
  const active = document.activeElement?.closest?.('#list [data-act], #list [data-field]');
  const focus = active && {
    id: active.closest('.card').dataset.id,
    target: active.dataset.act ? `[data-act=${active.dataset.act}]` : `[data-field=${active.dataset.field}]`,
    cursor: active.selectionStart,
  };

  $('.layout').classList.toggle('writing', writing);
  $('#show-write').setAttribute('aria-pressed', writing);
  const shown = inView();
  list.replaceChildren(...shown.map((post, i) => {
    if (post.id === editing) return buildEditor(post);
    return post.status === 'idea' ? buildIdea(post) : buildCard(post, i, shown.length);
  }));

  const onPosts = !panels.has(view);
  const formOnly = writing && narrow.matches; // the writing form covers the lists
  if (onPosts && view) postView = view;
  for (const [name, { element }] of panels) element.hidden = name !== view;
  list.hidden = $('#post-views').hidden = !onPosts;
  for (const tab of document.querySelectorAll('.tabs [data-view]')) tab.setAttribute('aria-pressed', tab.dataset.view === view && !formOnly);
  for (const button of document.querySelectorAll('#post-views [data-view]')) {
    button.setAttribute('aria-pressed', button.dataset.view === view);
    $('.tally', button).textContent = posts.filter((post) => post.status === button.dataset.view).length;
  }
  $('#show-posts').setAttribute('aria-pressed', onPosts && !formOnly);
  $('#show-posts .tally').textContent = posts.filter((post) => post.status !== 'posted').length;
  $('#empty').hidden = shown.length > 0 || !onPosts;
  $('#empty').textContent = {
    idea: 'No drafts waiting. Type a rough thought and you’ll get 3 versions to choose from.',
    queued: 'Your queue is empty. Posts you approve wait here until you’re ready to copy them.',
    posted: 'Nothing posted yet. Posts you mark as posted are kept here.',
  }[view];

  const target = focus && $(`[data-id="${focus.id}"] ${focus.target}`, list);
  target?.focus();
  if (target?.matches('[data-field]')) target.setSelectionRange(focus.cursor, focus.cursor);
}

async function move(id, act) {
  const ids = inView().map((post) => post.id);
  const from = ids.indexOf(id);
  const to = { top: 0, up: from - 1, down: from + 1 }[act];
  ids.splice(to, 0, ...ids.splice(from, 1));
  await reorderPosts(ids);
  await load();
}

async function copy(post) {
  try {
    await navigator.clipboard.writeText(post.text);
  } catch {
    throw new Error('Your browser blocked copying. Select the text and copy it yourself.');
  }
  const message = post.media.length ? 'Text copied. Add the media to your post too.' : 'Copied. Paste it into X.';
  if (post.status === 'queued') say(message, 'Mark posted', () => setStatus(post.id, 'posted'));
  else say('Copied.');
}

list.addEventListener('click', (event) => {
  const act = event.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const id = Number(event.target.closest('.card').dataset.id);
  const post = posts.find((item) => item.id === id);
  attempt(async () => {
    if (act === 'copy') await copy(post);
    else if (act === 'copy-image') {
      await copyImage(event.target.closest('[data-media]').dataset.media);
      say('Image copied. Paste it into X.');
    } else if (act === 'use') {
      const version = post.draft.versions[event.target.closest('.use').dataset.index];
      event.target.disabled = true; // a double click must not approve twice
      await approve(post, version.text, version.image_line);
    } else if (act === 'keep') await approve(post, post.text, post.text);
    else if (act === 'rewrite' || act === 'cancel-rewrite') {
      rewriting = act === 'rewrite' && rewriting !== id ? id : null;
      if (!rewriting) requests.delete(id);
      render();
      $(`[data-id="${id}"] ${rewriting ? '[data-field=tone]' : '[data-act=rewrite]'}`, list)?.focus();
    } else if (act === 'edit' || act === 'cancel') {
      editing = act === 'edit' ? id : null;
      render();
      $(act === 'edit' ? 'textarea' : `[data-id="${id}"] [data-act=edit]`, list)?.focus();
    } else if (act === 'new-image' || act === 'cancel-image') {
      picturing = act === 'new-image' && picturing !== id ? id : null;
      if (!picturing) pictureNotes.delete(id);
      render();
      $(`[data-id="${id}"] ${picturing ? '[data-field=picture]' : '[data-act=new-image]'}`, list)?.focus();
    } else if (act === 'previous-image' || act === 'next-image') await switchImage(post, act === 'next-image' ? 1 : -1);
    else if (act === 'posted') {
      await setStatus(id, 'posted');
      say('Moved to Posted.', 'Undo', () => setStatus(id, 'queued'));
    } else if (act === 'queue') {
      await setStatus(id, 'queued');
      say('Moved back to the queue.');
    } else if (act === 'delete') {
      await setStatus(id, 'trashed');
      say('Post deleted.', 'Undo', () => setStatus(id, post.status));
    } else await move(id, act);
  });
});

function show(name) {
  view = name;
  writing = false;
  editing = rewriting = picturing = null;
  render();
  panels.get(name)?.onShow?.();
}
for (const bar of [$('.tabs'), $('#post-views')]) {
  bar.addEventListener('click', (event) => {
    const button = event.target.closest('[data-view]');
    if (button) show(button.dataset.view);
  });
}
$('#show-posts').addEventListener('click', () => show(postView));

$('#show-write').addEventListener('click', () => {
  writing = true;
  render();
  draft.focus();
});
narrow.addEventListener('change', () => render());

function submitOnCtrlEnter(event) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
}

function updateComposer() {
  const parts = splitPosts(draft.value);
  const output = $('#draft-count');
  if (parts.length > 1) {
    const over = parts.filter((part) => countChars(part) > LIMIT).length;
    const files = attachments.ids().length ? ', files go with the first' : '';
    output.textContent = `${parts.length} posts${over ? `, ${over} over ${LIMIT}` : ''}${files}`;
    output.classList.toggle('over', over > 0);
  } else showCount(output, parts[0] ?? '');
  $('#write').textContent = parts.length > 1 ? `Write drafts for ${parts.length} thoughts` : 'Write drafts';
  $('#write').disabled = attachments.busy() || !parts.length;
  $('#add').textContent = parts.length > 1 ? `Add all ${parts.length} to queue as they are` : 'Add to queue as it is';
  $('#add').disabled = attachments.busy() || (!parts.length && !attachments.ids().length);
  // Keep an unfinished draft if the tab is closed by accident.
  try {
    localStorage.setItem('draft', draft.value);
    localStorage.setItem('draft-media', JSON.stringify(attachments.media()));
  } catch {}
}

draft.addEventListener('input', updateComposer);
draft.addEventListener('keydown', submitOnCtrlEnter);
$('#composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!$('#write').disabled) addPosts(true);
});
$('#add').addEventListener('click', () => addPosts(false));

function addPosts(asIdeas) {
  const media = attachments.ids();
  const parts = splitPosts(draft.value);
  const items = (parts.length ? parts : ['']).map((text, i) => ({ text, planned_for: planned.value, media: i ? [] : media, tone: tone.value, picture: autoImage.checked }));
  $('#add').disabled = $('#write').disabled = true; // a double click must not add it twice
  attempt(async () => {
    let failed = false;
    if (autoImage.checked && !asIdeas) {
      for (const item of items.filter((item) => !item.media.length)) {
        try {
          const image = await createImage(item.text);
          if (image) item.media = [image.id];
        } catch {
          failed = true; // the words matter more, so still save the post
        }
      }
    }
    await savePosts(items, asIdeas);
    draft.value = '';
    planned.value = '';
    attachments.clear();
    view = asIdeas ? 'idea' : 'queued';
    writing = false;
    await load();
    if (asIdeas) return rememberTone(tone.value);
    const added = items.length > 1 ? `Added ${items.length} posts.` : 'Added to the queue.';
    say(failed ? `${added} An image couldn’t be created.` : added);
  }).finally(updateComposer);
}

$('#voice form').addEventListener('submit', (event) => {
  event.preventDefault();
  attempt(async () => {
    await setSamples($('#samples').value);
    say('Style saved. New drafts will use it.');
  });
});
$('#voice').addEventListener('toggle', () => {
  if ($('#voice').open) attempt(async () => { $('#samples').value = await getSamples(); });
});

// Pick up changes from other tabs, and refresh what is due, without disturbing an edit.
const refresh = () => {
  const playing = [...document.querySelectorAll('#list video')].some((video) => !video.paused);
  if (editing === null && !playing) attempt(load);
  for (const update of refreshers) update().catch(() => {});
};
window.addEventListener('focus', refresh);
setInterval(() => { if (!document.hidden) refresh(); }, 60_000);

autoImage.addEventListener('change', () => {
  try { localStorage.setItem('auto-image', autoImage.checked); } catch {}
});

let savedMedia = [];
try {
  draft.value = localStorage.getItem('draft') ?? '';
  autoImage.checked = localStorage.getItem('auto-image') !== 'false';
  savedMedia = JSON.parse(localStorage.getItem('draft-media')) ?? [];
} catch {}
await linkMedia(savedMedia.map((item) => item.id)).catch(() => {});
const tone = createTone($('#draft-tone'), lastTone());
const attachments = createAttachments($('#draft-media'), $('#composer'), { media: savedMedia, onChange: updateComposer });

// A file dropped outside a form would otherwise replace this page.
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (event) => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
}

updateComposer();
const plugins = installPlugins({
  attempt,
  say,
  show,
  showCount,
  setStatus,
  isOffline: () => offline,
  // Runs now, then whenever the page checks for news.
  onRefresh(update) {
    refreshers.push(update);
    attempt(update);
  },
  setDrawingText(text) {
    drawingText = text;
  },
  addCardAction(add) {
    cardActions.push(add);
  },
  // Adds a link to another page, before the tabs.
  addLink({ label, href }) {
    $('.tabs').prepend(Object.assign(document.createElement('a'), { textContent: label, href }));
  },
  // Adds a tab. onShow runs each time it is opened. Returns a function that sets the number beside its name.
  addPanel({ name, label, element, onShow }) {
    const tally = Object.assign(document.createElement('span'), { className: 'tally' });
    const tab = Object.assign(document.createElement('button'), { type: 'button' });
    tab.dataset.view = name;
    tab.append(`${label} `, tally);
    $('.tabs').append(tab);
    element.classList.add('panel');
    element.hidden = true;
    list.before(element);
    panels.set(name, { element, onShow });
    return (count) => { tally.textContent = count; };
  },
}, $('#features'));
await Promise.all([attempt(load), plugins]);
render();
// Features may have drawn their cards before it was known that the laptop is away.
if (offline) for (const update of refreshers) update().catch(() => {});
