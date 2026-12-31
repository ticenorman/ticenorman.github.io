import { functionIndex } from './function-catalog.mjs';

const builtins = new Set(functionIndex.map(entry => entry.name));
const layout = /^[ \t\r\n]*$/;
const referenceShape = /^(?:[A-Za-z]{1,3}\d+|R\d+C\d+|[RC])$/i;
const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

function require(condition, message) {
  if (!condition) throw new Error(message);
}

function trimSpan(source, start, end) {
  while (start < end && /[ \t\r\n]/.test(source[start])) start++;
  while (end > start && /[ \t\r\n]/.test(source[end - 1])) end--;
  return Object.freeze({ start, end });
}

export function extractLambda(source) {
  try {
    require(source.length <= 8192, 'Definitions are limited to 8192 UTF-16 units.');
    require(!source.includes('\0'), 'Definition signatures refuse null characters.');
    for (let i = 0; i < source.length; i++) {
      const unit = source.charCodeAt(i);
      if (unit >= 0xd800 && unit <= 0xdbff) {
        const next = source.charCodeAt(++i);
        require(next >= 0xdc00 && next <= 0xdfff, 'Definition signatures refuse malformed UTF-16.');
      } else require(unit < 0xdc00 || unit > 0xdfff, 'Definition signatures refuse malformed UTF-16.');
    }
    const prefix = /^=[ \t\r\n]*LAMBDA[ \t\r\n]*\(/i.exec(source);
    require(prefix, 'Use a single outer =LAMBDA(parameters, calculation) definition. The draft remains editable.');
    const stack = ['('];
    const spans = [];
    let start = prefix[0].length;
    let quote = null;
    let closed = false;
    for (let i = start; i < source.length; i++) {
      const char = source[i];
      if (quote) {
        if (char === quote) {
          if (source[i + 1] === quote) i++;
          else quote = null;
        }
        continue;
      }
      if (stack.at(-1) === '[') {
        require(char !== "'", 'Complex structured-reference escapes are not supported for signature extraction.');
        if (char === '[') stack.push('[');
        if (char === ']') stack.pop();
      } else if (char === '"' || char === "'") quote = char;
      else if (['(', '[', '{'].includes(char)) stack.push(char);
      else if ([')', ']', '}'].includes(char)) {
        const expected = { ')': '(', ']': '[', '}': '{' }[char];
        require(stack.at(-1) === expected, 'Uncertain or unbalanced definition boundary. Draft kept unchanged.');
        stack.pop();
        if (!stack.length) {
          spans.push(trimSpan(source, start, i));
          require(layout.test(source.slice(i + 1)), 'Refers to must be a single LAMBDA, without invocation or trailing expressions.');
          closed = true;
          break;
        }
      } else if (char === ',' && stack.length === 1) {
        spans.push(trimSpan(source, start, i));
        start = i + 1;
      } else if (char === ';' && stack.length === 1) throw new Error('Signature extraction supports comma-separated English LAMBDA headers.');
      require(stack.length <= 64, 'Definition signature nesting is limited to 64.');
    }
    require(closed && !quote, 'Finish the quoted text and outer LAMBDA boundary before saving. Draft kept unchanged.');
    require(spans.at(-1).end > spans.at(-1).start, 'LAMBDA needs a nonempty calculation segment.');
    const parameterSpans = spans.slice(0, -1);
    const parameters = parameterSpans.map(span => source.slice(span.start, span.end));
    const names = new Set();
    for (const name of parameters) {
      require(identifier.test(name) && !referenceShape.test(name), 'Parameters must use supported ASCII identifiers, excluding reference shapes and R/C.');
      require(!names.has(name.toUpperCase()), 'LAMBDA parameters must be unique, ignoring case.');
      names.add(name.toUpperCase());
    }
    return Object.freeze({ ok: true, source, parameters: Object.freeze(parameters), parameterSpans: Object.freeze(parameterSpans), bodySpan: spans.at(-1) });
  } catch (error) {
    return { ok: false, source, diagnostic: error.message };
  }
}

export class LambdaRegistry {
  constructor() {
    this.records = new Map();
    this.revision = 0;
    this.nextId = 1;
    this.past = [];
    this.future = [];
  }
  entries() {
    return Object.freeze([...this.records.values()].sort((a, b) => a.name.toUpperCase().localeCompare(b.name.toUpperCase(), 'en')));
  }
  find(name) { return [...this.records.values()].find(entry => entry.name.toUpperCase() === name.toUpperCase()) ?? null; }
  get(id) { return this.records.get(id) ?? null; }
  names() { return new Set(this.entries().map(entry => entry.name.toUpperCase())); }
  checkpoint() {
    this.past.push([...this.records.values()]);
    this.future = [];
  }
  save({ id = null, name, source, description = '' }, expected = null) {
    const previous = id === null ? null : this.get(id);
    require(id === null ? expected === null : previous !== null && previous === expected, 'The saved name changed. Reload it before saving this draft; the draft is unchanged.');
    require(name.length <= 128 && /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name) && !referenceShape.test(name), 'Use a supported ASCII name up to 128 units; reference shapes and R/C are excluded.');
    require(!builtins.has(name.toUpperCase()), 'A custom name cannot replace a built-in function.');
    require(description.length <= 1000, 'Descriptions are limited to 1000 UTF-16 units.');
    const duplicate = this.find(name);
    require(!duplicate || duplicate.id === id, 'That name is already defined, ignoring case.');
    require(id !== null || this.records.size < 100, 'This tab supports at most 100 custom names.');
    const signature = extractLambda(source);
    require(signature.ok, signature.diagnostic);
    if (previous && previous.name === name && previous.source === source && previous.description === description) return previous;
    this.checkpoint();
    const entry = Object.freeze({ id: id ?? this.nextId++, name, source, description, parameters: signature.parameters });
    this.records.set(entry.id, entry);
    this.revision++;
    return entry;
  }
  remove(id, expected) {
    require(this.get(id) !== null && this.get(id) === expected, 'The selected name changed. Refresh the list before deleting.');
    this.checkpoint();
    this.records.delete(id);
    this.revision++;
  }
  undo() { return this.restore(this.past, this.future); }
  redo() { return this.restore(this.future, this.past); }
  restore(from, to) {
    if (!from.length) return false;
    to.push([...this.records.values()]);
    this.records = new Map(from.pop().map(entry => [entry.id, entry]));
    this.revision++;
    return true;
  }
}
