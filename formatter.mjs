import { analyze } from './analysis.mjs';
import { highlight } from './core.mjs';

const approvedPreviews = new WeakSet();
const layout = /^[ \t\r\n]*$/;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function shape(node) {
  if (node.type === 'call') return ['call', node.raw, node.args.map(shape)];
  if (node.type === 'binary') return ['binary', node.operator, shape(node.left), shape(node.right)];
  if (node.value) return [node.type, node.operator ?? '', shape(node.value)];
  return [node.type, node.raw];
}

function bindings(analysis) {
  return [analysis.declarations.map(d => d.raw), analysis.reads.map(r => [r.raw, r.declaration])];
}

function significant(source) {
  return highlight(source).filter(t => t.kind !== 'layout').map(t => source.slice(t.start, t.end)).join('');
}

function plan(analysis) {
  const source = analysis.source;
  const edits = [];
  let hasLet = false;
  function add(start, end, text) {
    const before = source.slice(start, end);
    if (!layout.test(before) || !layout.test(text)) throw new Error('Uncertain formatting boundary.');
    if (before !== text) edits.push({ start, end, text });
  }
  function visit(node, level) {
    if (node.type === 'string' && /[\u0000-\u001f\u007f]/.test(node.raw)) throw new Error('Formatting refuses quoted control characters.');
    if (node.type === 'name' && /^R\d+C\d+$/i.test(node.raw)) throw new Error('Formatting refuses ambiguous R1C1-style names.');
    if (node.type === 'call') {
      const name = node.raw.toUpperCase();
      if (!['LET', 'IF', 'SUM', 'ROUND'].includes(name)) throw new Error(`Formatting does not support ${node.raw}. Source remains copyable.`);
      if ((name === 'IF' && ![2, 3].includes(node.args.length)) || (name === 'ROUND' && node.args.length !== 2) || (name === 'SUM' && !node.args.length)) throw new Error(`Unsupported argument count for ${node.raw}.`);
      if (name === 'LET') {
        hasLet = true;
        const indent = '    '.repeat(level + 1);
        add(node.open + 1, node.args[0].start, '\n' + indent);
        for (let i = 0; i < node.args.length - 1; i++) {
          const start = node.args[i].end;
          const end = node.args[i + 1].start;
          const gap = source.slice(start, end);
          if (!/^[ \t\r\n]*,[ \t\r\n]*$/.test(gap)) throw new Error('Uncertain LET separator.');
          const comma = start + gap.indexOf(',');
          add(start, comma, '');
          add(comma + 1, end, i % 2 === 0 ? '' : '\n' + indent);
        }
        add(node.args.at(-1).end, node.close, '\n' + '    '.repeat(level));
        for (const arg of node.args) visit(arg, level + 1);
      } else for (const arg of node.args) visit(arg, level);
    } else if (node.type === 'binary') {
      visit(node.left, level);
      visit(node.right, level);
    } else if (node.value) visit(node.value, level);
  }
  visit(analysis.root, 0);
  if (!hasLet) throw new Error('Formatting requires a supported formula containing LET.');
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i - 1].end > edits[i].start || edits[i - 1].start === edits[i].start) throw new Error('Overlapping formatting edits refused.');
  }
  return edits;
}

function applyEdits(source, edits) {
  for (const edit of [...edits].reverse()) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}

export function mapOffset(offset, edits) {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.start) break;
    if (offset <= edit.end) return edit.start + delta + (offset === edit.end ? edit.text.length : Math.min(offset - edit.start, edit.text.length));
    delta += edit.text.length - (edit.end - edit.start);
  }
  return offset + delta;
}

export function createPreview(source, revision = 0) {
  try {
    const original = analyze(source);
    if (!original.ok) throw new Error(original.diagnostic);
    const edits = plan(original);
    const candidate = applyEdits(source, edits);
    const checked = analyze(candidate);
    if (!checked.ok || !same(shape(original.root), shape(checked.root)) || !same(bindings(original), bindings(checked)) || significant(source) !== significant(candidate)) throw new Error('Candidate failed source or binding verification.');
    if (plan(checked).length) throw new Error('Candidate was not stable when formatted again.');
    const preview = Object.freeze({ ok: true, source, revision, candidate, edits: Object.freeze(edits.map(Object.freeze)) });
    approvedPreviews.add(preview);
    return preview;
  } catch (error) {
    return { ok: false, source, revision, diagnostic: error.message };
  }
}

export function applyPreview(doc, preview) {
  if (!approvedPreviews.has(preview)) throw new Error('No verified preview to apply.');
  if (doc.revision !== preview.revision || doc.source !== preview.source) throw new Error('Preview is stale. Generate a new preview before applying.');
  return doc.replace(0, doc.source.length, preview.candidate, doc.selection.map(offset => mapOffset(offset, preview.edits)));
}
