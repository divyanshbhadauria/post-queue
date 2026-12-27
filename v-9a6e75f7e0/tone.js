const IDEAS = ['Gen Z', 'X lingo', 'Deadpan', 'Blunt', 'Playful', 'Professional'];

const split = (value) => value.split(',').map((part) => part.trim()).filter(Boolean);

// The last tone used is the starting point for the next post.
export const lastTone = () => {
  try { return localStorage.getItem('tone') ?? ''; } catch { return ''; }
};
export const rememberTone = (value) => {
  try { localStorage.setItem('tone', value.trim()); } catch {}
};

// A free-text tone box, with buttons that add or remove common tones.
export function createTone(root, value, onChange = () => {}) {
  root.append(document.querySelector('#tone').content.cloneNode(true));
  const input = root.querySelector('input');
  const has = (idea) => split(input.value).some((part) => part.toLowerCase() === idea.toLowerCase());
  const buttons = IDEAS.map((idea) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: idea });
    button.addEventListener('click', () => {
      const parts = split(input.value);
      input.value = (has(idea) ? parts.filter((part) => part.toLowerCase() !== idea.toLowerCase()) : [...parts, idea]).join(', ');
      update();
    });
    return button;
  });
  function update() {
    for (const button of buttons) button.setAttribute('aria-pressed', has(button.textContent));
    onChange(input.value);
  }
  root.querySelector('.tones').append(...buttons);
  input.addEventListener('input', update);
  input.value = value;
  update();
  return input;
}
