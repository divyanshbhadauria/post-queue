// An encrypted line between this page and the laptop, over Supabase's live channels. Nothing is stored there.
// Both ends hold the same secret key. The channel's name comes from it too, so the page gives nothing away.
const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const base64 = (data) => { let s = ''; for (const b of new Uint8Array(data)) s += String.fromCharCode(b); return btoa(s); };
const utf8 = new TextEncoder();

export async function openLink({ url, apiKey, secret, side, onMessage, onState = () => {} }) {
  const raw = bytes(secret.replaceAll('-', '+').replaceAll('_', '/'));
  if (raw.length !== 32) throw new Error('Bad key');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const from = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8.encode(info) });
  const room = [...new Uint8Array(await crypto.subtle.deriveBits(from('room'), base, 128))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.deriveKey(from('messages'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const topic = `realtime:${room}`;
  const other = side === 'page' ? 'laptop' : 'page';
  let socket; let beat; let ref = 0; let joined = false; let alive = true; let wait = 1000; let queue = Promise.resolve();

  const raw_ = (event, payload, to = topic) => socket.send(JSON.stringify({ topic: to, event, payload, ref: String(++ref), join_ref: '1' }));
  function connect() {
    let heard = true;
    joined = false;
    const mine = socket = new WebSocket(`${url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${apiKey}&vsn=1.0.0`);
    mine.onopen = () => {
      raw_('phx_join', { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, postgres_changes: [], private: false } });
      clearInterval(beat);
      beat = setInterval(() => { if (!heard) return mine.close(); heard = false; if (mine.readyState === 1) raw_('heartbeat', {}, 'phoenix'); }, 25_000);
    };
    mine.onmessage = ({ data }) => {
      heard = true;
      const message = JSON.parse(data);
      if (message.topic !== topic) return;
      if (message.event === 'phx_reply' && !joined) {
        if (message.payload?.status !== 'ok') return mine.close();
        joined = true; wait = 1000; onState(true);
      } else if (message.event === 'phx_close' || message.event === 'phx_error') mine.close();
      else if (message.event === 'broadcast') {
        // One at a time, so pieces of a reply stay in order.
        queue = queue.then(async () => {
          try {
            const { iv, data: sealed } = message.payload.payload;
            const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: utf8.encode(other) }, key, bytes(sealed));
            await onMessage(JSON.parse(new TextDecoder().decode(plain)));
          } catch {} // not from the other end
        });
      }
    };
    mine.onclose = () => {
      if (socket !== mine) return;
      clearInterval(beat); joined = false; onState(false);
      if (alive) setTimeout(connect, wait);
      wait = Math.min(wait * 2, 30_000);
    };
    mine.onerror = () => mine.close();
  }
  connect();
  let out = Promise.resolve();
  return {
    get open() { return joined && socket.readyState === 1; },
    send: (message) => (out = out.catch(() => {}).then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(side) }, key, utf8.encode(JSON.stringify(message)));
      if (!joined || socket.readyState !== 1) throw new Error('Not connected');
      raw_('broadcast', { type: 'broadcast', event: 'm', payload: { iv: base64(iv), data: base64(sealed) } });
    })),
    // Phones drop the line quietly in the background, so a returning page starts a new one.
    renew: () => { const old = socket; clearInterval(beat); socket = undefined; old.close(); wait = 1000; connect(); },
    close: () => { alive = false; clearInterval(beat); socket.close(); },
  };
}
