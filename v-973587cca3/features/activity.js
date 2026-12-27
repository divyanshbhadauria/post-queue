// The Activity tab: a history of everything done in the tool. The database writes it, see supabase/activity.sql.
import { call, from } from '../api.js';
import { addStyles } from '../plugins.js';

const PANEL = `
<table>
  <thead><tr><td></td><th scope="col">Today</th><th scope="col">7 days</th><th scope="col">All</th></tr></thead>
  <tbody>
    <tr data-count="posts"><th scope="row">Posts posted</th><td></td><td></td><td></td></tr>
    <tr data-count="replies"><th scope="row">Replies posted</th><td></td><td></td><td></td></tr>
  </tbody>
</table>
<div class="views" role="group" aria-label="Show activity for">
  <button type="button" data-only="">All</button>
  <button type="button" data-only="post">Posts</button>
  <button type="button" data-only="reply">Replies</button>
</div>
<div id="activity-days"></div>
<button type="button" id="activity-more" hidden>Show older activity</button>
<p id="activity-empty" hidden>Nothing here yet. What you write, approve and post will be listed by day.</p>`;

const KINDS = {
  post: {
    thought: 'Wrote a thought',
    added: 'Added a post to the queue',
    drafts: 'Drafts written',
    drafts_failed: 'Drafts couldn’t be written',
    rewrite: 'Asked for new drafts',
    approved: 'Approved a draft',
    edited: 'Edited a post',
    picture: 'Image drawn',
    posted: 'Posted',
    unposted: 'Moved a post back to the queue',
    deleted: 'Deleted a post',
    restored: 'Restored a post',
  },
  reply: {
    drafts: 'Replies written',
    drafts_failed: 'Replies couldn’t be written',
    rewrite: 'Asked for new replies',
    posted: 'Posted a reply',
    unposted: 'Moved a reply back to To do',
    deleted: 'Deleted a reply',
    restored: 'Restored a reply',
  },
};

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
};
const startOfDay = (date, daysAgo = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAgo);

export function dayName(date, now = new Date()) {
  if (date >= startOfDay(now)) return 'Today';
  if (date >= startOfDay(now, 1)) return 'Yesterday';
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year });
}

export function install(app) {
  addStyles(new URL('./activity.css', import.meta.url));
  const panel = make('section', { id: 'activity' });
  panel.innerHTML = PANEL; // fixed markup only; what the user wrote is added as text below
  const $ = (selector) => panel.querySelector(selector);

  const PAGE = 50;
  let shown = PAGE;
  let only = '';

  function buildEntry({ at, kind, subject, text }) {
    const time = make('time', { dateTime: at, textContent: new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) });
    const what = make('p', { className: kind === 'posted' ? 'what main' : 'what', textContent: KINDS[subject]?.[kind] ?? kind });
    return make('li', {}, time, make('div', {}, what, make('p', { className: 'words', textContent: text })));
  }

  async function load() {
    if (panel.hidden) return;
    const now = new Date();
    const [counts, rows] = await Promise.all([
      call('posted_counts', { today: startOfDay(now).toISOString(), week: startOfDay(now, 6).toISOString() }),
      from('activity', (table) => {
        const query = table.select('at, kind, subject, text').order('at', { ascending: false }).order('id', { ascending: false }).limit(shown + 1);
        return only ? query.eq('subject', only) : query;
      }),
    ]);
    for (const [name, numbers] of Object.entries(counts)) {
      panel.querySelectorAll(`[data-count=${name}] td`).forEach((cell, i) => { cell.textContent = numbers[i]; });
    }
    const days = Map.groupBy(rows.slice(0, shown), (row) => dayName(new Date(row.at), now));
    $('#activity-days').replaceChildren(...[...days].flatMap(([day, entries]) =>
      [make('h2', { textContent: day }), make('ol', {}, ...entries.map(buildEntry))]));
    $('#activity-more').hidden = rows.length <= shown;
    $('#activity-empty').hidden = rows.length > 0;
    for (const button of panel.querySelectorAll('[data-only]')) button.setAttribute('aria-pressed', button.dataset.only === only);
  }

  for (const button of panel.querySelectorAll('[data-only]')) {
    button.addEventListener('click', () => {
      only = button.dataset.only;
      shown = PAGE;
      app.attempt(load);
    });
  }
  $('#activity-more').addEventListener('click', () => {
    shown += PAGE;
    app.attempt(load);
  });

  app.addPanel({ name: 'activity', label: 'Activity', element: panel, onShow: () => app.attempt(load) });
  app.onRefresh(load);
}
