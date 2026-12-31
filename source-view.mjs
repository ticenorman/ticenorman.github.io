import { display, viewOffset, highlight } from './core.mjs';

export function installSourceView({ doc, input, colors, onChange, onReport, onSelection = () => {}, customNames = () => new Set() }) {
  let pendingInput = null;

  function captureSelection() {
    const { offsets } = display(doc.source);
    doc.selection = [offsets[input.selectionStart], offsets[input.selectionEnd]];
    onSelection();
  }

  function render() {
    const view = display(doc.source).text;
    if (input.value !== view) input.value = view;
    const fragment = document.createDocumentFragment();
    for (const token of highlight(view, customNames())) {
      const span = document.createElement('span');
      span.className = token.kind;
      span.textContent = view.slice(token.start, token.end);
      fragment.append(span);
    }
    fragment.append(document.createTextNode('\n'));
    colors.replaceChildren(fragment);
    input.setSelectionRange(...doc.selection.map(offset => viewOffset(doc.source, offset)));
    captureSelection();
    colors.scrollTop = input.scrollTop;
    colors.scrollLeft = input.scrollLeft;
  }

  input.addEventListener('beforeinput', event => {
    captureSelection();
    pendingInput = { selection: [input.selectionStart, input.selectionEnd], inputType: event.inputType };
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      pendingInput = null;
      event.inputType === 'historyUndo' ? doc.undo() : doc.redo();
      onChange();
    }
  });
  input.addEventListener('input', () => {
    try {
      if (!pendingInput) throw new Error('Unsupported input path. Use typing or paste to preserve source.');
      doc.editView(input.value, [input.selectionStart, input.selectionEnd], pendingInput);
      onChange();
    } catch (error) { render(); onReport(error.message, true); }
    pendingInput = null;
  });
  input.addEventListener('drop', event => { event.preventDefault(); onReport('Drag and drop is not supported. Paste text instead.', true); });
  input.addEventListener('paste', event => {
    event.preventDefault();
    pendingInput = null;
    if (!event.clipboardData) return onReport('Paste unavailable. Source was not changed.', true);
    captureSelection();
    try {
      doc.replace(...doc.selection, event.clipboardData.getData('text/plain'));
      onChange();
    } catch (error) { onReport(error.message, true); }
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      (event.key.toLowerCase() === 'y' || event.shiftKey) ? doc.redo() : doc.undo();
      onChange();
    }
  });
  for (const type of ['select', 'keyup', 'click']) input.addEventListener(type, captureSelection);
  input.addEventListener('scroll', () => { colors.scrollTop = input.scrollTop; colors.scrollLeft = input.scrollLeft; });
  return { render, captureSelection };
}
