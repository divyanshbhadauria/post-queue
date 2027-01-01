// Replies have their own screen: replies.html, replies.css and replies.js. This only leads to it.
// Its other parts are features/replies.js on the laptop and supabase/replies.sql.
import { linkedPost } from '../x-links.js';

export function install(app) {
  // An app installed before replies had their own screen still receives shared links here.
  const shared = [...new URLSearchParams(location.search).values()];
  if (shared.some(linkedPost)) return location.replace(`replies.html${location.search}`);
  app.addLink({ label: 'Replies', href: 'replies.html' });
}
