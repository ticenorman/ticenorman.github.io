import { suggestFunctions, acceptSuggestion, signatureAt, helpFor } from './intellisense.mjs';

export function installFunctionAssist({ doc, input, captureSelection, onChange, onReport, registry = null, idPrefix = '' }) {
  const element = id => document.querySelector(`#${idPrefix}${id}`);
  const panel = element('function-completion');
  const options = element('function-options');
  const count = element('function-count');
  const detail = element('function-detail');
  const signature = element('signature-help');
  const reference = element('function-reference');
  let current = null;
  let hint = null;
  let active = 0;
  let focused = false;
  let composing = false;
  let explicitKey = null;
  let dismissedKey = null;
  let lastRender = null;
  const contextKey = () => `${doc.revision}:${doc.selection.join(':')}:${registry?.revision ?? 0}`;

  function renderOptions() {
    panel.hidden = !current;
    options.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    if (current) {
      count.textContent = `${current.items.length} of ${current.total} matches. Keep typing to narrow the list.`;
      const snapshot = current;
      for (const [index, entry] of current.items.entries()) {
        const item = document.createElement('li');
        item.setAttribute('role', 'presentation');
        const button = document.createElement('button');
        button.type = 'button';
        button.id = `${idPrefix}function-option-${index}`;
        button.tabIndex = -1;
        button.className = index === active ? 'function-option active' : 'function-option';
        button.setAttribute('role', 'option');
        button.setAttribute('aria-selected', String(index === active));
        button.textContent = entry.name;
        if (entry.custom) button.title = 'Custom named LAMBDA in this tab';
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('click', () => accept(snapshot, entry.name));
        item.append(button);
        options.append(item);
      }
      input.setAttribute('aria-activedescendant', `${idPrefix}function-option-${active}`);
      const entry = current.items[active];
      const help = helpFor(entry);
      detail.textContent = help ? `${entry.name}(${help.parameters.join(', ')}) — ${help.summary}${entry.custom ? ' · Custom LAMBDA (this tab)' : ''}` : `${entry.name} — Full argument reference is on Exceljet.`;
    }
    const entry = current?.items[active] ?? hint?.entry;
    reference.hidden = !entry?.url;
    if (entry?.url) {
      reference.href = entry.url;
      reference.textContent = `${entry.name} on Exceljet ↗`;
    } else reference.removeAttribute('href');
  }

  function refresh() {
    const key = contextKey();
    const state = `${key}:${focused}:${composing}:${explicitKey === key}:${dismissedKey === key}`;
    if (state === lastRender) return;
    lastRender = state;
    const enabled = focused && !composing && dismissedKey !== key;
    current = enabled ? suggestFunctions(doc.source, doc.selection, { explicit: explicitKey === key, revision: doc.revision, registry }) : null;
    hint = enabled && doc.selection[0] === doc.selection[1] ? signatureAt(doc.source, doc.selection[0], { registry }) : null;
    active = 0;
    signature.hidden = !hint;
    if (hint) {
      const syntax = hint.help ? `${hint.entry.name}(${hint.help.parameters.join(', ')})` : hint.entry.name;
      const parameter = hint.parameter ? `: ${hint.parameter}` : '';
      const position = hint.argument === null ? 'No arguments.' : `Argument ${hint.argument}${parameter}.`;
      signature.textContent = `${syntax} · ${position} ${hint.help?.summary ?? 'Full syntax is available on Exceljet.'}${hint.entry.custom ? ' · Custom LAMBDA (this tab)' : ''}`;
    }
    renderOptions();
  }

  function accept(snapshot, name) {
    captureSelection();
    try {
      acceptSuggestion(doc, snapshot, name);
      explicitKey = null;
      dismissedKey = null;
      onChange();
      input.focus();
      onReport(`${name} inserted. Undo restores the previous source and selection.`);
    } catch (error) { onReport(error.message, true); }
  }

  function request() {
    input.focus();
    focused = true;
    captureSelection();
    explicitKey = contextKey();
    dismissedKey = null;
    lastRender = null;
    refresh();
    onReport(current ? 'Choose a function with Up/Down, then Tab or Enter. Escape dismisses.' : 'No function matches here. Place the caret after =, an operator or a function prefix; quoted text and declaration names are excluded.');
  }

  element('functions').addEventListener('click', request);
  reference.addEventListener('mousedown', event => event.preventDefault());
  input.addEventListener('focus', () => { focused = true; captureSelection(); });
  input.addEventListener('blur', () => { focused = false; refresh(); });
  input.addEventListener('compositionstart', () => { composing = true; refresh(); });
  input.addEventListener('compositionend', () => { composing = false; captureSelection(); });
  input.addEventListener('keydown', event => {
    if (event.defaultPrevented || composing || event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'Space' || event.key === ' ')) {
      event.preventDefault();
      request();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Escape' && (current || hint)) {
      event.preventDefault();
      dismissedKey = contextKey();
      refresh();
    } else if (current && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : current.items.length - 1)) % current.items.length;
      renderOptions();
    } else if (current && ['Tab', 'Enter'].includes(event.key)) {
      event.preventDefault();
      accept(current, current.items[active].name);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      captureSelection();
      doc.replace(...doc.selection, '  ');
      onChange();
    }
  });
  return { refresh };
}
