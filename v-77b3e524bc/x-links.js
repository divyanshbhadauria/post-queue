// Opens one of X's own "intent" pages with everything filled in. The user still presses the button there.
// The text is copied too, in case the X app ignores part of the link.
export function openOnX(page, params, text) {
  if (text) navigator.clipboard?.writeText(text).catch(() => {});
  const url = `https://x.com/intent/${page}?${new URLSearchParams(params).toString().replaceAll('+', '%20')}`;
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  else location.href = url; // a blocked pop-up, or an installed app on a phone
}
