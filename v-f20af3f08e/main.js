import { enter } from './sign-in.js';

const opening = document.querySelector('#opening');
const LONGEST = 10_000; // on a very slow connection, show what there is

await enter(async () => {
  // The page appears once, complete, rather than piece by piece.
  const app = import('./app.js');
  try {
    await Promise.race([app, new Promise((done) => setTimeout(done, LONGEST))]);
  } catch (error) {
    opening.textContent = 'This page couldn’t load. Check your connection, then reload it.';
    throw error;
  }
  opening.hidden = true;
  document.querySelector('.layout').hidden = false;
  await app;
});
