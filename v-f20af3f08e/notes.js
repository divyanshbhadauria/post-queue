import { SUPABASE_KEY, SUPABASE_URL } from './config.js';
import { openLink } from './notes-link.js';
import { startPosts } from './notes-posts.js';

const $ = (id) => document.getElementById(id);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
// The key stays in the address, so a home-screen icon made from it works. Browsers never send this part to a server.
const given = /^#k=([\w-]{43})$/.exec(location.hash)?.[1];
if (given) store.set('notes-key', given);
const secret = given ?? store.get('notes-key');

const waiting = new Map();
let link; let online = false; let sending = false; let clearing = 0;
const AWAY = 'Can’t reach the laptop. Check that it’s on and online.';

function ready() {
  if (online) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const began = Date.now();
    const timer = setInterval(() => { if (online) { clearInterval(timer); resolve(); } else if (Date.now() - began > 15_000) { clearInterval(timer); reject(new Error(AWAY)); } }, 100);
  });
}
// Sends one request to the laptop. onText gets each piece of the answer as it arrives.
async function call(path, body = {}, onText = () => {}) {
  await ready();
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let text = ''; let status; let next = 0; let timer;
    const finish = (act, value) => { clearTimeout(timer); waiting.delete(id); act(value); };
    const patience = (ms, words) => { clearTimeout(timer); timer = setTimeout(() => finish(reject, new Error(words)), ms); };
    patience(15_000, AWAY);
    waiting.set(id, (m) => {
      if (m.n !== next || m.lost) return finish(reject, new Error('The connection dropped. Reopen the page to see the reply.'));
      next += 1;
      status = m.status ?? status;
      if (m.token) store.set('notes-token', m.token);
      if (m.text) { text += m.text; if (status === 200) onText(text); }
      if (!m.end) return patience(300_000, 'No answer. Try again.');
      if (status === 200) finish(resolve, text);
      else { let words; try { words = JSON.parse(text).error; } catch {} finish(reject, Object.assign(new Error(words ?? 'That didn’t work.'), { status })); }
    });
    link.send({ id, at: Date.now(), path, body, token: store.get('notes-token') }).catch(() => finish(reject, new Error(AWAY)));
  });
}
const json = async (path, body) => JSON.parse(await call(path, body));

const VIEWS = ['chat', 'posts', 'saved'];
const asked = new URLSearchParams(location.search);
let view = VIEWS.find((v) => asked.has(v)) ?? VIEWS.find((v) => v === store.get('notes-view')) ?? 'chat';
const posts = startPosts({ call, json, locked: () => refresh() });
function show(next) {
  view = next; store.set('notes-view', view);
  for (const name of VIEWS) $(`to-${name}`).toggleAttribute('aria-current', name === view);
  $('list').hidden = $('write').hidden = $('chat-tools').hidden = view !== 'chat';
  $('posts').hidden = view === 'chat'; $('posts-tools').hidden = view !== 'posts';
  if (view === 'chat') posts.close();
}
show(view);
$('to-chat').onclick = () => { show('chat'); if (!sending) refresh(); };
for (const name of ['posts', 'saved']) $(`to-${name}`).onclick = () => { show(name); posts.open(name === 'saved'); };
const down = () => { $('list').scrollTop = $('list').scrollHeight; };
function add(role, text) { const p = document.createElement('p'); p.className = role; p.textContent = text; $('list').append(p); down(); return p; }
function door(words, form) {
  $('chat').hidden = true; $('door').hidden = false; $('ask').textContent = words;
  $('code').hidden = document.querySelector('#door .go').hidden = !form;
}
async function load() {
  if (sending) return;
  const state = await json('state');
  if (state.open && view !== 'chat') { $('door').hidden = true; $('chat').hidden = false; return posts.open(view === 'saved'); }
  if (!state.open) return door(state.ready ? 'Enter your passcode.' : 'No passcode is set yet.', state.ready);
  const { messages, busy } = await json('history');
  if (sending) return;
  $('door').hidden = true; $('chat').hidden = false;
  $('list').replaceChildren();
  for (const m of messages) add(m.role, m.content);
  if (!messages.length) add('note', 'Nothing here yet.');
  if (busy) { add('note', 'Still typing…'); setTimeout(refresh, 4000); }
}
function refresh() {
  return load().catch((error) => { if ($('chat').hidden) door(error.message, false); });
}
$('door').onsubmit = async (e) => {
  e.preventDefault(); $('bad').textContent = '';
  try { await call('open', { code: $('code').value }); $('code').value = ''; await load(); } catch (error) { $('bad').textContent = error.message; }
};
async function say(text, shown = text) {
  if (sending) return;
  sending = true; $('send').disabled = $('push').disabled = true;
  document.querySelector('#list .note')?.remove();
  add('user', shown);
  const reply = add('assistant wait', 'typing…');
  try {
    await call('say', { text }, (all) => { reply.className = 'assistant'; reply.textContent = all.trimStart(); down(); });
  } catch (error) {
    reply.className = 'note'; reply.textContent = error.message;
    if (error.status && !$('text').value) $('text').value = text;
    if (error.status === 401) { sending = false; refresh(); }
  } finally { sending = false; $('send').disabled = $('push').disabled = false; }
}
$('write').onsubmit = (e) => { e.preventDefault(); const text = $('text').value.trim(); if (!text || sending) return; $('text').value = ''; say(text); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); $('write').requestSubmit(); } };
$('push').onclick = () => say('/push', 'i need a little push right now');
const attempt = (work) => work().catch((error) => add('note', error.message));
$('lock').onclick = () => attempt(async () => { await call('lock'); await load(); });
$('forget').onclick = () => {
  if (Date.now() - clearing > 4000) { clearing = Date.now(); $('forget').textContent = 'Tap again'; setTimeout(() => { $('forget').textContent = 'Clear'; }, 4000); return; }
  clearing = 0; $('forget').textContent = 'Clear'; attempt(async () => { await call('forget'); await load(); });
};
if (!secret) door('This device isn’t connected.', false);
else {
  link = await openLink({ url: SUPABASE_URL, apiKey: SUPABASE_KEY, secret, side: 'page', onMessage: (m) => waiting.get(m.id)?.(m), onState: (on) => { online = on; } });
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { left = Date.now(); posts.close(); return; }
    if (Date.now() - left > 20_000 && !sending) { online = false; link.renew(); refresh(); } else if (view !== 'chat' && !$('chat').hidden) posts.open(view === 'saved');
  });
  refresh();
}
