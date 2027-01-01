import { onSignedOut, signIn, signedIn, signOut } from './api.js';

const form = document.querySelector('#sign-in');
const problem = form.querySelector('[role=alert]');
const button = form.querySelector('button');
const opening = document.querySelector('#opening');

// Runs open() once the key has been accepted, now or on an earlier visit. Every page shares one sign-in.
export async function enter(open) {
  const proceed = async () => {
    form.hidden = true;
    opening.hidden = false;
    await open();
    onSignedOut(() => location.reload());
    document.querySelector('#sign-out').addEventListener('click', async () => {
      try { localStorage.clear(); } catch {}
      await signOut();
      location.reload();
    });
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    problem.hidden = true;
    try {
      await signIn(form.key.value.trim());
      await proceed();
    } catch (error) {
      problem.textContent = error.message;
      if (/invalid login/i.test(error.message)) problem.textContent = 'That key isn’t right.';
      if (/rate limit/i.test(error.message)) problem.textContent = 'Too many tries. Wait a few minutes.';
      problem.hidden = false;
    }
    button.disabled = false;
  });

  if (await signedIn()) await proceed();
  else {
    opening.hidden = true;
    form.hidden = false;
  }
}
