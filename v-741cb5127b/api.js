import { SUPABASE_KEY, SUPABASE_URL } from './config.js';

const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const files = client.storage.from('media');

function unwrap({ data, error }) {
  if (!error) return data;
  if (/failed to fetch|load failed|networkerror|fetch failed/i.test(error.message)) {
    throw new Error('Can’t reach your queue. Check your internet connection.');
  }
  throw new Error(error.message);
}
export const call = async (name, args) => unwrap(await client.rpc(name, args));
export const from = async (table, query) => unwrap(await query(client.from(table)));

export const signedIn = async () => Boolean((await client.auth.getSession()).data.session);
// There is one account, and the key is its password. Supabase checks it, so it is not in this code.
export const signIn = async (key) =>
  unwrap(await client.auth.signInWithPassword({ email: 'owner@post-queue.invalid', password: key }));
export const signOut = () => client.auth.signOut({ scope: 'local' });
export const onSignedOut = (action) => client.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') action(); });

// Files are private, so each one needs a temporary link. Links are reused so the browser can cache the file.
const LINK_LIFE = 24 * 60 * 60;
const links = new Map();
export const mediaUrl = (id) => links.get(id)?.url ?? '';
export async function linkMedia(ids) {
  const wanted = ids.filter((id) => !(links.get(id)?.until > Date.now()));
  if (!wanted.length) return;
  for (const { path, signedUrl } of unwrap(await files.createSignedUrls(wanted, LINK_LIFE))) {
    if (signedUrl) links.set(path, { url: signedUrl, until: Date.now() + (LINK_LIFE / 2) * 1000 });
  }
}

export async function uploadMedia(file, name) {
  const media = { id: crypto.randomUUID(), name: name.slice(0, 200) || 'file', type: file.type, size: file.size };
  unwrap(await files.upload(media.id, file, { contentType: file.type, cacheControl: '31536000' }));
  unwrap(await client.from('media').insert(media));
  await linkMedia([media.id]);
  return media;
}

export async function listPosts() {
  const [posts, pictures] = (await Promise.all([
    client.from('posts')
      .select('id, text, planned_for, status, posted_at, source, draft_state, draft, picture_state, picture_error, media (id, name, type, size, position)')
      .neq('status', 'trashed').order('position').order('id'),
    client.from('media').select('id, drawn_for').not('drawn_for', 'is', null).order('created_at'),
  ])).map(unwrap);
  for (const post of posts) {
    post.media.sort((a, b) => a.position - b.position);
    post.pictures = pictures.filter((picture) => picture.drawn_for === post.id);
  }
  await linkMedia(posts.flatMap((post) => [...post.media, ...post.pictures].map((media) => media.id)));
  return posts;
}

// When the laptop that writes and draws last checked in.
export async function laptopSeen() {
  const row = unwrap(await client.from('settings').select('value').eq('key', 'worker').maybeSingle());
  return row ? new Date(row.value.seen_at) : null;
}

export const addPosts = (items, asIdeas) => call('add_posts', { items, as_ideas: asIdeas });
export const updatePost = (post, changes) => call('update_post', { post, changes });
export const rewritePost = (post, { note, tone }) => call('rewrite_post', { post, note, tone });
export const requestPicture = (post, note) => call('request_picture', { post, note });
export const reorderPosts = (ids) => call('reorder_posts', { ids });

export const getSetting = async (key) => unwrap(await client.from('settings').select('value').eq('key', key).maybeSingle())?.value;
export const setSetting = async (key, value) => unwrap(await client.from('settings').upsert({ key, value }));

export async function getSamples() {
  return unwrap(await client.from('settings').select('value').eq('key', 'samples').maybeSingle())?.value ?? '';
}
export const setSamples = async (value) =>
  unwrap(await client.from('settings').upsert({ key: 'samples', value: value.trim().slice(0, 20000) }));
