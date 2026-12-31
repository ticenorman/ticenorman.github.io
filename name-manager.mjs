import { Document, copySource } from './core.mjs';
import { extractLambda } from './named-lambdas.mjs';
import { installSourceView } from './source-view.mjs';
import { installFunctionAssist } from './function-assist.mjs';

export function installNameManager({ registry, onCatalogChange, getEditorSource, onClose }) {
  const element = id => document.querySelector(`#${id}`);
  const panel = element('name-manager');
  const toggle = element('names-toggle');
  const list = element('named-entries');
  const name = element('lambda-name');
  const description = element('lambda-description');
  const input = element('lambda-source');
  const status = element('name-status');
  const doc = new Document();
  let base = null;
  let assist = null;

  function report(message, error = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  }
  function dirty() {
    if (base && registry.get(base.id) !== base) return true;
    return name.value !== (base?.name ?? '') || description.value !== (base?.description ?? '') || doc.source !== (base?.source ?? '');
  }
  function selectionChanged() {
    element('lambda-position').textContent = `Selection [${doc.selection[0]}, ${doc.selection[1]})`;
    assist?.refresh();
  }
  function renderDraft() {
    view.render();
    element('lambda-metrics').textContent = `${doc.source.length} UTF-16 units`;
    element('lambda-undo').disabled = !doc.past.length;
    element('lambda-redo').disabled = !doc.future.length;
    element('lambda-save').textContent = base ? 'Update name in this tab' : 'Add name to this tab';
    const signature = extractLambda(doc.source);
    element('lambda-signature').textContent = signature.ok ? `${name.value || 'name'}(${signature.parameters.join(', ')}) · Signature recognized; body is not validated or evaluated.` : signature.diagnostic;
  }
  function draftChanged() {
    renderDraft();
    report('Draft changed locally. Save explicitly to update this tab’s names.');
  }
  const view = installSourceView({ doc, input, colors: element('lambda-colors'), onChange: draftChanged, onReport: report, onSelection: selectionChanged, customNames: () => registry.names() });
  function button(text, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.addEventListener('click', action);
    return control;
  }
  function renderList() {
    list.replaceChildren();
    const entries = registry.entries();
    element('names-count').textContent = `${entries.length} of 100 names · This tab only`;
    element('names-undo').disabled = !registry.past.length;
    element('names-redo').disabled = !registry.future.length;
    if (!entries.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent = 'No custom names yet. Add a name and a LAMBDA definition below.';
      row.append(cell);
      list.append(row);
    }
    for (const entry of entries) {
      const row = document.createElement('tr');
      for (const text of [entry.name, `${entry.name}(${entry.parameters.join(', ')})`, entry.description, 'This tab']) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      const actions = document.createElement('td');
      actions.className = 'name-actions';
      const edit = button('Edit', () => load(entry));
      edit.setAttribute('aria-label', `Edit ${entry.name}`);
      const remove = button('Delete', () => {
        try {
          registry.remove(entry.id, entry);
          publish();
          report('Name removed from this tab. Draft kept; Undo name change restores the registration.');
        } catch (error) { report(error.message, true); }
      });
      remove.setAttribute('aria-label', `Delete ${entry.name}`);
      actions.append(edit, remove);
      row.append(actions);
      list.append(row);
    }
  }
  function publish() {
    renderList();
    renderDraft();
    onCatalogChange();
  }
  function load(entry, discard = false) {
    if (!discard && dirty()) return report('Unsaved draft kept. Save it or choose Discard draft before opening another name.', true);
    base = entry;
    name.value = entry?.name ?? '';
    description.value = entry?.description ?? '';
    doc.reset(entry?.source ?? '');
    renderDraft();
    report(entry ? 'Editing this tab’s saved definition. Changes are drafts until Update name.' : 'New name draft. Nothing is stored outside this tab.');
    name.focus();
  }
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) { renderList(); renderDraft(); name.focus(); }
    else onClose();
  });
  element('name-new').addEventListener('click', () => load(null));
  element('name-discard').addEventListener('click', () => load(base ? registry.get(base.id) : null, true));
  element('lambda-save').addEventListener('click', () => {
    try {
      base = registry.save({ id: base?.id ?? null, name: name.value, description: description.value, source: doc.source }, base);
      publish();
      report('Name saved in this tab’s memory. Completion and signature hints updated; no workbook was changed.');
    } catch (error) { report(`Save refused: ${error.message} Draft kept unchanged.`, true); }
  });
  for (const [id, action] of [['names-undo', 'undo'], ['names-redo', 'redo']]) {
    element(id).addEventListener('click', () => {
      registry[action]();
      publish();
      report(`Name change ${action === 'undo' ? 'undone' : 'redone'}. Draft kept; Discard draft reloads the current saved state.`);
    });
  }
  for (const [id, action] of [['lambda-undo', 'undo'], ['lambda-redo', 'redo']]) {
    element(id).addEventListener('click', () => { doc[action](); draftChanged(); input.focus(); });
  }
  element('lambda-use-editor').addEventListener('click', () => {
    doc.replace(0, doc.source.length, getEditorSource());
    draftChanged();
    report('Main-editor source copied into this draft as one undo step. Save the name explicitly.');
  });
  element('lambda-copy').addEventListener('click', async () => {
    try {
      await copySource(doc.source, false, async text => {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable. Use a supported browser on localhost.');
        await navigator.clipboard.writeText(text);
      });
      report('Exact draft definition copied to the system clipboard.');
    } catch (error) { report(`Copy failed: ${error.message}`, true); }
  });
  for (const control of [name, description]) control.addEventListener('input', draftChanged);
  assist = installFunctionAssist({ doc, input, captureSelection: view.captureSelection, onChange: draftChanged, onReport: report, registry, idPrefix: 'lambda-' });
  panel.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  renderList();
  renderDraft();
  return { refresh: () => { renderList(); renderDraft(); } };
}
