// The Posts view: a list of short texts the laptop writes on a timer. They can be saved or deleted here.
// The Saved view is the same list with only the saved ones (`kept` in the data).
import { countChars, LIMIT } from './count.js';
import { openOnX } from './x-links.js';

const $ = (id) => document.getElementById(id);
const make = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text }, props);
const day = (at) => {
  const date = new Date(at); const start = new Date(); start.setHours(0, 0, 0, 0);
  if (date >= start) return 'Today';
  if (date >= new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1)) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
};

const forX = (post) => [post.text, (post.hashtags ?? []).map((h) => `#${h}`).join(' ')].filter(Boolean).join('\n\n');

export function startPosts({ call, json, locked }) {
  let shown = []; let more = false; let kept = false; let info; let timer; let live = false; let turn = 0; let drawn;

  function status(words) {
    $('pause').textContent = info?.paused ? 'Resume' : 'Pause';
    $('write-one').disabled = !info || info.writing;
    if (words) { $('status').textContent = words; return; }
    if (!info) { $('status').textContent = 'Loading…'; return; }
    if (kept) { $('status').textContent = info.total === 1 ? '1 saved post' : `${info.total} saved posts`; return; }
    const minutes = Math.ceil((info.next - Date.now()) / 60_000);
    $('status').textContent = info.writing ? 'Writing one now. It can take a few minutes.' : info.paused ? 'Paused' : minutes > 0 ? `Next one in ${minutes} min` : 'Next one soon';
  }
  const gone = (post) => { shown = shown.filter((p) => p !== post); if (info) info.total -= 1; status(); };
  function card(post) {
    const article = make('article', '');
    const foot = make('footer', '');
    const time = new Date(post.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const keep = make('button', post.kept ? 'Saved' : 'Save', { title: post.kept ? 'Take it out of Saved' : 'Add it to Saved' }); keep.setAttribute('aria-pressed', String(post.kept));
    const drop = make('button', 'Delete'); let armed = false;
    keep.onclick = () => change(foot, { do: 'keep', id: post.id, on: !post.kept }, () => { post.kept = !post.kept; if (kept && !post.kept) gone(post); });
    drop.onclick = () => {
      if (!armed) { armed = true; drop.textContent = 'Tap again'; setTimeout(() => { armed = false; drop.textContent = 'Delete'; }, 4000); return; }
      change(foot, { do: 'delete', id: post.id }, () => gone(post));
    };
    const fix = make('button', post.polishing ? 'Polishing…' : post.original ? 'Undo polish' : 'Polish', { title: post.original ? 'Go back to the original' : 'Fix grammar and punctuation, and add hashtags if they fit', disabled: Boolean(post.polishing) });
    fix.onclick = () => change(foot, { do: post.original ? 'unpolish' : 'polish', id: post.id }, () => { if (!post.original) post.polishing = true; else { post.text = post.original; delete post.original; delete post.hashtags; } }, true);
    const share = make('button', 'Post on X', { className: 'share', disabled: Boolean(post.polishing) });
    share.onclick = () => { const text = forX(post); openOnX('tweet', { text }, text); };
    const size = countChars(forX(post));
    foot.append(make('small', `${time} · ${post.subject}${size > LIMIT ? ` · ${size} of ${LIMIT} characters` : ''}`), share, fix, keep, drop);
    article.append(make('p', post.text));
    if (post.hashtags?.length) article.append(make('p', post.hashtags.map((h) => `#${h}`).join(' '), { className: 'tags' }));
    if (post.error) article.append(make('p', post.error, { className: 'wrong' }));
    article.append(foot);
    return article;
  }
  function draw() {
    const now = JSON.stringify([kept, new Date().toDateString(), shown.map((p) => [p.id, p.kept, p.text, p.hashtags, p.polishing, p.error])]);
    $('more').hidden = !more;
    if (now === drawn) return;
    drawn = now;
    const parts = []; let last;
    for (const post of shown) {
      const title = day(post.at);
      if (title !== last) { parts.push(make('h2', title)); last = title; }
      parts.push(card(post));
    }
    if (!shown.length) parts.push(make('p', kept ? 'Nothing saved yet. Tap Save on a post you like.' : 'No posts yet. Tap Write one, or wait for the next.', { className: 'empty' }));
    $('feed').replaceChildren(...parts);
  }
  const failed = (error) => { if (error.status === 401) { close(); locked(); } else status(error.message); };
  async function change(foot, body, apply, look = false) {
    turn += 1; // an answer already on its way would undo this
    for (const b of foot.querySelectorAll('button')) b.disabled = true;
    try { await call('post', body); apply(); drawn = ''; draw(); if (look) { clearTimeout(timer); timer = setTimeout(update, 2500); } } catch (error) { for (const b of foot.querySelectorAll('button')) b.disabled = false; failed(error); }
  }
  async function update() {
    clearTimeout(timer);
    const mine = turn += 1;
    try {
      const got = await json('posts', { kept });
      if (mine === turn && live) {
        info = got;
        // Older posts already on screen stay there when a new one arrives.
        const oldest = got.posts.at(-1); const rest = oldest ? shown.findIndex((p) => p.id === oldest.id) : -1;
        const older = rest >= 0 ? shown.slice(rest + 1) : [];
        if (!older.length) more = got.more;
        shown = [...got.posts, ...older];
        draw(); status();
      }
    } catch (error) { if (live) failed(error); }
    clearTimeout(timer);
    if (live) timer = setTimeout(update, shown.some((p) => p.polishing) ? 2500 : info?.writing ? 6000 : 30_000);
  }
  function close() { live = false; clearTimeout(timer); }
  $('more').onclick = async () => {
    $('more').disabled = true; const mine = turn += 1;
    try { const got = await json('posts', { kept, before: shown.at(-1)?.id }); if (mine === turn) { shown = [...shown, ...got.posts]; more = got.more; draw(); } } catch (error) { failed(error); }
    $('more').disabled = false;
  };
  const order = async (body) => { try { await call('post', body); await update(); } catch (error) { failed(error); } };
  $('write-one').onclick = () => { $('write-one').disabled = true; order({ do: 'write' }); };
  $('pause').onclick = () => { if (info) order({ do: 'pause', on: !info.paused }); };
  return {
    open(saved) {
      if (saved !== kept) { kept = saved; shown = []; more = false; info = undefined; drawn = undefined; $('feed').replaceChildren(); $('more').hidden = true; $('posts').scrollTop = 0; }
      live = true; status(); update();
    },
    close,
  };
}
