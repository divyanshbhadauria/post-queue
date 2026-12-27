// The "Post on X" button on queued posts.
import { mediaUrl } from '../api.js';
import { copyImage } from '../media.js';
import { addStyles } from '../plugins.js';
import { openOnX } from '../x-links.js';

const onPhone = matchMedia('(pointer: coarse)');
const isStill = (media) => media.type.startsWith('image/') && media.type !== 'image/gif';

async function toFile(media) {
  const response = await fetch(mediaUrl(media.id));
  if (!response.ok) throw new Error('Couldn’t load the image. Try again.');
  return new File([await response.blob()], media.name, { type: media.type });
}

export function install(app) {
  addStyles(new URL('./quick-post.css', import.meta.url));

  const markPosted = (post) => ['Mark posted', () => app.setStatus(post.id, 'posted')];

  // Phones can hand the picture and the text to the X app together.
  async function share(post, files) {
    navigator.clipboard?.writeText(post.text).catch(() => {});
    try {
      await navigator.share({ files, text: post.text });
    } catch (error) {
      if (error.name === 'AbortError') return; // the user closed the share menu
      if (error.name === 'NotAllowedError') {
        // Loading took so long that the browser wants a fresh tap.
        app.say('Your image is ready.', 'Share', () => share(post, files));
        return;
      }
      throw error;
    }
    app.say('If X left the text out, paste it: it’s copied.', ...markPosted(post));
  }

  async function postOnX(post) {
    const { media, text } = post;
    if (media.length && onPhone.matches && navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] })) {
      const files = await Promise.all(media.map(toFile));
      if (navigator.canShare({ files })) return share(post, files);
    }
    // Copy before opening X, because a page can only copy while it is in front.
    const pasteable = media.length === 1 && isStill(media[0]);
    if (pasteable) await copyImage(media[0].id);
    openOnX('tweet', { text }, media.length ? '' : text);
    if (pasteable) app.say('Image copied. Paste it into your post.', ...markPosted(post));
    else if (media.length) app.say('Text filled in. Download the files here and add them.', ...markPosted(post));
    else app.say('Text filled in.', ...markPosted(post));
  }

  app.addCardAction((card, post) => {
    if (post.status !== 'queued') return;
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'post-on-x', textContent: 'Post on X' });
    button.addEventListener('click', () => app.attempt(() => postOnX(post)));
    card.querySelector('.foot').prepend(button);
  });
}
