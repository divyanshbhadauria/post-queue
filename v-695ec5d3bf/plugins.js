import { getSetting, setSetting } from './api.js';

// Optional features. Each lives in its own files and only uses what app.js passes to install().
// Turning one off here means its code is never loaded.
const PLUGINS = [
  { key: 'replies', name: 'Reply helper', load: () => import('./features/replies.js') },
  { key: 'scenes', name: '3D images', load: () => import('./features/scenes.js') },
  { key: 'activity', name: 'Activity history', load: () => import('./features/activity.js') },
  { key: 'quickPost', name: 'Post on X button', load: () => import('./features/quick-post.js') },
];

export function addStyles(url) {
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: url }));
}

export async function installPlugins(app, switches) {
  const chosen = (await getSetting('features').catch(() => null)) ?? {};
  for (const { key, name, load } of PLUGINS) {
    const on = chosen[key] !== false;
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on });
    const label = Object.assign(document.createElement('label'), { className: 'check' });
    label.append(box, ` ${name}`);
    switches.append(label);
    box.addEventListener('change', () => app.attempt(async () => {
      chosen[key] = box.checked;
      await setSetting('features', chosen);
      location.reload();
    }));
    if (!on) continue;
    try {
      (await load()).install(app);
    } catch (error) {
      console.error(error); // one broken feature must not take the rest down
      app.say(`${name} couldn’t start. Everything else works.`);
    }
  }
}
