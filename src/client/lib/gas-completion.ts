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
  indexDepth: number;
  called: boolean;
  isNew?: boolean;
}

export interface LocalSymbolInfo {
  name: string;
  kind: 'variable' | 'function';
  type?: string;
}

const JS_CALL_RETURN_TYPES: Record<string, string> = {
  String: 'JS.String',
  Number: 'JS.Number',
  Boolean: 'boolean',
  Array: 'any[]',
  Object: 'JS.Object',
  Date: 'JS.String',
  RegExp: 'JS.RegExp',
};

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

function ownGet<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function shortTypeName(typeKey: string | undefined): string | undefined {
  if (!typeKey) {
    return undefined;
  }
  let base = typeKey;
  let arraySuffix = '';
  while (base.endsWith('[]')) {
    base = base.slice(0, -2);
    arraySuffix += '[]';
  }
  const dotIdx = base.lastIndexOf('.');
  const short = dotIdx >= 0 ? base.slice(dotIdx + 1) : base;
  return `${short}${arraySuffix}`;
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
    return ownGet(JS_BUILTIN_TYPES, 'JS.Array');
  }
  const normalized = normalizeRuntimeType(typeKey);
  return ownGet(data.types, normalized) ?? ownGet(JS_BUILTIN_TYPES, normalized);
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

function skipBalancedForward(
  text: string,
  startIdx: number,
  openCh: string,
  closeCh: string,
): number {
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Parse a member access chain ending at `endIdx` (without trailing `.prefix`).
 * Supports calls `foo(...)` and multi-dimensional array indexing `arr[0][1]`.
 */
function parseChainSegmentsBackward(
  text: string,
  endIdx: number,
): ChainSegment[] | null {
  let i = endIdx;
  const reversedSegments: ChainSegment[] = [];

  while (i > 0) {
    let indexDepth = 0;
    let called = false;

    while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) {
      i--;
    }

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
        indexDepth++;
        progressed = true;
      } else if (text[i - 1] === ')') {
        const nextIdx = skipBalancedBackward(text, i, '(', ')');
        if (nextIdx < 0) {
          return reversedSegments.length > 0
            ? reversedSegments.reverse()
            : null;
        }
        i = nextIdx;
        called = true;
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

    let dotIdx = i;
    while (
      dotIdx > 0 &&
      (text[dotIdx - 1] === ' ' || text[dotIdx - 1] === '\t')
    ) {
      dotIdx--;
    }
    if (dotIdx > 0 && text[dotIdx - 1] === '.') {
      reversedSegments.push({ name: seg, indexDepth, called });
      i = dotIdx - 1;
      if (i > 0 && text[i - 1] === '?') {
        i--;
      }
      continue;
    }

    // Check if the root segment is preceded by `new ` (e.g. `new Date().`)
    const isNew =
      dotIdx >= 3 &&
      text.slice(dotIdx - 3, dotIdx) === 'new' &&
      (dotIdx === 3 || !isIdentChar(text[dotIdx - 4]));
    reversedSegments.push({ name: seg, indexDepth, called, isNew });
    break;
  }

  return reversedSegments.length > 0 ? reversedSegments.reverse() : null;
}

/**
 * Parse a trailing member chain right before the cursor using a linear backward scan.
 */
function parseMemberChain(lineBeforeCursor: string): {
  segments: ChainSegment[] | null;
  prefix: string;
  receiverText: string;
} | null {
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

  const receiverText = text.slice(0, i).trim();
  const segments = parseChainSegmentsBackward(text, i);
  if (!segments && !receiverText) {
    return null;
  }
  return { segments, prefix, receiverText };
}

function peelArrayDimensions(
  typeKey: string,
  count: number,
): string | undefined {
  let current = typeKey;
  for (let i = 0; i < count; i++) {
    if (!current.endsWith('[]')) {
      return undefined;
    }
    current = current.slice(0, -2);
  }
  return current;
}

function resolveTypeName(
  rawName: string,
  data: GasCompletionsData,
): string | undefined {
  const trimmed = rawName.trim().replace(/^GoogleAppsScript\./, '');
  if (!trimmed) {
    return undefined;
  }
  let base = trimmed;
  let suffix = '';
  while (base.endsWith('[]')) {
    base = base.slice(0, -2).trim();
    suffix += '[]';
  }

  if (ownGet(data.types, base) || ownGet(JS_BUILTIN_TYPES, base)) {
    return `${base}${suffix}`;
  }
  const normalized = normalizeRuntimeType(base);
  if (ownGet(JS_BUILTIN_TYPES, normalized)) {
    return `${normalized}${suffix}`;
  }
  const globalType = ownGet(data.globals, base);
  if (globalType) {
    return `${globalType}${suffix}`;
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

function resolveChainFromBaseType(
  baseType: string,
  rest: ChainSegment[],
  data: GasCompletionsData,
): string | undefined {
  let currentType: string | undefined = baseType;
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
    currentType =
      seg.indexDepth > 0
        ? peelArrayDimensions(nextType, seg.indexDepth)
        : nextType;
    if (!currentType) {
      return undefined;
    }
  }
  return currentType;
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
  let currentType: string | undefined = root.isNew
    ? resolveTypeName(root.name, data)
    : localSymbols.get(root.name)?.type;
  if (!currentType) {
    if (root.called) {
      currentType = ownGet(JS_CALL_RETURN_TYPES, root.name);
    }
    if (!currentType) {
      currentType =
        ownGet(data.globals, root.name) ?? ownGet(JS_GLOBAL_TYPES, root.name);
    }
  }

  if (!currentType) {
    return undefined;
  }

  if (root.indexDepth > 0) {
    currentType = peelArrayDimensions(currentType, root.indexDepth);
    if (!currentType) {
      return undefined;
    }
  }

  return resolveChainFromBaseType(currentType, rest, data);
}

function parseLeadingLiteralOrConstructor(
  expr: string,
  data: GasCompletionsData,
): { baseType: string; restIndex: number } | null {
  // Quoted string / template literal
  if (expr[0] === '"' || expr[0] === "'" || expr[0] === '`') {
    const q = expr[0];
    for (let i = 1; i < expr.length; i++) {
      if (expr[i] === '\\') {
        i++;
        continue;
      }
      if (expr[i] === q) {
        return { baseType: 'JS.String', restIndex: i + 1 };
      }
    }
    return null;
  }

  // Array literal
  if (expr[0] === '[') {
    const end = skipBalancedForward(expr, 0, '[', ']');
    return end >= 0 ? { baseType: 'any[]', restIndex: end + 1 } : null;
  }

  // Object literal
  if (expr[0] === '{') {
    const end = skipBalancedForward(expr, 0, '{', '}');
    return end >= 0 ? { baseType: 'JS.Object', restIndex: end + 1 } : null;
  }

  // Numeric literal
  const numMatch = /^\d+(?:\.\d+)?/.exec(expr);
  if (numMatch) {
    return { baseType: 'JS.Number', restIndex: numMatch[0].length };
  }

  // Regex literal
  const regexMatch =
    /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^[/\\\n])+\/[dgimsuvy]*/.exec(expr);
  if (regexMatch) {
    return { baseType: 'JS.RegExp', restIndex: regexMatch[0].length };
  }

  // Constructor call: `new Date(...)`, `new Map()`, etc.
  const newMatch = /^new\s+([A-Za-z_$][\w$]*)\s*/.exec(expr);
  if (newMatch) {
    const resolved = resolveTypeName(newMatch[1], data);
    if (!resolved) {
      return null;
    }
    let restIndex = newMatch[0].length;
    if (expr[restIndex] === '(') {
      const endParen = skipBalancedForward(expr, restIndex, '(', ')');
      if (endParen < 0) {
        return null;
      }
      restIndex = endParen + 1;
    }
    return { baseType: resolved, restIndex };
  }

  return null;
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

  // Handle literals & constructors (including chained methods like `"a,b".split(",")` or `new Date().toISOString()`)
  const leading = parseLeadingLiteralOrConstructor(expr, data);
  if (leading) {
    const tail = expr.slice(leading.restIndex).trim();
    if (!tail) {
      return leading.baseType;
    }
    if (tail.startsWith('.') || tail.startsWith('?.')) {
      const chainStart = tail.startsWith('?.') ? 2 : 1;
      const tailChain = tail.slice(chainStart);
      const segments = parseChainSegmentsBackward(tailChain, tailChain.length);
      if (!segments) {
        return undefined;
      }
      return resolveChainFromBaseType(leading.baseType, segments, data);
    }
    return undefined;
  }

  // Member chain expression (e.g. SpreadsheetApp.openById(""), ss.getActiveSheet(), threads[0])
  const segments = parseChainSegmentsBackward(expr, expr.length);
  if (!segments) {
    return undefined;
  }
  return resolveChainType(segments, data, localSymbols);
}

interface ScanLexState {
  quote: '"' | "'" | null;
  inBlockComment: boolean;
  isJsDoc: boolean;
  templateStack: number[];
}

function advanceLexStatePrefix(source: string, endIdx: number): ScanLexState {
  let quote: '"' | "'" | null = null;
  let inBlockComment = false;
  let isJsDoc = false;
  const templateStack: number[] = [];
  let i = 0;

  while (i < endIdx) {
    const ch = source[i];
    const next = i + 1 < endIdx ? source[i + 1] : '';

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        isJsDoc = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote || ch === '\n') {
        quote = null;
      }
      i++;
      continue;
    }

    const inTemplateChars =
      templateStack.length > 0 &&
      templateStack[templateStack.length - 1] === -1;

    if (inTemplateChars) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        templateStack.pop();
        i++;
        continue;
      }
      if (ch === '$' && next === '{') {
        templateStack[templateStack.length - 1] = 0;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      i = nl < 0 || nl >= endIdx ? endIdx : nl + 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      isJsDoc = source[i + 2] === '*' && source[i + 3] !== '/';
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }

    if (ch === '`') {
      templateStack.push(-1);
      i++;
      continue;
    }

    const inTemplateExpr =
      templateStack.length > 0 && templateStack[templateStack.length - 1] >= 0;
    if (inTemplateExpr) {
      if (ch === '{') {
        templateStack[templateStack.length - 1]++;
      } else if (ch === '}') {
        if (templateStack[templateStack.length - 1] === 0) {
          templateStack[templateStack.length - 1] = -1;
        } else {
          templateStack[templateStack.length - 1]--;
        }
      }
    }

    i++;
  }

  return { quote, inBlockComment, isJsDoc, templateStack };
}

/**
 * Mask prose inside a JSDoc comment body (`/** ... *\/`) while preserving
 * `@param {Type} name` and `@type {Type}` tags plus newlines and character offsets.
 */
function maskJsDocBodySegment(
  chars: string[],
  bodyStart: number,
  bodyEnd: number,
): void {
  const segment = chars.slice(bodyStart, bodyEnd).join('');
  const keep = new Uint8Array(segment.length);
  const tagRe = /@param\s+\{[^}]+\}\s+[A-Za-z_$][\w$]*|@type\s+\{[^}]+\}/g;
  for (const m of segment.matchAll(tagRe)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    for (let k = start; k < end; k++) {
      keep[k] = 1;
    }
  }
  for (let k = 0; k < segment.length; k++) {
    if (!keep[k] && chars[bodyStart + k] !== '\n') {
      chars[bodyStart + k] = ' ';
    }
  }
}

/**
 * Mask line comments (`//...`), non-JSDoc block comments (`/*...*\/`),
 * JSDoc prose outside `@param`/`@type`, normal string contents, and
 * template literal contents with spaces while preserving character offsets.
 */
function maskNonCodeForScan(
  source: string,
  initialState?: ScanLexState,
): string {
  const chars = source.split('');
  let i = 0;
  let quote: '"' | "'" | null = initialState?.quote ?? null;
  let inBlockComment = initialState?.inBlockComment ?? false;
  let isJsDoc = initialState?.isJsDoc ?? false;
  const templateStack: number[] = initialState
    ? [...initialState.templateStack]
    : [];

  while (i < chars.length) {
    const ch = chars[i];
    const next = chars[i + 1];

    if (inBlockComment) {
      const bodyStart = i;
      while (i < chars.length) {
        if (chars[i] === '*' && chars[i + 1] === '/') {
          if (isJsDoc) {
            maskJsDocBodySegment(chars, bodyStart, i);
          } else {
            chars[i] = ' ';
            chars[i + 1] = ' ';
          }
          i += 2;
          inBlockComment = false;
          isJsDoc = false;
          break;
        }
        if (!isJsDoc && chars[i] !== '\n') {
          chars[i] = ' ';
        }
        i++;
      }
      if (inBlockComment && isJsDoc) {
        maskJsDocBodySegment(chars, bodyStart, chars.length);
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        if (chars[i] !== '\n') chars[i] = ' ';
        if (i + 1 < chars.length && chars[i + 1] !== '\n') chars[i + 1] = ' ';
        i += 2;
        continue;
      }
      if (ch === quote || ch === '\n') {
        quote = null;
        i++;
        continue;
      }
      chars[i] = ' ';
      i++;
      continue;
    }

    const inTemplateChars =
      templateStack.length > 0 &&
      templateStack[templateStack.length - 1] === -1;

    if (inTemplateChars) {
      if (ch === '\\') {
        if (chars[i] !== '\n') chars[i] = ' ';
        if (i + 1 < chars.length && chars[i + 1] !== '\n') chars[i + 1] = ' ';
        i += 2;
        continue;
      }
      if (ch === '`') {
        templateStack.pop();
        i++;
        continue;
      }
      if (ch === '$' && next === '{') {
        templateStack[templateStack.length - 1] = 0;
        i += 2;
        continue;
      }
      if (ch !== '\n') {
        chars[i] = ' ';
      }
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < chars.length && chars[i] !== '\n') {
        chars[i] = ' ';
        i++;
      }
      continue;
    }

    // Block comment (keep JSDoc `/** ... */` delimiters and @param/@type intact)
    if (ch === '/' && next === '*') {
      isJsDoc = chars[i + 2] === '*' && chars[i + 3] !== '/';
      if (!isJsDoc) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
      } else {
        i += 3;
      }
      inBlockComment = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }

    if (ch === '`') {
      templateStack.push(-1);
      i++;
      continue;
    }

    const inTemplateExpr =
      templateStack.length > 0 && templateStack[templateStack.length - 1] >= 0;
    if (inTemplateExpr) {
      if (ch === '{') {
        templateStack[templateStack.length - 1]++;
      } else if (ch === '}') {
        if (templateStack[templateStack.length - 1] === 0) {
          templateStack[templateStack.length - 1] = -1;
        } else {
          templateStack[templateStack.length - 1]--;
        }
      }
    }

    i++;
  }

  return chars.join('');
}

const MAX_INIT_EXPR_CHARS = 8192;

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'new',
  'case',
  'yield',
  'await',
  'throw',
]);

function canStartRegexInExpr(
  source: string,
  startIdx: number,
  slashIdx: number,
): boolean {
  let k = slashIdx - 1;
  while (k >= startIdx && /\s/.test(source[k])) {
    k--;
  }
  if (k < startIdx) {
    return true;
  }
  const prev = source[k];
  if (/[([{,;:?=!&|^~+\-*%<>]/.test(prev)) {
    return true;
  }
  if (/[A-Za-z0-9_$]/.test(prev)) {
    let wordStart = k;
    while (
      wordStart > startIdx &&
      /[A-Za-z0-9_$]/.test(source[wordStart - 1])
    ) {
      wordStart--;
    }
    return REGEX_PRECEDING_KEYWORDS.has(source.slice(wordStart, k + 1));
  }
  return false;
}

/**
 * Extract an initializer expression starting at `startIdx`, spanning multiple lines
 * while parentheses/brackets/braces or quotes remain open.
 */
function extractInitializerExpr(source: string, startIdx: number): string {
  const limit = Math.min(source.length, startIdx + MAX_INIT_EXPR_CHARS);
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;
  let i = startIdx;

  while (i < limit) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '/' && canStartRegexInExpr(source, startIdx, i)) {
      let r = i + 1;
      let inClass = false;
      let closed = false;
      while (r < limit && source[r] !== '\n') {
        const rch = source[r];
        if (rch === '\\') {
          r += 2;
          continue;
        }
        if (rch === '[') {
          inClass = true;
        } else if (rch === ']') {
          inClass = false;
        } else if (rch === '/' && !inClass) {
          r++;
          closed = true;
          break;
        }
        r++;
      }
      if (closed) {
        i = r;
        continue;
      }
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        break;
      }
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && (ch === ';' || ch === '\n')) {
      break;
    }
    i++;
  }

  return source.slice(startIdx, i).trim();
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
  const sliceStart = Math.max(0, docText.length - MAX_DOC_SCAN_CHARS);
  const initialState =
    sliceStart > 0 ? advanceLexStatePrefix(docText, sliceStart) : undefined;
  const rawSlice = sliceStart > 0 ? docText.slice(sliceStart) : docText;
  const text = maskNonCodeForScan(rawSlice, initialState);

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
  const varDeclHeadRe =
    /(?:\/\*\*(?:(?!\*\/)[\s\S])*?@type\s+\{([^}]+)\}(?:(?!\*\/)[\s\S])*?\*\/\s*)?\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*/g;
  const forOfHeadRe =
    /\bfor\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s+of\s+/g;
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

  for (const m of text.matchAll(varDeclHeadRe)) {
    const matchIndex = m.index ?? 0;
    const exprStart = matchIndex + m[0].length;
    const expr = extractInitializerExpr(text, exprStart);
    if (!expr) {
      continue;
    }
    events.push({
      index: matchIndex,
      kind: 'var',
      jsdocType: m[1],
      name: m[2],
      expr,
    });
  }
  for (const m of text.matchAll(forOfHeadRe)) {
    const matchIndex = m.index ?? 0;
    const openParenIdx = text.indexOf('(', matchIndex);
    if (openParenIdx < 0) {
      continue;
    }
    const closeParenIdx = skipBalancedForward(text, openParenIdx, '(', ')');
    if (closeParenIdx < 0) {
      continue;
    }
    const iterableStart = matchIndex + m[0].length;
    if (closeParenIdx > iterableStart) {
      events.push({
        index: matchIndex,
        kind: 'forOf',
        name: m[1],
        iterable: text.slice(iterableStart, closeParenIdx).trim(),
      });
    }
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
    let resolvedType = chain.segments
      ? resolveChainType(chain.segments, data, localSymbols)
      : undefined;
    if (!resolvedType && chain.receiverText) {
      const candidate = chain.receiverText.replace(
        /^(?:(?:const|let|var)\s+[\w$]+\s*=|[\w$.[\]]+\s*=|return)\s+/,
        '',
      );
      resolvedType = inferExpressionType(candidate, data, localSymbols);
    }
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
