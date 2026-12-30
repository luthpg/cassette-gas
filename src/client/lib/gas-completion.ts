import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import {
  ARRAY_CALLBACK_METHODS,
  JS_BUILTIN_TYPES,
  JS_GLOBAL_TYPES,
  JS_KEYWORD_COMPLETIONS,
  type MemberDef,
} from './js-builtins.ts';

export interface GasMemberCompletion {
  n: string;
  k: 'm' | 'p';
  s?: string;
  r?: string;
}

export interface GasCompletionsData {
  globals: Record<string, string>;
  types: Record<string, GasMemberCompletion[]>;
}

interface ChainSegment {
  name: string;
  indexed: boolean;
}

export interface LocalSymbolInfo {
  name: string;
  kind: 'variable' | 'function';
  type?: string;
}

const GAS_TRIGGER_COMPLETIONS: Completion[] = [
  { label: 'doGet', type: 'function', detail: 'Web App GET', info: 'doGet(e)' },
  {
    label: 'doPost',
    type: 'function',
    detail: 'Web App POST',
    info: 'doPost(e)',
  },
  {
    label: 'onOpen',
    type: 'function',
    detail: 'Simple Trigger',
    info: 'onOpen(e)',
  },
  {
    label: 'onEdit',
    type: 'function',
    detail: 'Simple Trigger',
    info: 'onEdit(e)',
  },
  {
    label: 'onInstall',
    type: 'function',
    detail: 'Add-on Trigger',
    info: 'onInstall(e)',
  },
  {
    label: 'onSelectionChange',
    type: 'function',
    detail: 'Simple Trigger',
    info: 'onSelectionChange(e)',
  },
];

let cachedDataPromise: Promise<GasCompletionsData | null> | null = null;

export function loadGasCompletions(): Promise<GasCompletionsData | null> {
  if (!cachedDataPromise) {
    cachedDataPromise = import('../generated/gas-completions.json')
      .then((mod) => (mod.default ?? mod) as GasCompletionsData)
      .catch(() => {
        cachedDataPromise = null;
        return null;
      });
  }
  return cachedDataPromise;
}

function shortTypeName(typeKey: string | undefined): string | undefined {
  if (!typeKey) {
    return undefined;
  }
  const isArray = typeKey.endsWith('[]');
  const base = isArray ? typeKey.slice(0, -2) : typeKey;
  const dotIdx = base.lastIndexOf('.');
  const short = dotIdx >= 0 ? base.slice(dotIdx + 1) : base;
  return isArray ? `${short}[]` : short;
}

function normalizeRuntimeType(typeKey: string): string {
  switch (typeKey) {
    case 'string':
    case 'Char':
      return 'JS.String';
    case 'number':
    case 'Integer':
    case 'Byte':
      return 'JS.Number';
    case 'Date':
      return 'JS.Date';
    case 'Map':
      return 'JS.Map';
    case 'Set':
      return 'JS.Set';
    case 'RegExp':
      return 'JS.RegExp';
    case 'Promise':
      return 'JS.Promise';
    case 'object':
      return 'JS.Object';
    default:
      return typeKey;
  }
}

function getMembersForType(
  typeKey: string,
  data: GasCompletionsData,
): MemberDef[] | undefined {
  if (typeKey.endsWith('[]')) {
    return JS_BUILTIN_TYPES['JS.Array'];
  }
  const normalized = normalizeRuntimeType(typeKey);
  return data.types[normalized] ?? JS_BUILTIN_TYPES[normalized];
}

function resolveMemberReturnType(
  ownerType: string,
  member: MemberDef,
): string | undefined {
  if (!member.r) {
    return undefined;
  }
  if (member.r === 'SELF_ARRAY') {
    return ownerType.endsWith('[]') ? ownerType : 'any[]';
  }
  if (member.r === 'ELEMENT') {
    return ownerType.endsWith('[]') ? ownerType.slice(0, -2) : undefined;
  }
  return member.r;
}

function memberToCompletion(member: MemberDef, ownerType?: string): Completion {
  const isMethod = member.k === 'm';
  const sig = member.s ?? '()';
  const resolvedRet = ownerType
    ? resolveMemberReturnType(ownerType, member)
    : member.r;
  const ret = shortTypeName(resolvedRet);
  const info = isMethod
    ? `${member.n}${sig}${ret ? `: ${ret}` : ''}`
    : `${member.n}${ret ? `: ${ret}` : ''}`;

  const completion: Completion = {
    label: member.n,
    type: isMethod ? 'method' : 'property',
    detail: ret,
    info,
  };

  if (isMethod) {
    completion.apply = (view, _completion, from, to) => {
      const nextChar = view.state.doc.sliceString(to, to + 1);
      if (nextChar === '(') {
        view.dispatch({
          changes: { from, to, insert: member.n },
          selection: { anchor: from + member.n.length },
          scrollIntoView: true,
        });
        return;
      }
      const insert = `${member.n}()`;
      const hasParams = sig !== '()';
      const cursor = hasParams
        ? from + member.n.length + 1
        : from + insert.length;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: cursor },
        scrollIntoView: true,
      });
    };
  }

  return completion;
}

const MAX_CHAIN_SCAN_LEN = 256;

function isIdentChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  );
}

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  );
}

function skipBalancedBackward(
  text: string,
  endIdx: number,
  openCh: string,
  closeCh: string,
): number {
  let i = endIdx - 1;
  let depth = 1;
  while (i > 0 && depth > 0) {
    const ch = text[i - 1];
    if (ch === closeCh) depth++;
    else if (ch === openCh) depth--;
    i--;
  }
  return depth === 0 ? i : -1;
}

/**
 * Parse a member access chain ending at `endIdx` (without trailing `.prefix`).
 * Supports calls `foo(...)` and array indexing `arr[0]`.
 */
function parseChainSegmentsBackward(
  text: string,
  endIdx: number,
): ChainSegment[] | null {
  let i = endIdx;
  const reversedSegments: ChainSegment[] = [];

  while (i > 0) {
    let indexed = false;

    // Skip whitespace around chained calls
    while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) {
      i--;
    }

    // Handle trailing `[...]` indexing and `(...)` calls (in any order, e.g. `search()[0]`)
    let progressed = true;
    while (progressed && i > 0) {
      progressed = false;
      if (text[i - 1] === ']') {
        const nextIdx = skipBalancedBackward(text, i, '[', ']');
        if (nextIdx < 0) {
          return reversedSegments.length > 0
            ? reversedSegments.reverse()
            : null;
        }
        i = nextIdx;
        indexed = true;
        progressed = true;
      } else if (text[i - 1] === ')') {
        const nextIdx = skipBalancedBackward(text, i, '(', ')');
        if (nextIdx < 0) {
          return reversedSegments.length > 0
            ? reversedSegments.reverse()
            : null;
        }
        i = nextIdx;
        progressed = true;
      }
    }

    const segEnd = i;
    while (i > 0 && isIdentChar(text[i - 1])) {
      i--;
    }
    const seg = text.slice(i, segEnd);
    if (!seg || !isIdentStart(seg[0])) {
      break;
    }
    reversedSegments.push({ name: seg, indexed });

    // Skip optional whitespace before `.`
    let dotIdx = i;
    while (
      dotIdx > 0 &&
      (text[dotIdx - 1] === ' ' || text[dotIdx - 1] === '\t')
    ) {
      dotIdx--;
    }
    if (dotIdx > 0 && text[dotIdx - 1] === '.') {
      i = dotIdx - 1;
      // Support optional chaining `?.`
      if (i > 0 && text[i - 1] === '?') {
        i--;
      }
      continue;
    }
    break;
  }

  return reversedSegments.length > 0 ? reversedSegments.reverse() : null;
}

/**
 * Parse a trailing member chain right before the cursor using a linear backward scan.
 */
function parseMemberChain(
  lineBeforeCursor: string,
): { segments: ChainSegment[]; prefix: string } | null {
  const text =
    lineBeforeCursor.length > MAX_CHAIN_SCAN_LEN
      ? lineBeforeCursor.slice(-MAX_CHAIN_SCAN_LEN)
      : lineBeforeCursor;

  let i = text.length;
  const prefixEnd = i;
  while (i > 0 && isIdentChar(text[i - 1])) {
    i--;
  }
  const prefix = text.slice(i, prefixEnd);

  if (i === 0 || text[i - 1] !== '.') {
    return null;
  }
  i--; // consume '.'
  if (i > 0 && text[i - 1] === '?') {
    i--; // consume optional chaining '?'
  }

  const segments = parseChainSegmentsBackward(text, i);
  if (!segments) {
    return null;
  }
  return { segments, prefix };
}

function resolveTypeName(
  rawName: string,
  data: GasCompletionsData,
): string | undefined {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return undefined;
  }
  const isArray = trimmed.endsWith('[]');
  const base = isArray ? trimmed.slice(0, -2).trim() : trimmed;
  const suffix = isArray ? '[]' : '';

  if (data.types[base] || JS_BUILTIN_TYPES[base]) {
    return `${base}${suffix}`;
  }
  const normalized = normalizeRuntimeType(base);
  if (JS_BUILTIN_TYPES[normalized]) {
    return `${normalized}${suffix}`;
  }
  if (data.globals[base]) {
    return `${data.globals[base]}${suffix}`;
  }

  // Match by short name against data.types (e.g. "Spreadsheet" -> "Spreadsheet.Spreadsheet")
  const dotSuffix = `.${base}`;
  for (const key of Object.keys(data.types)) {
    if (key === base || key.endsWith(dotSuffix)) {
      return `${key}${suffix}`;
    }
  }
  return undefined;
}

function resolveChainType(
  segments: ChainSegment[],
  data: GasCompletionsData,
  localSymbols: Map<string, LocalSymbolInfo>,
): string | undefined {
  if (segments.length === 0) {
    return undefined;
  }

  const [root, ...rest] = segments;
  let currentType: string | undefined =
    localSymbols.get(root.name)?.type ??
    data.globals[root.name] ??
    JS_GLOBAL_TYPES[root.name];

  if (!currentType) {
    return undefined;
  }

  if (root.indexed) {
    if (!currentType.endsWith('[]')) {
      return undefined;
    }
    currentType = currentType.slice(0, -2);
  }

  for (const seg of rest) {
    const members = getMembersForType(currentType, data);
    if (!members) {
      return undefined;
    }
    const found = members.find((m) => m.n === seg.name);
    if (!found) {
      return undefined;
    }
    const nextType = resolveMemberReturnType(currentType, found);
    if (!nextType) {
      return undefined;
    }
    currentType = nextType;
    if (seg.indexed) {
      if (!currentType.endsWith('[]')) {
        return undefined;
      }
      currentType = currentType.slice(0, -2);
    }
  }

  return currentType;
}

function inferExpressionType(
  rawExpr: string,
  data: GasCompletionsData,
  localSymbols: Map<string, LocalSymbolInfo>,
): string | undefined {
  const expr = rawExpr
    .replace(/;\s*$/, '')
    .replace(/^await\s+/, '')
    .trim();
  if (!expr) {
    return undefined;
  }

  // Literals & constructors
  if (expr.startsWith('"') || expr.startsWith("'") || expr.startsWith('`')) {
    return 'JS.String';
  }
  if (expr.startsWith('[')) {
    return 'any[]';
  }
  if (expr.startsWith('{')) {
    return 'JS.Object';
  }
  if (/^\d+(?:\.\d+)?$/.test(expr)) {
    return 'JS.Number';
  }
  if (/^\/[^/\n]+\/[gimsuy]*$/.test(expr)) {
    return 'JS.RegExp';
  }

  const newMatch = /^new\s+([A-Za-z_$][\w$]*)\b/.exec(expr);
  if (newMatch) {
    return resolveTypeName(newMatch[1], data);
  }

  // Member chain expression (e.g. SpreadsheetApp.openById(""), ss.getActiveSheet(), threads[0])
  const segments = parseChainSegmentsBackward(expr, expr.length);
  if (!segments) {
    return undefined;
  }
  return resolveChainType(segments, data, localSymbols);
}

const MAX_DOC_SCAN_CHARS = 32_000;

/**
 * Scan document source up to the cursor to collect declared variables, functions,
 * JSDoc annotations, `for...of` bindings, and array callback parameters with inferred types.
 */
export function collectLocalSymbols(
  docText: string,
  data: GasCompletionsData,
): Map<string, LocalSymbolInfo> {
  const symbols = new Map<string, LocalSymbolInfo>();
  const text =
    docText.length > MAX_DOC_SCAN_CHARS
      ? docText.slice(-MAX_DOC_SCAN_CHARS)
      : docText;

  // 1. Collect JSDoc @param {Type} name annotations
  const jsdocParamRe = /@param\s+\{([^}]+)\}\s+([A-Za-z_$][\w$]*)/g;
  for (const m of text.matchAll(jsdocParamRe)) {
    const resolved = resolveTypeName(m[1], data);
    if (resolved) {
      symbols.set(m[2], { name: m[2], kind: 'variable', type: resolved });
    }
  }

  // 2. Collect function declarations & parameters
  const funcDeclRe = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g;
  for (const m of text.matchAll(funcDeclRe)) {
    symbols.set(m[1], { name: m[1], kind: 'function' });
    const params = m[2]
      .split(',')
      .map((p) =>
        p
          .split('=')[0]
          .replace(/^\.\.\./, '')
          .trim(),
      )
      .filter((p) => /^[A-Za-z_$][\w$]*$/.test(p));
    for (const p of params) {
      if (!symbols.has(p)) {
        symbols.set(p, { name: p, kind: 'variable' });
      }
    }
  }

  // 3. Scan statements sequentially so chained variable declarations propagate types
  //    (e.g. const ss = SpreadsheetApp.openById(""); const sheet = ss.getActiveSheet();)
  const varDeclRe =
    /(?:\/\*\*[\s\S]*?@type\s+\{([^}]+)\}[\s\S]*?\*\/\s*)?\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n;]+)/g;
  const forOfRe =
    /\bfor\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s+of\s+([^)\n]+)\)/g;
  const arrayCbRe =
    /\.\s*(map|filter|forEach|find|findIndex|some|every|flatMap)\s*\(\s*(?:async\s+)?(?:\(\s*([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*=>|function\s*\(\s*([A-Za-z_$][\w$]*))/g;

  type ScanEvent =
    | {
        index: number;
        kind: 'var';
        jsdocType?: string;
        name: string;
        expr: string;
      }
    | { index: number; kind: 'forOf'; name: string; iterable: string }
    | {
        index: number;
        kind: 'arrayCb';
        receiverSegments: ChainSegment[];
        param: string;
      };

  const events: ScanEvent[] = [];

  for (const m of text.matchAll(varDeclRe)) {
    events.push({
      index: m.index ?? 0,
      kind: 'var',
      jsdocType: m[1],
      name: m[2],
      expr: m[3],
    });
  }
  for (const m of text.matchAll(forOfRe)) {
    events.push({
      index: m.index ?? 0,
      kind: 'forOf',
      name: m[1],
      iterable: m[2],
    });
  }
  for (const m of text.matchAll(arrayCbRe)) {
    const param = m[2] ?? m[3] ?? m[4];
    const matchIndex = m.index ?? 0;
    if (param && ARRAY_CALLBACK_METHODS.has(m[1])) {
      const receiverSegments = parseChainSegmentsBackward(text, matchIndex);
      if (receiverSegments) {
        events.push({
          index: matchIndex,
          kind: 'arrayCb',
          receiverSegments,
          param,
        });
      }
    }
  }

  events.sort((a, b) => a.index - b.index);

  for (const ev of events) {
    if (ev.kind === 'var') {
      const explicitType = ev.jsdocType
        ? resolveTypeName(ev.jsdocType, data)
        : undefined;
      const inferredType =
        explicitType ?? inferExpressionType(ev.expr, data, symbols);
      symbols.set(ev.name, {
        name: ev.name,
        kind: 'variable',
        type: inferredType ?? symbols.get(ev.name)?.type,
      });
    } else if (ev.kind === 'forOf') {
      const iterType = inferExpressionType(ev.iterable, data, symbols);
      const elemType = iterType?.endsWith('[]')
        ? iterType.slice(0, -2)
        : undefined;
      symbols.set(ev.name, {
        name: ev.name,
        kind: 'variable',
        type: elemType ?? symbols.get(ev.name)?.type,
      });
    } else if (ev.kind === 'arrayCb') {
      const recvType = resolveChainType(ev.receiverSegments, data, symbols);
      const elemType = recvType?.endsWith('[]')
        ? recvType.slice(0, -2)
        : undefined;
      symbols.set(ev.param, {
        name: ev.param,
        kind: 'variable',
        type: elemType ?? symbols.get(ev.param)?.type,
      });
    }
  }

  return symbols;
}

/**
 * Pure helper to resolve GAS & JS completion candidates for a given line prefix and document context.
 */
export function resolveGasCompletions(
  lineBeforeCursor: string,
  data: GasCompletionsData,
  explicit = false,
  docBeforeCursor = '',
): { prefixLength: number; options: Completion[] } | null {
  const localSymbols = docBeforeCursor
    ? collectLocalSymbols(docBeforeCursor, data)
    : new Map<string, LocalSymbolInfo>();

  const chain = parseMemberChain(lineBeforeCursor);
  if (chain) {
    const resolvedType = resolveChainType(chain.segments, data, localSymbols);
    if (!resolvedType) {
      return null;
    }

    const members = getMembersForType(resolvedType, data);
    if (!members || members.length === 0) {
      return null;
    }

    return {
      prefixLength: chain.prefix.length,
      options: members.map((m) => memberToCompletion(m, resolvedType)),
    };
  }

  // Top-level local / GAS / JS global / keyword completion (linear backward scan)
  let wordStart = lineBeforeCursor.length;
  while (wordStart > 0 && isIdentChar(lineBeforeCursor[wordStart - 1])) {
    wordStart--;
  }
  const candidate = lineBeforeCursor.slice(wordStart);
  const word =
    candidate.length > 0 && isIdentStart(candidate[0]) ? candidate : '';
  if (!explicit && word.length < 2) {
    return null;
  }

  const seenLabels = new Set<string>();
  const options: Completion[] = [];

  for (const sym of localSymbols.values()) {
    if (seenLabels.has(sym.name)) continue;
    seenLabels.add(sym.name);
    options.push({
      label: sym.name,
      type: sym.kind,
      detail:
        shortTypeName(sym.type) ?? (sym.kind === 'function' ? 'fn' : 'var'),
      boost: 3,
    });
  }

  for (const [name, typeKey] of Object.entries(data.globals)) {
    if (seenLabels.has(name)) continue;
    seenLabels.add(name);
    options.push({
      label: name,
      type: 'namespace',
      detail: shortTypeName(typeKey) ?? 'GAS',
      boost: 2,
    });
  }

  for (const [name, typeKey] of Object.entries(JS_GLOBAL_TYPES)) {
    if (seenLabels.has(name)) continue;
    seenLabels.add(name);
    options.push({
      label: name,
      type: 'namespace',
      detail: shortTypeName(typeKey)?.replace(/Constructor$/, '') ?? 'JS',
      boost: 1,
    });
  }

  for (const trig of GAS_TRIGGER_COMPLETIONS) {
    if (seenLabels.has(trig.label)) continue;
    seenLabels.add(trig.label);
    options.push(trig);
  }

  for (const kw of JS_KEYWORD_COMPLETIONS) {
    if (seenLabels.has(kw.label)) continue;
    seenLabels.add(kw.label);
    options.push(kw);
  }

  return {
    prefixLength: word.length,
    options,
  };
}

const IGNORED_NODE_NAMES = new Set([
  'String',
  'TemplateString',
  'LineComment',
  'BlockComment',
  'RegExp',
]);

function isInsideStringOrComment(context: CompletionContext): boolean {
  const tree = syntaxTree(context.state);
  let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(
    context.pos,
    -1,
  );
  while (node) {
    if (IGNORED_NODE_NAMES.has(node.name)) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

export async function gasCompletionSource(
  context: CompletionContext,
): Promise<CompletionResult | null> {
  if (isInsideStringOrComment(context)) {
    return null;
  }

  const data = await loadGasCompletions();
  if (!data) {
    return null;
  }

  const line = context.state.doc.lineAt(context.pos);
  const lineBeforeCursor = line.text.slice(0, context.pos - line.from);
  const docBeforeCursor = context.state.doc.sliceString(0, context.pos);
  const resolved = resolveGasCompletions(
    lineBeforeCursor,
    data,
    context.explicit,
    docBeforeCursor,
  );
  if (!resolved) {
    return null;
  }

  return {
    from: context.pos - resolved.prefixLength,
    options: resolved.options,
    validFor: /^[\w$]*$/,
  };
}
