// The Replies screen. Its other parts are features/replies.js on the laptop and supabase/replies.sql.
import { call, from, laptopSeen } from './api.js';
import { countChars, LIMIT } from './count.js';
import { enter } from './sign-in.js';
import { createTone, lastTone, rememberTone } from './tone.js';
import { linkedPost, openOnX } from './x-links.js';

const $ = (selector, root = document) => root.querySelector(selector);
const copyOf = (id) => $(id).content.cloneNode(true).firstElementChild;
const PAGE = 30;
const PASTE = 'Paste post link';

const link = $('#link');
const take = $('#take');
const cards = new Map(); // id: { json, element }. A card is only rebuilt when its data changes.
const reopened = new Set(); // posts where a reply was chosen, but all of them are showing again
let showing = 'open';
let postedCount = PAGE;
let offline = false; // whether the laptop that writes is away
let adding = false;
let pollTimer;
let toastTimer;
let pasteTimer;

// Runs an action and shows any failure instead of losing it silently.
async function attempt(action) {
  try {
    await action();
    $('#problem').hidden = true;
  } catch (error) {
    $('#problem').textContent = error.message;
    $('#problem').hidden = false;
  }
}

function say(message, label, action) {
  const toast = $('#toast');
  const button = $('button', toast);
  clearTimeout(toastTimer);
  $('span', toast).textContent = message;
  button.hidden = !label;
  button.textContent = label ?? '';
  button.onclick = () => {
    toast.classList.remove('show');
    attempt(action);
  };
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 8000);
}

// A different goal each day between 10 and 20, the same all day on every device.
function dailyGoal(date) {
  const day = date.getFullYear() * 372 + date.getMonth() * 31 + date.getDate();
  return 10 + ((Math.imul(day ^ 0x5bd1e995, 2654435761) >>> 7) % 11);
}

function showToday(done) {
  const goal = dailyGoal(new Date());
  $('#today').replaceChildren(Object.assign(document.createElement('b'), { textContent: done }),
    done < goal ? ` of ${goal} posted today` : ` posted today. Goal of ${goal} reached.`);
  $('#blocks').replaceChildren(...Array.from({ length: goal }, (_, i) =>
    Object.assign(document.createElement('i'), { className: i < done ? 'awake' : '' })));
}

const postUrl = ({ handle, x_id: id }) => `https://x.com/${handle || 'i'}/status/${id}`;

async function setReply(id, status, chosen = null) {
  await call('set_reply', { reply: id, new_status: status, new_chosen: chosen });
  await load();
}

// X's own numbers never include reposts, so the Results tab counts the ones opened from here.
// X doesn't say whether it was confirmed there. Without the Results tables, nothing is counted.
async function countRepost(id) {
  try {
    if ((await from('reposts', (table) => table.select('id').eq('x_id', id))).length) return;
    await from('reposts', (table) => table.insert({ x_id: id }));
  } catch { return; }
  say('Counted as a repost.', 'Undo', () => from('reposts', (table) => table.delete().eq('x_id', id)));
}

function buildReply(reply, version) {
  const item = copyOf('#reply');
  const length = countChars(version.text);
  const pick = () => {
    reopened.delete(reply.id);
    return setReply(reply.id, 'open', version.text);
  };
  $('.kind', item).textContent = version.kind;
  $('.text', item).textContent = version.text;
  $('.over', item).hidden = length <= LIMIT;
  $('.over', item).textContent = `${length} characters, over ${LIMIT}`;
  $('.use', item).addEventListener('click', () => {
    openOnX('tweet', { in_reply_to: reply.x_id, text: version.text }, version.text);
    say('Check that X says “Replying to” before you post.');
    attempt(pick);
  });
  $('.copy', item).addEventListener('click', () => attempt(async () => {
    await navigator.clipboard.writeText(version.text);
    say('Reply copied.');
    await pick();
  }));
  return item;
}

function buildCard(reply) {
  const card = copyOf('#card');
  const { versions = [], error } = reply.draft;
  const busy = reply.state === 'writing';
  $('.who', card).href = postUrl(reply);
  $('.who b', card).textContent = reply.author || 'Post on X';
  $('.who span', card).textContent = reply.handle && `@${reply.handle}`;

  const words = $('.words', card);
  words.textContent = reply.post;
  words.hidden = !reply.post;
  if (reply.post.length > 320 || reply.post.split('\n').length > 7) {
    const whole = $('.whole', card);
    words.classList.add('short');
    whole.hidden = false;
    whole.addEventListener('click', () => {
      whole.textContent = words.classList.toggle('short') ? 'Show all' : 'Show less';
    });
  }
  $('.take', card).textContent = `Your take: ${reply.take}`;
  $('.take', card).hidden = !reply.take;

  const state = $('.state', card);
  state.hidden = reply.state === 'ready';
  state.classList.toggle('failed', !busy);
  if (!busy) state.textContent = error;
  else state.textContent = offline ? 'Saved. Replies will be written when your laptop is back.' : 'Reading the post and writing 3 replies…';
  card.classList.toggle('busy', busy && !offline);

  // Once a reply has been opened in X, only that one stays, with the question that matters next.
  const chosen = !busy && !reopened.has(reply.id) && versions.find((version) => version.text === reply.chosen);
  $('.replies', card).append(...(busy ? [] : chosen ? [chosen] : versions).map((version) => buildReply(reply, version)));
  $('.sent', card).hidden = !chosen;
  $('.tools .done', card).hidden = Boolean(chosen);
  $('.others', card).addEventListener('click', () => {
    reopened.add(reply.id);
    attempt(load);
  });

  const form = $('.again', card);
  const rewrite = $('.rewrite', card);
  const unreadable = !reply.post && !busy;
  rewrite.hidden = busy || unreadable;
  form.hidden = !unreadable;
  $('.post-slot', form).hidden = !unreadable;
  if (unreadable) $('[type=submit]', form).textContent = 'Try again';
  rewrite.addEventListener('click', () => {
    form.hidden = !form.hidden;
    rewrite.setAttribute('aria-expanded', !form.hidden);
  });
  const newTone = createTone($('.tone-slot', form), reply.draft.tone ?? '');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    attempt(async () => {
      await call('rewrite_reply', {
        reply: reply.id, note: $('.note', form).value, tone: newTone.value, new_post: $('.post-slot textarea', form).value || null,
      });
      await load();
    });
  });

  for (const button of card.querySelectorAll('.done')) {
    button.addEventListener('click', () => attempt(async () => {
      await setReply(reply.id, 'done');
      say('Moved to Posted.', 'Undo', () => setReply(reply.id, 'open'));
    }));
  }
  $('.repost', card).addEventListener('click', () => {
    openOnX('retweet', { tweet_id: reply.x_id });
    countRepost(reply.x_id);
  });
  $('.delete', card).addEventListener('click', () => attempt(async () => {
    await setReply(reply.id, 'trashed');
    say('Deleted.', 'Undo', () => setReply(reply.id, 'open'));
  }));
  return card;
}

function showLaptop(seen) {
  offline = !seen || Date.now() - seen > 3 * 60 * 1000;
  $('#laptop').hidden = !offline;
  $('#laptop').textContent = `Your laptop ${seen ? 'is offline' : 'hasn’t connected yet'}. You can still add posts, and their replies will be written once it’s back.`;
}

async function load() {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const [rows, seen] = await Promise.all([
    from('replies', (table) => table.select('id, x_id, status, state, post, author, handle, take, draft, chosen')
      .or(`status.eq.open,and(status.eq.done,done_at.gte.${midnight})`).order('id', { ascending: false })),
    laptopSeen(),
  ]);
  showLaptop(seen);
  const open = rows.filter((row) => row.status === 'open');
  const elements = open.map((reply) => {
    const json = JSON.stringify([reply, offline, reopened.has(reply.id)]);
    if (cards.get(reply.id)?.json !== json) cards.set(reply.id, { json, element: buildCard(reply) });
    return cards.get(reply.id).element;
  });
  // Leaving unchanged cards in place keeps whatever is being typed in them.
  const list = $('#list');
  if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements);
  showToday(rows.length - open.length);
  $('#empty').hidden = open.length > 0;
  $('#waiting').textContent = open.length || '';
  if (showing === 'posted') await loadPosted();
  clearTimeout(pollTimer);
  if (open.some((reply) => reply.state === 'writing')) pollTimer = setTimeout(poll, 3000);
}

function poll() {
  if (document.hidden) pollTimer = setTimeout(poll, 3000);
  else load().catch(() => { pollTimer = setTimeout(poll, 5000); });
}

function buildPosted(reply) {
  const card = copyOf('#posted');
  $('.when', card).textContent = new Date(reply.done_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  $('.text', card).textContent = reply.chosen ?? 'You marked this as done without picking one of the replies.';
  $('.text', card).classList.toggle('none', !reply.chosen);
  $('.to', card).textContent = `To ${reply.handle ? `@${reply.handle}` : 'a post'}: ${reply.post || 'text not saved'}`;
  $('a', card).href = postUrl(reply);
  $('.copy', card).hidden = !reply.chosen;
  $('.copy', card).addEventListener('click', () => attempt(async () => {
    await navigator.clipboard.writeText(reply.chosen);
    say('Reply copied.');
  }));
  $('.reopen', card).addEventListener('click', () => attempt(async () => {
    await setReply(reply.id, 'open');
    say('Moved back to To do.', 'Undo', () => setReply(reply.id, 'done'));
  }));
  return card;
}

async function loadPosted() {
  // One more than needed, to know whether there are older ones.
  const rows = await from('replies', (table) => table.select('id, x_id, post, handle, chosen, done_at')
    .eq('status', 'done').order('done_at', { ascending: false }).limit(postedCount + 1));
  $('#posted-list').replaceChildren(...rows.slice(0, postedCount).map(buildPosted));
  $('#posted-more').hidden = rows.length <= postedCount;
  $('#posted-empty').hidden = rows.length > 0;
}

function show(name) {
  showing = name;
  $('#view-open').hidden = name !== 'open';
  $('#view-posted').hidden = name !== 'posted';
  for (const button of document.querySelectorAll('[data-show]')) button.setAttribute('aria-pressed', button.dataset.show === name);
}

// Starts writing straight away: pasting is the only step. Returns whether the post was added.
async function add(text) {
  if (adding) return;
  const post = linkedPost(text);
  if (!post) throw new Error('What you copied isn’t a link to a post. In X, tap Share on the post, then Copy link.');
  const paste = $('#paste');
  adding = paste.disabled = true;
  clearTimeout(pasteTimer);
  paste.classList.add('pasted');
  paste.textContent = `✓ Pasted ${post.handle ? `@${post.handle}’s post` : 'the link'}`;
  let wait = 2500;
  try {
    await call('add_reply', { link: text.trim(), take: take.value, tone: lastTone() });
    take.value = link.value = '';
    $('#options').open = false;
    $('#by-hand').hidden = true;
    show('open');
    await load();
    scrollTo({ top: 0 });
  } catch (error) {
    wait = 0;
    throw error;
  } finally {
    adding = paste.disabled = false;
    pasteTimer = setTimeout(() => {
      paste.classList.remove('pasted');
      paste.textContent = PASTE;
    }, wait);
  }
}

$('#paste').addEventListener('click', () => attempt(async () => {
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    $('#by-hand').hidden = false; // the only case where the box is needed
    throw new Error('Nothing was pasted. Tap the button again, or press and hold the box to paste there.');
  }
  await add(text);
}));
// Ctrl+V, or the phone's own Paste, anywhere on the page. This way the browser never asks to confirm.
document.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text') ?? '';
  const typing = event.target.closest?.('input, textarea');
  if (typing && typing !== link) return;
  if (typing && !linkedPost(text)) return; // part of a link, to be finished by hand
  event.preventDefault();
  attempt(() => add(text));
});
$('#by-hand').addEventListener('submit', (event) => {
  event.preventDefault();
  attempt(() => add(link.value));
});

for (const button of document.querySelectorAll('[data-show]')) {
  button.addEventListener('click', () => {
    show(button.dataset.show);
    attempt(load);
  });
}
$('#posted-more').addEventListener('click', () => {
  postedCount += PAGE;
  attempt(loadPosted);
});

createTone($('#options .tone-slot'), lastTone(), (value) => {
  rememberTone(value);
  $('#tone-now').textContent = value.trim() ? `Tone: ${value.trim()}` : 'Tone and your take';
});

// How to send a post here from X's share list. A computer has Ctrl+V instead.
const device = /android/i.test(navigator.userAgent) ? 'android'
  : /iphone|ipad/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iphone' : null;
$('#skip-pasting').hidden = !device;
for (const steps of document.querySelectorAll('[data-for]')) steps.hidden = steps.dataset.for !== device;
$('#share-address').textContent = `${location.origin}${location.pathname}?url=`;

show('open');
await enter(async () => {
  // A link shared from X is in the address. It is taken out first, so reloading doesn't add it again.
  const shared = [...new URLSearchParams(location.search).values()].find(linkedPost);
  if (location.search) history.replaceState(null, '', location.pathname);
  await attempt(load);
  $('#opening').hidden = true;
  $('#screen').hidden = false;
  if (shared) attempt(() => add(shared));
  // Pick up changes from other devices.
  const refresh = () => load().catch(() => {});
  window.addEventListener('focus', refresh);
  setInterval(() => { if (!document.hidden) refresh(); }, 60_000);
});
