import { functionIndex } from './function-catalog.mjs';
import { functionHelp } from './function-help.mjs';

const byName = new Map(functionIndex.map(entry => [entry.name, entry]));
const issuedSuggestions = new WeakSet();

function customEntry(record) {
  return Object.freeze({ name: record.name, custom: true, parameters: record.parameters, description: record.description });
}

export function helpFor(entry) {
  return entry.custom ? { parameters: entry.parameters, summary: entry.description || 'Custom named LAMBDA in this tab. Body is not validated or evaluated.' } : functionHelp.get(entry.name) ?? null;
}

function scan(source, limit) {
  const tokens = [];
  const stack = [];
  const calls = [];
  let i = 0;
  let uncertain = false;
  while (i < limit) {
    const start = i;
    const char = source[i];
    if (/\s/.test(char)) { i++; continue; }
    if (char === '"' || char === "'") {
      i++;
      let closed = false;
      while (i < limit) {
        if (source[i] !== char) { i++; continue; }
        if (source[i + 1] === char) { i += 2; continue; }
        i++;
        closed = true;
        break;
      }
      if (!closed || i > limit) return { tokens, stack, calls, blocked: true, uncertain };
      tokens.push({ type: 'atom', raw: source.slice(start, i), start, end: i });
      continue;
    }
    if (char === '[') {
      let depth = 1;
      i++;
      while (i < limit && depth) {
        if (source[i] === '[') depth++;
        if (source[i] === ']') depth--;
        i++;
      }
      if (depth) return { tokens, stack, calls, blocked: true, uncertain };
      tokens.push({ type: 'atom', raw: source.slice(start, i), start, end: i });
      continue;
    }
    const rest = source.slice(i, limit);
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/.exec(rest);
    const word = /^[\p{L}_\\$][\p{L}\p{N}_.\\$]*/u.exec(rest);
    if (number || word) {
      const raw = (number || word)[0];
      i += raw.length;
      tokens.push({ type: number ? 'atom' : 'word', raw, start, end: i });
      continue;
    }
    if (char === '(') {
      const previous = tokens.at(-1);
      const name = previous?.type === 'word' && tokens.at(-2)?.raw !== '!' ? previous.raw.toUpperCase() : null;
      const frame = { kind: name ? 'call' : 'group', name, open: i, argument: 0, closed: false };
      stack.push(frame);
      if (name) calls.push(frame);
    } else if (char === '{') stack.push({ kind: 'array' });
    else if (char === ')' || char === '}') {
      const frame = stack.at(-1);
      if (!frame || (char === '}' ? frame.kind !== 'array' : frame.kind === 'array')) uncertain = true;
      else {
        stack.pop();
        frame.closed = true;
        frame.argumentCount = tokens.at(-1)?.raw === '(' ? 0 : frame.argument + 1;
      }
    } else if (char === ',') {
      if (stack.at(-1)?.kind === 'call') stack.at(-1).argument++;
      else if (stack.at(-1)?.kind !== 'array') uncertain = true;
    } else if (char === ';' && stack.at(-1)?.kind !== 'array') uncertain = true;
    else if (!/[=+\-*/^&%<>!:#;]/.test(char)) uncertain = true;
    tokens.push({ type: 'punctuation', raw: char, start, end: ++i });
  }
  return { tokens, stack, calls, blocked: false, uncertain };
}

function argumentCount(source, open) {
  return scan(source, source.length).calls.find(frame => frame.open === open && frame.closed)?.argumentCount ?? null;
}

function validSource(source, caret) {
  return source.startsWith('=') && source.length <= 8192 && Number.isInteger(caret) && caret >= 1 && caret <= source.length;
}

export function suggestFunctions(source, selection, { explicit = false, revision = 0, registry = null } = {}) {
  const [caret, end] = selection;
  if (caret !== end || !validSource(source, caret)) return null;
  if (caret < source.length && /[\p{L}\p{N}_.$\\]/u.test(source[caret])) return null;
  const next = source.slice(caret).match(/^\s*(\S)/)?.[1];
  if (next && !/[(),+\-*/^&%=<>;]/.test(next)) return null;
  let start = caret;
  while (start > 0 && /[A-Za-z0-9_.]/.test(source[start - 1])) start--;
  const prefix = source.slice(start, caret);
  if ((!prefix && !explicit) || (prefix && !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(prefix))) return null;
  const context = scan(source, start);
  if (context.blocked || context.uncertain || context.stack.some(frame => frame.kind === 'array')) return null;
  const previous = context.tokens.at(-1);
  if (!previous || !['=', '(', ',', '+', '-', '*', '/', '^', '&', '<', '>'].includes(previous.raw)) return null;
  const call = context.stack.findLast(frame => frame.kind === 'call');
  if (call?.name === 'LET' && call.argument % 2 === 0) {
    const count = argumentCount(source, call.open);
    if (call.argument === 0 || (count !== null && call.argument !== count - 1)) return null;
    if (count === null && next !== '(' && !explicit) return null;
  }
  if (call?.name === 'LAMBDA') {
    const count = argumentCount(source, call.open);
    if (count !== null && call.argument !== count - 1) return null;
    if (count === null && next !== '(' && !explicit) return null;
  }
  const catalog = registry ? [...functionIndex, ...registry.entries().map(customEntry)].sort((a, b) => a.name.toUpperCase().localeCompare(b.name.toUpperCase(), 'en')) : functionIndex;
  const matches = catalog.filter(entry => entry.name.toUpperCase().startsWith(prefix.toUpperCase()));
  if (!matches.length) return null;
  const result = Object.freeze({ source, revision, registry, registryRevision: registry?.revision, start, end: caret, prefix, selection: Object.freeze([...selection]), items: Object.freeze(matches.slice(0, 8)), total: matches.length });
  issuedSuggestions.add(result);
  return result;
}

export function acceptSuggestion(doc, suggestions, name) {
  if (!issuedSuggestions.has(suggestions) || !suggestions.items.some(entry => entry.name === name)) throw new Error('Choose a current function suggestion.');
  if (doc.source !== suggestions.source || doc.revision !== suggestions.revision || doc.selection.some((offset, i) => offset !== suggestions.selection[i])) throw new Error('Function suggestions are stale. Request them again at the current caret.');
  if (suggestions.registry?.revision !== suggestions.registryRevision) throw new Error('Named functions changed. Request fresh suggestions before inserting.');
  const following = doc.source.slice(suggestions.end).match(/^[ \t\r\n]*\(/)?.[0];
  const text = name + (following ? '' : '(');
  const caret = suggestions.start + name.length + (following ? following.length : 1);
  return doc.replace(suggestions.start, suggestions.end, text, [caret, caret]);
}

export function signatureAt(source, caret, { registry = null } = {}) {
  if (!validSource(source, caret)) return null;
  const context = scan(source, caret);
  if (context.uncertain) return null;
  const call = context.stack.findLast(frame => frame.kind === 'call');
  const record = call && registry?.find(call.name);
  const entry = record ? customEntry(record) : call && byName.get(call.name);
  if (!entry) return null;
  const help = helpFor(entry);
  const argument = help?.parameters.length === 0 ? null : call.argument + 1;
  let parameter = help?.parameters[call.argument] ?? null;
  if (help?.parameters.at(-1) === '…' && call.argument >= help.parameters.length - 1) parameter = 'repeated argument';
  if (call.name === 'LET') {
    const count = argumentCount(source, call.open);
    parameter = count !== null && call.argument === count - 1 ? 'calculation' : call.argument % 2 ? 'value' : call.argument === 0 || count !== null ? 'name' : 'name or final calculation';
  }
  if (call.name === 'LAMBDA') parameter = 'parameter or calculation; see full syntax';
  return { entry, help, argument, parameter };
}
