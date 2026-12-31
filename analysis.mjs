const fail = message => { throw new Error(message); };

function guard(source) {
  if (!source.startsWith('=')) fail('Analysis requires a leading equals sign.');
  if (source.length > 8192) fail('Analysis is limited to 8192 UTF-16 units.');
  if (source.includes('\0')) fail('Analysis refuses null characters.');
  for (let i = 0; i < source.length; i++) {
    const unit = source.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = source.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail('Analysis refuses malformed UTF-16.');
    } else if (unit >= 0xdc00 && unit <= 0xdfff) fail('Analysis refuses malformed UTF-16.');
  }
}

function lex(source) {
  const tokens = [];
  let depth = 0;
  let i = 1;
  while (i < source.length) {
    if (/[ \t\r\n]/.test(source[i])) { i++; continue; }
    const start = i;
    let type;
    if (source[i] === '"') {
      type = 'string';
      i++;
      let closed = false;
      while (i < source.length) {
        if (source[i++] !== '"') continue;
        if (source[i] === '"') { i++; continue; }
        closed = true;
        break;
      }
      if (!closed) fail('Unfinished quoted text. Keep editing; source is unchanged.');
    } else {
      const rest = source.slice(i);
      const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/.exec(rest);
      const word = /^\$?[A-Za-z_][A-Za-z0-9_$]*/.exec(rest);
      const operator = /^(?:<>|<=|>=|[+\-*/^&%=<>() ,])/.exec(rest);
      if (number) { type = 'number'; i += number[0].length; }
      else if (word) { type = 'word'; i += word[0].length; }
      else if (operator) { type = 'punctuation'; i += operator[0].length; }
      else fail(`Unsupported syntax at UTF-16 offset ${i}. Source remains copyable.`);
    }
    const raw = source.slice(start, i);
    if (raw === '(' && ++depth > 64) fail('Analysis nesting is limited to 64.');
    if (raw === ')') depth--;
    tokens.push({ type, raw, start, end: i });
  }
  tokens.push({ type: 'end', raw: '', start: source.length, end: source.length });
  return tokens;
}

const precedence = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

function parse(source) {
  const tokens = lex(source);
  let index = 0;
  const peek = () => tokens[index];
  const take = raw => {
    const token = tokens[index++];
    if (token.raw !== raw) fail(`Expected ${raw} at UTF-16 offset ${token.start}. Incomplete or unsupported formula.`);
    return token;
  };
  function expression(minimum = 0, depth = 0) {
    if (depth > 64) fail('Analysis nesting is limited to 64.');
    let token = tokens[index++];
    let node;
    if (token.raw === '+' || token.raw === '-') {
      const value = expression(5, depth + 1);
      node = { type: 'unary', operator: token.raw, value, start: token.start, end: value.end };
    } else if (token.raw === '(') {
      const value = expression(0, depth + 1);
      const close = take(')');
      node = { type: 'group', value, start: token.start, end: close.end };
    } else if (token.type === 'number' || token.type === 'string') {
      node = { type: token.type, raw: token.raw, start: token.start, end: token.end };
    } else if (token.type === 'word') {
      if (peek().raw === '(') {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(token.raw)) fail('Unsupported function spelling.');
        if (token.raw.toUpperCase() === 'LAMBDA') fail('LAMBDA navigation is outside this editor’s supported scope.');
        const open = take('(');
        const args = [];
        if (peek().raw !== ')') {
          args.push(expression(0, depth + 1));
          while (peek().raw === ',') { take(','); args.push(expression(0, depth + 1)); }
        }
        const close = take(')');
        node = { type: 'call', raw: token.raw, nameEnd: token.end, args, start: token.start, open: open.start, end: close.end, close: close.start };
      } else {
        const reference = /^\$?[A-Za-z]{1,3}\$?[1-9]\d*$/.test(token.raw);
        if (!reference && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(token.raw)) fail('Unsupported name or reference.');
        node = { type: reference ? 'reference' : 'name', raw: token.raw, start: token.start, end: token.end };
      }
    } else fail(`Expected a scalar expression at UTF-16 offset ${token.start}. Keep editing; source is unchanged.`);
    while (true) {
      token = peek();
      if (token.raw === '%') {
        index++;
        node = { type: 'postfix', operator: '%', value: node, start: node.start, end: token.end };
        continue;
      }
      const rank = precedence[token.raw];
      if (rank === undefined || rank < minimum) break;
      index++;
      const right = expression(rank + (token.raw === '^' ? 0 : 1), depth + 1);
      node = { type: 'binary', operator: token.raw, left: node, right, start: node.start, end: right.end };
    }
    return node;
  }
  const root = expression();
  if (peek().type !== 'end') fail(`Ambiguous or unsupported syntax at UTF-16 offset ${peek().start}. No navigation or transformation.`);
  return root;
}

export function analyze(source) {
  try {
    guard(source);
    const root = parse(source);
    const declarations = [];
    const reads = [];
    function visit(node, environment) {
      if (node.type === 'name') {
        reads.push({ start: node.start, end: node.end, raw: node.raw, declaration: environment.get(node.raw.toUpperCase()) ?? null });
      } else if (node.type === 'call') {
        if (node.raw.toUpperCase() === 'LET') {
          if (node.args.length < 3 || node.args.length % 2 !== 1) fail('LET requires name/value pairs and a final expression.');
          const local = new Map(environment);
          for (let i = 0; i < node.args.length - 1; i += 2) {
            const name = node.args[i];
            if (name.type !== 'name' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.raw) || /^[RC]$/i.test(name.raw)) fail('Unsupported LET declaration name. Use ASCII names other than R or C.');
            visit(node.args[i + 1], local);
            const declaration = { id: declarations.length, raw: name.raw, start: name.start, end: name.end };
            declarations.push(declaration);
            local.set(name.raw.toUpperCase(), declaration.id);
          }
          visit(node.args.at(-1), local);
        } else {
          for (const arg of node.args) visit(arg, environment);
        }
      } else if (node.type === 'binary') {
        visit(node.left, environment);
        visit(node.right, environment);
      } else if (node.value) visit(node.value, environment);
    }
    visit(root, new Map());
    return { ok: true, source, root, declarations, reads };
  } catch (error) {
    return { ok: false, source, diagnostic: error.message, declarations: [], reads: [] };
  }
}

export function definitionAt(analysis, offset) {
  if (!analysis?.ok) return null;
  const declaration = analysis.declarations.find(d => d.start <= offset && offset < d.end);
  if (declaration) return declaration;
  const read = analysis.reads.find(r => r.start <= offset && offset < r.end);
  return read?.declaration == null ? null : analysis.declarations[read.declaration];
}
