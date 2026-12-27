// The Replies tab. Its other parts are features/replies.js on the laptop and supabase/replies.sql.
import { call, from } from '../api.js';
import { addStyles } from '../plugins.js';
import { createTone, lastTone, rememberTone } from '../tone.js';
import { openOnX } from '../x-links.js';

const PANEL = `
<div class="views" role="group" aria-label="Show replies">
  <button type="button" data-show="open">To do</button>
  <button type="button" data-show="posted">Posted</button>
</div>
<div class="view-open">
<form class="card" id="add-reply">
  <label for="reply-link">Link to a post on X</label>
  <div class="link-row">
    <input id="reply-link" type="text" inputmode="url" autocomplete="off" autocapitalize="none" placeholder="https://x.com/…" required>
    <button type="button" id="paste-link">Paste</button>
  </div>
  <label for="reply-take">Your take <span class="optional">(optional)</span></label>
  <textarea id="reply-take" rows="2" maxlength="1000" placeholder="What you think, or something you’ve been through"></textarea>
  <div class="tone-slot"></div>
  <button class="primary" type="submit">Write replies</button>
</form>
<p id="reply-count"></p>
<ol id="reply-list"></ol>
<p id="reply-empty" hidden>No posts waiting. In X, tap Share on a post, copy its link and paste it above.</p>
</div>
<div class="view-posted" hidden>
  <ol id="posted-list"></ol>
  <button type="button" id="posted-more" hidden>Show older replies</button>
  <p id="posted-empty" hidden>No posted replies yet. After you post one on X, tap “I posted it” and it’s kept here.</p>
</div>`;

const POSTED = `
<li class="card">
  <p class="flag"></p>
  <p class="text"></p>
  <p class="source"></p>
  <div class="foot">
    <a class="open" target="_blank" rel="noopener">Open post</a>
    <button type="button" class="quiet copy-reply">Copy reply</button>
    <button type="button" class="quiet reopen">Back to To do</button>
  </div>
</li>`;

const CARD = `
<li class="card">
  <p class="flag"></p>
  <blockquote></blockquote>
  <p class="source"></p>
  <p class="state"></p>
  <ol class="versions"></ol>
  <form class="again">
    <div class="post-slot"><label>The post’s text <textarea rows="3" maxlength="5000"></textarea></label></div>
    <div class="tone-slot"></div>
    <label>Anything to change? <span class="optional">(optional)</span>
      <input type="text" class="note" maxlength="500" placeholder="Shorter, disagree more, mention indexes…"></label>
    <div class="foot"><button type="submit">Write 3 new replies</button></div>
  </form>
  <div class="foot">
    <button type="button" class="done">Mark done</button>
    <button type="button" class="quiet repost">Repost</button>
    <a class="open" target="_blank" rel="noopener">Open post</a>
    <button type="button" class="quiet delete">Delete</button>
  </div>
</li>`;

const VERSION = `
<li>
  <p class="flag"></p>
  <p class="text"></p>
  <div class="foot">
    <button type="button" class="use">Reply on X</button>
    <button type="button" class="quiet copy-reply">Copy</button>
    <span class="count"></span>
  </div>
</li>`;

// Only used with the fixed markup above. Everything that comes from a post is added as plain text.
function build(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  return template.content;
}

// A different goal each day between 10 and 20, the same all day on every device.
export function dailyGoal(date) {
  const day = date.getFullYear() * 372 + date.getMonth() * 31 + date.getDate();
  return 10 + ((Math.imul(day ^ 0x5bd1e995, 2654435761) >>> 7) % 11);
}

export function install(app) {
  addStyles(new URL('./replies.css', import.meta.url));
  const panel = document.createElement('section');
  panel.id = 'replies';
  panel.append(build(PANEL));
  const $ = (selector, root = panel) => root.querySelector(selector);
  const setTally = app.addPanel({ name: 'replies', label: 'Replies', element: panel, before: 'idea' });

  const link = $('#reply-link');
  const take = $('#reply-take');
  const tone = createTone($('#add-reply .tone-slot'), lastTone());
  const cards = new Map(); // id: { json, element }. A card is only rebuilt when its data changes.
  const PAGE = 30;
  let showing = 'open';
  let postedCount = PAGE;
  let timer;

  const setReply = async (id, status, chosen = null) => {
    await call('set_reply', { reply: id, new_status: status, new_chosen: chosen });
    await load();
  };

  function buildCard(reply) {
    const card = build(CARD).firstElementChild;
    const { versions = [], error } = reply.draft;
    const busy = reply.state === 'writing';
    const url = `https://x.com/${reply.handle || 'i'}/status/${reply.x_id}`;
    $('.flag', card).textContent = reply.author ? `${reply.author} @${reply.handle}` : 'Post on X';
    $('blockquote', card).textContent = reply.post;
    $('blockquote', card).hidden = !reply.post;
    $('.source', card).textContent = `Your take: ${reply.take}`;
    $('.source', card).hidden = !reply.take;
    $('.open', card).href = url;

    const state = $('.state', card);
    state.hidden = reply.state === 'ready';
    state.classList.toggle('failed', !busy);
    if (!busy) state.textContent = error;
    else state.textContent = app.isOffline() ? 'Saved. Replies will be written when your laptop is back.' : 'Reading the post and writing 3 replies…';

    $('.versions', card).append(...(busy ? [] : versions).map((version) => {
      const item = build(VERSION).firstElementChild;
      const chosen = version.text === reply.chosen;
      $('.flag', item).textContent = chosen ? `${version.kind} · opened in X` : version.kind;
      $('.text', item).textContent = version.text;
      app.showCount($('.count', item), version.text);
      $('.use', item).addEventListener('click', () => {
        openOnX('tweet', { in_reply_to: reply.x_id, text: version.text }, version.text);
        app.say('Check that X says “Replying to” before you post.');
        app.attempt(() => setReply(reply.id, 'open', version.text));
      });
      $('.copy-reply', item).addEventListener('click', () => app.attempt(async () => {
        await navigator.clipboard.writeText(version.text);
        app.say('Reply copied.');
        await setReply(reply.id, 'open', version.text);
      }));
      return item;
    }));

    const form = $('.again', card);
    form.hidden = busy;
    const unreadable = !reply.post;
    $('.post-slot', form).hidden = !unreadable;
    if (unreadable) $('[type=submit]', form).textContent = 'Try again';
    const newTone = createTone($('.tone-slot', form), reply.draft.tone ?? '');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      app.attempt(async () => {
        await call('rewrite_reply', {
          reply: reply.id, note: $('.note', form).value, tone: newTone.value, new_post: $('.post-slot textarea', form).value || null,
        });
        await load();
      });
    });

    if (reply.chosen) {
      $('.done', card).textContent = 'I posted it';
      $('.done', card).classList.add('primary');
    }
    $('.done', card).addEventListener('click', () => app.attempt(async () => {
      await setReply(reply.id, 'done');
      app.say('Moved to Posted.', 'Undo', () => setReply(reply.id, 'open'));
    }));
    $('.repost', card).addEventListener('click', () => openOnX('retweet', { tweet_id: reply.x_id }));
    $('.delete', card).addEventListener('click', () => app.attempt(async () => {
      await setReply(reply.id, 'trashed');
      app.say('Deleted.', 'Undo', () => setReply(reply.id, 'open'));
    }));
    return card;
  }

  async function load() {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const rows = await from('replies', (table) =>
      table.select('id, x_id, status, state, post, author, handle, take, draft, chosen')
        .or(`status.eq.open,and(status.eq.done,done_at.gte.${midnight})`).order('id', { ascending: false }));
    const open = rows.filter((row) => row.status === 'open');
    const elements = open.map((reply) => {
      const json = JSON.stringify([reply, app.isOffline()]);
      if (cards.get(reply.id)?.json !== json) cards.set(reply.id, { json, element: buildCard(reply) });
      return cards.get(reply.id).element;
    });
    // Leaving unchanged cards in place keeps whatever is being typed in them.
    const list = $('#reply-list');
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements);
    const done = rows.length - open.length;
    const goal = dailyGoal(now);
    $('#reply-count').textContent = `${done} ${done === 1 ? 'reply' : 'replies'} posted today. ${
      done < goal ? `Your goal is ${goal}, but there’s no limit.` : `That’s your goal of ${goal} reached.`}`;
    $('#reply-empty').hidden = open.length > 0;
    setTally(open.length);
    if (showing === 'posted') await loadPosted();
    clearTimeout(timer);
    if (open.some((reply) => reply.state === 'writing')) timer = setTimeout(poll, 3000);
  }

  function buildPosted(reply) {
    const card = build(POSTED).firstElementChild;
    const when = new Date(reply.done_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    $('.flag', card).textContent = when;
    $('.text', card).textContent = reply.chosen ?? 'You marked this as done without picking one of the replies.';
    $('.text', card).classList.toggle('none', !reply.chosen);
    $('.source', card).textContent = `To ${reply.handle ? `@${reply.handle}` : 'a post'}: ${reply.post || 'text not saved'}`;
    $('.open', card).href = `https://x.com/${reply.handle || 'i'}/status/${reply.x_id}`;
    $('.copy-reply', card).hidden = !reply.chosen;
    $('.copy-reply', card).addEventListener('click', () => app.attempt(async () => {
      await navigator.clipboard.writeText(reply.chosen);
      app.say('Reply copied.');
    }));
    $('.reopen', card).addEventListener('click', () => app.attempt(async () => {
      await setReply(reply.id, 'open');
      app.say('Moved back to To do.', 'Undo', () => setReply(reply.id, 'done'));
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

  function showView(name) {
    showing = name;
    $('.view-open').hidden = name !== 'open';
    $('.view-posted').hidden = name !== 'posted';
    for (const button of panel.querySelectorAll('[data-show]')) button.setAttribute('aria-pressed', button.dataset.show === name);
  }
  for (const button of panel.querySelectorAll('[data-show]')) {
    button.addEventListener('click', () => {
      showView(button.dataset.show);
      app.attempt(load);
    });
  }
  $('#posted-more').addEventListener('click', () => {
    postedCount += PAGE;
    app.attempt(loadPosted);
  });
  showView('open');

  function poll() {
    if (document.hidden) timer = setTimeout(poll, 3000);
    else load().catch(() => { timer = setTimeout(poll, 5000); });
  }

  $('#add-reply').addEventListener('submit', (event) => {
    event.preventDefault();
    const button = $('#add-reply .primary');
    button.disabled = true;
    app.attempt(async () => {
      await call('add_reply', { link: link.value, take: take.value, tone: tone.value });
      rememberTone(tone.value);
      link.value = take.value = '';
      await load();
    }).finally(() => { button.disabled = false; });
  });
  $('#paste-link').addEventListener('click', () => app.attempt(async () => {
    try {
      link.value = await navigator.clipboard.readText();
    } catch {
      link.focus();
      throw new Error('Your browser blocked pasting. Press and hold the box to paste.');
    }
  }));

  // On Android, sharing a post from X to this app opens it with the link in the address.
  const shared = new URLSearchParams(location.search);
  const sharedLink = [shared.get('url'), shared.get('text'), shared.get('title')].find((value) => /(x|twitter)\.com\//i.test(value ?? ''));
  if (sharedLink) {
    link.value = sharedLink.match(/https?:\/\/\S+/)?.[0] ?? sharedLink;
    history.replaceState(null, '', location.pathname);
    app.show('replies');
    showView('open');
  }

  app.onRefresh(load);
}
