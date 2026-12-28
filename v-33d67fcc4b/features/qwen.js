// The Qwen tab: new posts written by a small model on a phone, from posts by other people.
// Its other parts are features/qwen/ on the phone and supabase/qwen.sql.
import { call, setSetting } from '../api.js';
import { addStyles } from '../plugins.js';
import { createTone, lastTone, rememberTone } from '../tone.js';
import { openOnX } from '../x-links.js';

const PANEL = `
<div class="views" role="group" aria-label="Show Qwen posts">
  <button type="button" data-show="open">To pick <span class="tally"></span></button>
  <button type="button" data-show="queued">Queue <span class="tally"></span></button>
  <button type="button" data-show="posted">Posted <span class="tally"></span></button>
</div>
<form class="card" id="qwen-add">
  <label for="qwen-input">Posts from X</label>
  <textarea id="qwen-input" rows="4" autocapitalize="none" placeholder="Paste links, one per line, or the words of a post" aria-describedby="qwen-hint" required></textarea>
  <p id="qwen-hint">To paste the words of several posts, put --- on its own line between them.</p>
  <label for="qwen-take">Your take <span class="optional">(optional, but it helps most)</span></label>
  <textarea id="qwen-take" rows="2" maxlength="1000" placeholder="What you think about it, in a few words"></textarea>
  <div class="tone-slot"></div>
  <button class="primary" type="submit">Write new posts</button>
</form>
<label class="check" id="qwen-auto"><input type="checkbox"> Also write from my activity, up to 30 a day</label>
<p id="qwen-phone" role="status"></p>
<ol id="qwen-list"></ol>
<p id="qwen-empty" hidden></p>`;

const CARD = `
<li class="card">
  <p class="flag"></p>
  <p class="text"></p>
  <blockquote></blockquote>
  <p class="source"></p>
  <p class="state"></p>
  <ol class="versions"></ol>
  <form class="edit" hidden>
    <label>Post <textarea rows="4"></textarea></label>
    <div class="foot"><button type="submit" class="primary">Save</button><button type="button" class="quiet cancel">Cancel</button><span class="count"></span></div>
  </form>
  <form class="again">
    <div class="post-slot"><label>The post’s text <textarea rows="3" maxlength="5000"></textarea></label></div>
    <div class="tone-slot"></div>
    <label>Anything to change? <span class="optional">(optional)</span>
      <input type="text" class="note" maxlength="500" placeholder="Shorter, funnier, about databases…"></label>
    <div class="foot"><button type="submit">Write new versions</button></div>
  </form>
  <div class="foot actions"></div>
</li>`;

const VERSION = `
<li>
  <p class="text"></p>
  <div class="foot"><button type="button" class="use">Add to queue</button><span class="count"></span></div>
</li>`;

const EMPTY = {
  open: 'Nothing to pick from. Paste a post you liked and Qwen will write new ones from it.',
  queued: 'Qwen’s queue is empty. Versions you pick wait here until you post them.',
  posted: 'Nothing posted yet. Posts you mark as posted are kept here.',
};

// Only used with the fixed markup above. Everything that comes from a post is added as plain text.
function build(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  return template.content;
}

const LINK = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s?#]*status(?:es)?\/(\d{1,20})\S*$/i;

// Links may be one per line. Words are split on --- lines, so a post can have several lines.
export function parseInput(value) {
  return value.split(/^[ \t]*---[ \t]*$/m).flatMap((part) => {
    const lines = part.split('\n').map((line) => line.trim()).filter(Boolean);
    if (lines.length && lines.every((line) => LINK.test(line))) return lines.map((line) => ({ x_id: line.match(LINK)[1] }));
    return part.trim() ? [{ text: part.trim() }] : [];
  });
}

export function install(app) {
  addStyles(new URL('./qwen.css', import.meta.url));
  const panel = document.createElement('section');
  panel.id = 'qwen';
  panel.append(build(PANEL));
  const $ = (selector, root = panel) => root.querySelector(selector);
  const setTally = app.addPanel({ name: 'qwen', label: 'Qwen', element: panel, onShow: () => app.attempt(load) });

  const input = $('#qwen-input');
  const take = $('#qwen-take');
  const tone = createTone($('#qwen-add .tone-slot'), lastTone());
  const cards = new Map(); // id: { json, element }. A card is only rebuilt when its data changes.
  let showing = 'open';
  let latest = { phone: null, posts: [] };
  let timer;
  let savingAuto = false;

  const move = async (id, status, text = null) => {
    await call('qwen_set', { post: id, new_status: status, new_text: text });
    await load();
  };
  const button = (label, action, className = '') => {
    const element = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className });
    element.addEventListener('click', () => app.attempt(action));
    return element;
  };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); } catch { throw new Error('Your browser blocked copying. Select the text and copy it yourself.'); }
  };

  function buildCard(post) {
    const card = build(CARD).firstElementChild;
    const { versions = [], error, tone: asked = '' } = post.draft;
    const open = post.status === 'open';
    const busy = open && post.state === 'writing';
    const by = post.handle ? `@${post.handle}` : post.author;

    $('.flag', card).textContent = post.status === 'posted' ? `Posted ${new Date(post.posted_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : '';
    if (open && post.origin !== 'pasted') $('.flag', card).textContent = post.origin === 'reply' ? 'From your activity · a post you replied to' : 'From your activity · a thought you wrote';
    $('.flag', card).hidden = !$('.flag', card).textContent;
    $('.text', card).textContent = post.text ?? '';
    $('.text', card).hidden = open;
    $('blockquote', card).textContent = post.post || `x.com/i/status/${post.x_id}`;
    $('blockquote', card).hidden = !open;
    $('.source', card).textContent = open ? [by && `By ${by}`, post.take && post.origin !== 'thought' && `Your take: ${post.take}`].filter(Boolean).join('\n') : `From ${post.origin === 'thought' ? 'your thought' : by || 'a post'}: ${post.post}`;
    $('.source', card).hidden = !$('.source', card).textContent;

    const state = $('.state', card);
    state.hidden = !open || post.state === 'ready';
    state.classList.toggle('failed', post.state === 'failed');
    state.textContent = busy ? 'Waiting for the phone.' : error ?? '';

    $('.versions', card).append(...(open && !busy ? versions : []).map((version) => {
      const item = build(VERSION).firstElementChild;
      $('.text', item).textContent = version.text;
      app.showCount($('.count', item), version.text);
      const use = $('.use', item);
      use.addEventListener('click', () => {
        use.disabled = true;
        app.attempt(async () => {
          await move(post.id, 'queued', version.text);
          app.say('Added to Qwen’s queue.', 'Show it', () => { showView('queued'); });
        }).then((worked) => { if (!worked) use.disabled = false; });
      });
      return item;
    }));

    const again = $('.again', card);
    again.hidden = !open || busy;
    if (open && !busy) {
      $('.post-slot', again).hidden = Boolean(post.post);
      const newTone = createTone($('.tone-slot', again), asked);
      again.addEventListener('submit', (event) => {
        event.preventDefault();
        app.attempt(async () => {
          await call('qwen_rewrite', { post: post.id, note: $('.note', again).value, tone: newTone.value, new_post: $('.post-slot textarea', again).value || null });
          await load();
        });
      });
    }

    const edit = $('.edit', card);
    const words = $('textarea', edit);
    const count = () => app.showCount($('.count', edit), words.value);
    const editing = (on) => {
      edit.hidden = !on;
      $('.text', card).hidden = $('.actions', card).hidden = on;
      if (on) { words.value = post.text; count(); words.focus(); }
    };
    words.addEventListener('input', count);
    $('.cancel', edit).addEventListener('click', () => editing(false));
    edit.addEventListener('submit', (event) => {
      event.preventDefault();
      if (words.value.trim()) app.attempt(() => move(post.id, 'queued', words.value));
    });

    const remove = button('Delete', async () => {
      await move(post.id, 'trashed');
      app.say('Deleted.', 'Undo', () => move(post.id, post.status));
    }, 'quiet');
    const actions = $('.actions', card);
    if (post.status === 'queued') {
      actions.append(
        button('Post on X', async () => {
          openOnX('tweet', { text: post.text }, post.text);
          app.say('Text filled in.', 'Mark posted', () => move(post.id, 'posted'));
        }, 'primary'),
        button('Copy text', async () => { await copy(post.text); app.say('Copied. Paste it into X.', 'Mark posted', () => move(post.id, 'posted')); }),
        button('Mark posted', async () => { await move(post.id, 'posted'); app.say('Moved to Posted.', 'Undo', () => move(post.id, 'queued')); }),
        button('Edit', async () => editing(true), 'quiet'),
        button('Back to To pick', () => move(post.id, 'open'), 'quiet'),
      );
    }
    if (post.status === 'posted') actions.append(button('Copy text', async () => { await copy(post.text); app.say('Copied.'); }), button('Back to queue', () => move(post.id, 'queued'), 'quiet'));
    actions.append(remove);
    if (post.x_id) actions.append(Object.assign(document.createElement('a'), { className: 'open', target: '_blank', rel: 'noopener', textContent: 'Open original', href: `https://x.com/${post.handle || 'i'}/status/${post.x_id}` }));
    return card;
  }

  function draw() {
    const { phone, posts } = latest;
    const groups = Object.groupBy(posts, (post) => post.status);
    const shown = groups[showing] ?? [];
    if (showing === 'posted') shown.sort((a, b) => b.posted_at.localeCompare(a.posted_at));
    const elements = shown.map((post) => {
      const json = JSON.stringify(post);
      if (cards.get(post.id)?.json !== json) cards.set(post.id, { json, element: buildCard(post) });
      return cards.get(post.id).element;
    });
    // Leaving unchanged cards in place keeps whatever is being typed in them.
    const list = $('#qwen-list');
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements);

    for (const tab of panel.querySelectorAll('[data-show]')) {
      tab.setAttribute('aria-pressed', tab.dataset.show === showing);
      $('.tally', tab).textContent = groups[tab.dataset.show]?.length ?? 0;
    }
    $('#qwen-add').hidden = $('#qwen-auto').hidden = showing !== 'open';
    if (!savingAuto) $('#qwen-auto input').checked = latest.auto !== false;
    $('#qwen-empty').hidden = shown.length > 0;
    $('#qwen-empty').textContent = EMPTY[showing];
    setTally((groups.open?.length ?? 0) + (groups.queued?.length ?? 0));

    const waiting = (groups.open ?? []).filter((post) => post.state === 'writing');
    const away = !phone || Date.now() - new Date(phone.seen_at) > 3 * 60 * 1000;
    $('#qwen-phone').hidden = !waiting.length;
    $('#qwen-phone').textContent = away
      ? 'The phone is offline. Your posts are saved and will be written when it’s back.'
      : `Writing from ${waiting.length} ${waiting.length === 1 ? 'post' : 'posts'}. Each takes up to 10 minutes.`;
    for (const post of waiting) {
      const state = $('.state', cards.get(post.id)?.element ?? panel);
      if (cards.has(post.id)) state.textContent = !away && phone.id === post.id ? `Working on it: ${phone.written ?? 0} drafts so far.` : 'Waiting for the phone.';
    }
  }

  async function load() {
    latest = await call('qwen_list', {});
    draw();
    clearTimeout(timer);
    if (latest.posts.some((post) => post.status === 'open' && post.state === 'writing')) timer = setTimeout(poll, 10_000);
  }
  function poll() {
    if (document.hidden) timer = setTimeout(poll, 10_000);
    else load().catch(() => { timer = setTimeout(poll, 15_000); });
  }

  function showView(name) {
    showing = name;
    draw();
  }
  for (const tab of panel.querySelectorAll('[data-show]')) tab.addEventListener('click', () => showView(tab.dataset.show));

  $('#qwen-add').addEventListener('submit', (event) => {
    event.preventDefault();
    const submit = $('#qwen-add .primary');
    submit.disabled = true;
    app.attempt(async () => {
      const added = await call('qwen_add', { items: parseInput(input.value), take: take.value, tone: tone.value });
      rememberTone(tone.value);
      input.value = take.value = '';
      await load();
      app.say(added === 1 ? 'Sent to Qwen.' : `Sent ${added} posts to Qwen.`);
    }).finally(() => { submit.disabled = false; });
  });

  $('#qwen-auto input').addEventListener('change', (event) => {
    const on = event.target.checked;
    savingAuto = true;
    app.attempt(async () => {
      await setSetting('qwen_auto', on);
      app.say(on ? 'Qwen will also write from your activity.' : 'Qwen will only write from posts you paste.');
    }).then(() => { savingAuto = false; }).then(() => app.attempt(load));
  });

  app.onRefresh(load);
}
