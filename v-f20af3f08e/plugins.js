import { getSetting, setSetting } from './api.js';

// Optional features. Each lives in its own files and only uses what app.js passes to install().
// Turning one off here means its code is never loaded.
const PLUGINS = [
  { key: 'replies', name: 'Reply helper', load: () => import('./features/replies.js') },
  { key: 'scenes', name: '3D images', load: () => import('./features/scenes.js') },
  { key: 'activity', name: 'Activity history', load: () => import('./features/activity.js') },
  { key: 'quickPost', name: 'Post on X button', load: () => import('./features/quick-post.js') },
];

const styles = [];
export function addStyles(url) {
  const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: url });
  styles.push(new Promise((done) => { link.onload = link.onerror = done; }));
  document.head.append(link);
}

export async function installPlugins(app, switches) {
  const chosen = (await getSetting('features').catch(() => null)) ?? {};
  const isOn = (key) => chosen[key] !== false;
  const loading = new Map(PLUGINS.filter(({ key }) => isOn(key)).map(({ key, load }) => [key, load()]));
  for (const code of loading.values()) code.catch(() => {}); // reported below
  for (const { key, name } of PLUGINS) {
    const on = isOn(key);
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
      (await loading.get(key)).install(app);
    } catch (error) {
      console.error(error); // one broken feature must not take the rest down
      app.say(`${name} couldn’t start. Everything else works.`);
    }
  }
  await Promise.all(styles);
}
