export function installTheme(root, button, initialDark = false) {
  let dark = initialDark;
  function render() {
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    button.textContent = dark ? 'Light mode' : 'Dark mode';
    button.title = `Switch to ${dark ? 'light' : 'dark'} mode`;
    button.setAttribute('aria-label', button.title);
  }
  button.addEventListener('click', () => { dark = !dark; render(); });
  render();
}

if (typeof document !== 'undefined') {
  const button = document.querySelector('#theme-toggle');
  if (button) installTheme(document.documentElement, button, globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
}
