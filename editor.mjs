import { Document, copySource } from './core.mjs';
import { analyze, definitionAt } from './analysis.mjs';
import { createPreview, applyPreview } from './formatter.mjs';
import { installFunctionAssist } from './function-assist.mjs';
import { installSourceView } from './source-view.mjs';
import { LambdaRegistry } from './named-lambdas.mjs';
import { installNameManager } from './name-manager.mjs';

const doc = new Document();
const registry = new LambdaRegistry();
const input = document.querySelector('#source');
const colors = document.querySelector('#colors');
const status = document.querySelector('#status');
const undo = document.querySelector('#undo');
const redo = document.querySelector('#redo');
const definition = document.querySelector('#definition');
const analysisStatus = document.querySelector('#analysis-status');
const declarationList = document.querySelector('#declarations');
let analysis = null;
let preview = null;
const previewPane = document.querySelector('#preview');
const formatStatus = document.querySelector('#format-status');
const apply = document.querySelector('#apply');
let functionAssist = null;

function report(message, error = false) {
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}

function captureSelection() {
  view.captureSelection();
}

function selectionChanged() {
  document.querySelector('#position').textContent = `Selection [${doc.selection[0]}, ${doc.selection[1]})`;
  definition.disabled = !definitionAt(analysis, doc.selection[0]);
  functionAssist?.refresh();
}

function render() {
  view.render();
  document.querySelector('#metrics').textContent = `${doc.source.length} UTF-16 units`;
  undo.disabled = !doc.past.length;
  redo.disabled = !doc.future.length;
}

function changed() {
  analysis = null;
  declarationList.replaceChildren();
  analysisStatus.textContent = 'Source changed. Analyze again for current bindings.';
  if (preview?.ok && preview.revision !== doc.revision) formatStatus.textContent = 'Preview is stale. Generate a new preview; Apply will refuse this one.';
  render();
  report('Edited locally. Source is ready to copy.');
}

const view = installSourceView({ doc, input, colors, onChange: changed, onReport: report, onSelection: selectionChanged, customNames: () => registry.names() });
undo.addEventListener('click', () => { doc.undo(); changed(); input.focus(); });
redo.addEventListener('click', () => { doc.redo(); changed(); input.focus(); });
function selectSpan(span) {
  doc.selection = [span.start, span.end];
  render();
  input.focus();
}
document.querySelector('#analyze').addEventListener('click', () => {
  analysis = analyze(doc.source);
  declarationList.replaceChildren();
  if (!analysis.ok) {
    analysisStatus.textContent = analysis.diagnostic;
    report('Analysis refused. Source is unchanged and copyable.', true);
  } else {
    const external = analysis.reads.filter(r => r.declaration === null).length;
    analysisStatus.textContent = `${analysis.declarations.length} local declarations; ${external} unresolved name reads need external context. This is bounded navigation, not Excel validation.`;
    for (const declaration of analysis.declarations) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.textContent = `${declaration.raw} [${declaration.start}, ${declaration.end})`;
      button.addEventListener('click', () => selectSpan(declaration));
      item.append(button);
      declarationList.append(item);
    }
    report('Analysis complete. Place the caret inside a name and choose Go to definition.');
  }
  captureSelection();
});
definition.addEventListener('click', () => {
  const target = definitionAt(analysis, doc.selection[0]);
  if (target) selectSpan(target);
});
document.querySelector('#format').addEventListener('click', () => {
  preview = createPreview(doc.source, doc.revision);
  previewPane.hidden = !preview.ok;
  previewPane.textContent = preview.ok ? preview.candidate : '';
  apply.disabled = !preview.ok || !preview.edits.length;
  formatStatus.textContent = preview.ok ? (preview.edits.length ? 'Verified layout preview. Apply changes source in one undo step.' : 'Source already has this layout. No changes to apply.') : preview.diagnostic;
  report(preview.ok ? 'Preview generated. Source, selection and undo history are unchanged.' : 'Formatting refused. Source is unchanged and copyable.', !preview.ok);
});
apply.addEventListener('click', () => {
  try {
    applyPreview(doc, preview);
    changed();
    apply.disabled = true;
    formatStatus.textContent = 'Applied. Undo restores the exact previous source and selection.';
    report('Formatting applied as one undo step.');
    input.focus();
  } catch (error) { report(error.message, true); }
});
for (const [id, single] of [['copy', false], ['single', true]]) {
  document.querySelector(`#${id}`).addEventListener('click', async () => {
    try {
      await copySource(doc.source, single, async text => {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable. Use a supported browser on localhost.');
        await navigator.clipboard.writeText(text);
      });
      report('Source copied to the system clipboard.');
    } catch (error) { report(`Copy failed: ${error.message}`, true); }
  });
}
functionAssist = installFunctionAssist({ doc, input, captureSelection, onChange: changed, onReport: report, registry });
installNameManager({ registry, onCatalogChange: render, getEditorSource: () => doc.source, onClose: () => input.focus() });
render();
