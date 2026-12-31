export function display(source) {
  let text = '';
  const offsets = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\r' && source[i + 1] === '\n') i++;
    text += source[i] === '\r' ? '\n' : source[i];
    offsets.push(i + 1);
  }
  return { text, offsets };
}

export function viewOffset(source, offset) {
  const { offsets } = display(source);
  let i = 0;
  while (i < offsets.length - 1 && offsets[i] < offset) i++;
  return i;
}

export class Document {
  constructor(source = '') {
    this.source = source;
    this.selection = [0, 0];
    this.past = [];
    this.future = [];
    this.revision = 0;
  }
  snapshot() {
    return { source: this.source, selection: [...this.selection] };
  }
  reset(source = '') {
    this.source = source;
    this.selection = [0, 0];
    this.past = [];
    this.future = [];
    this.revision++;
  }
  replace(start, end, text, selection = [start + text.length, start + text.length]) {
    const source = this.source.slice(0, start) + text + this.source.slice(end);
    if (source === this.source) {
      this.selection = [...selection];
      return false;
    }
    this.past.push(this.snapshot());
    this.future = [];
    this.source = source;
    this.selection = [...selection];
    this.revision++;
    return true;
  }
  editView(next, selection, before = null) {
    const previous = display(this.source);
    let start = 0;
    while (start < previous.text.length && start < next.length && previous.text[start] === next[start]) start++;
    let end = previous.text.length;
    let nextEnd = next.length;
    while (end > start && nextEnd > start && previous.text[end - 1] === next[nextEnd - 1]) { end--; nextEnd--; }
    if (before) {
      let [a, b] = before.selection;
      const type = before.inputType;
      if (type.startsWith('delete') && a === b) {
        const count = previous.text.length - next.length;
        if (type.endsWith('Backward')) a -= count;
        else if (type.endsWith('Forward')) b += count;
        else throw new Error('This edit path cannot preserve exact source safely. Use a selection and type or paste.');
      }
      const inserted = next.length - previous.text.length + b - a;
      if (a < 0 || b > previous.text.length || inserted < 0 || previous.text.slice(0, a) + next.slice(a, a + inserted) + previous.text.slice(b) !== next) {
        throw new Error('This edit path cannot preserve exact source safely. Use a selection and type or paste.');
      }
      start = a;
      end = b;
      nextEnd = a + inserted;
    }
    const candidate = this.source.slice(0, previous.offsets[start]) + next.slice(start, nextEnd) + this.source.slice(previous.offsets[end]);
    const offsets = display(candidate).offsets;
    return this.replace(previous.offsets[start], previous.offsets[end], next.slice(start, nextEnd), selection.map(x => offsets[x]));
  }
  undo() { return this.restore(this.past, this.future); }
  redo() { return this.restore(this.future, this.past); }
  restore(from, to) {
    if (!from.length) return false;
    to.push(this.snapshot());
    const next = from.pop();
    this.source = next.source;
    this.selection = next.selection;
    this.revision++;
    return true;
  }
}

export function highlight(source, customNames = new Set()) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const start = i;
    let kind = 'punctuation';
    if (source[i] === '"') {
      kind = 'string';
      i++;
      while (i < source.length) {
        if (source[i++] !== '"') continue;
        if (source[i] === '"') { i++; continue; }
        break;
      }
    } else {
      const rest = source.slice(i);
      const word = /^(?:\$?[A-Za-z_][A-Za-z0-9_.$]*|[\p{L}_][\p{L}\p{N}_.]*)/u.exec(rest);
      const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/.exec(rest);
      if (word) {
        i += word[0].length;
        kind = /^\s*\(/.test(source.slice(i)) ? (customNames.has(word[0].toUpperCase()) ? 'custom-function' : 'function') : /^\$?[A-Za-z]{1,3}\$?\d+$/.test(word[0]) ? 'reference' : 'name';
      } else if (number) { i += number[0].length; kind = 'number'; }
      else { i++; if (/\s/.test(source[start])) kind = 'layout'; }
    }
    tokens.push({ start, end: i, kind });
  }
  return tokens;
}

export function singleLineError(source) {
  if (!source.startsWith('=')) return 'Single-line copy requires a leading equals sign.';
  if (/[\t\r\n\0]/.test(source)) return 'Single-line copy refuses tabs, line breaks and null characters. Use Copy source for exact text.';
  return null;
}

export async function copySource(source, singleLine, writer) {
  const error = singleLine ? singleLineError(source) : null;
  if (error) throw new Error(error);
  await writer(source);
}
