// Opens one of X's own "intent" pages with everything filled in. The user still presses the button there.
// The text is copied too, in case the X app ignores part of the link.
export function openOnX(page, params, text) {
  if (text) navigator.clipboard?.writeText(text).catch(() => {});
  const url = `https://x.com/intent/${page}?${new URLSearchParams(params).toString().replaceAll('+', '%20')}`;
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  else location.href = url; // a blocked pop-up, or an installed app on a phone
}

// Who wrote the post a link points to, or null if it isn't a link to a post.
export function linkedPost(text) {
  const match = /(?:x|twitter)\.com\/([^\s?#]*?)\/?status(?:es)?\/\d{1,20}/i.exec(text);
  return match && { handle: /^\w{1,15}$/.test(match[1]) && !/^i$/i.test(match[1]) ? match[1] : '' };
}
