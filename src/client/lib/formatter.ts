import type { GasFileType } from '../../shared/types.ts';

export type FormatResult =
  { ok: true; formatted: string } | { ok: false; error: string };

const INDENT = '  ';

interface JsScanState {
  inBlockComment: boolean;
  continuedQuote: '"' | "'" | null;
  /**
   * Stack for nested template literals and `${...}` expressions:
   * - `-1` means currently inside raw template literal characters
   * - `>= 0` means inside a `${...}` interpolation expression with that inner `{` depth
   */
  templateStack: number[];
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'yield',
  'await',
  'else',
  'do',
]);

function canStartRegex(line: string, slashIndex: number): boolean {
  let i = slashIndex - 1;
  while (i >= 0 && (line[i] === ' ' || line[i] === '\t')) {
    i--;
  }
  if (i < 0) {
    return true;
  }
  const prev = line[i];
  if ('([{:;,=!?&|+-*%^~<>'.includes(prev)) {
    return true;
  }
  // Check if preceded by a keyword like `return /foo/`
  if (/[A-Za-z_$]/.test(prev)) {
    let start = i;
    while (start > 0 && /[\w$]/.test(line[start - 1])) {
      start--;
    }
    const word = line.slice(start, i + 1);
    return REGEX_PRECEDING_KEYWORDS.has(word);
  }
  return false;
}

function skipRegexLiteral(line: string, startSlash: number): number {
  let inCharClass = false;
  for (let i = startSlash + 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
      }
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '/') {
      let end = i;
      while (end + 1 < line.length && /[a-z]/i.test(line[end + 1])) {
        end++;
      }
      return end;
    }
  }
  return -1;
}

function isInRawJsLiteral(state: JsScanState): boolean {
  return (
    state.continuedQuote !== null ||
    (state.templateStack.length > 0 &&
      state.templateStack[state.templateStack.length - 1] === -1)
  );
}

/**
 * Analyze a single JS line, updating multi-line comment/string/template state
 * while skipping regex literals and computing brace/bracket indentation delta.
 */
function analyzeJsLine(
  line: string,
  state: JsScanState,
): { leadingClosers: number; netDelta: number } {
  let leadingClosers = 0;
  let seenNonCloser = false;
  let netDelta = 0;
  let quote: '"' | "'" | null = state.continuedQuote;
  state.continuedQuote = null;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        i++;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        if (i === line.length - 1) {
          state.continuedQuote = quote;
        }
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    const inTemplateChars =
      state.templateStack.length > 0 &&
      state.templateStack[state.templateStack.length - 1] === -1;

    if (inTemplateChars) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '`') {
        state.templateStack.pop();
        continue;
      }
      if (ch === '$' && next === '{') {
        state.templateStack[state.templateStack.length - 1] = 0;
        i++;
        continue;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '/' && canStartRegex(line, i)) {
      const regexEnd = skipRegexLiteral(line, i);
      if (regexEnd >= 0) {
        seenNonCloser = true;
        i = regexEnd;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      seenNonCloser = true;
      quote = ch;
      continue;
    }
    if (ch === '`') {
      seenNonCloser = true;
      state.templateStack.push(-1);
      continue;
    }

    const inTemplateExpr =
      state.templateStack.length > 0 &&
      state.templateStack[state.templateStack.length - 1] >= 0;

    if (ch === '}') {
      if (inTemplateExpr) {
        const exprDepth = state.templateStack[state.templateStack.length - 1];
        if (exprDepth === 0) {
          state.templateStack[state.templateStack.length - 1] = -1;
          continue;
        }
        state.templateStack[state.templateStack.length - 1] = exprDepth - 1;
      }
      if (!seenNonCloser) {
        leadingClosers++;
      }
      netDelta--;
      continue;
    }

    if (ch === '{') {
      if (inTemplateExpr) {
        state.templateStack[state.templateStack.length - 1]++;
      }
      seenNonCloser = true;
      netDelta++;
      continue;
    }

    if (ch === ']' || ch === ')') {
      if (!seenNonCloser) {
        leadingClosers++;
      }
      netDelta--;
      continue;
    }

    if (ch === '[' || ch === '(') {
      seenNonCloser = true;
      netDelta++;
      continue;
    }

    if (ch !== ' ' && ch !== '\t' && ch !== ';') {
      seenNonCloser = true;
    }
  }

  return { leadingClosers, netDelta };
}

function formatJavaScript(source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const out: string[] = [];
  const state: JsScanState = {
    inBlockComment: false,
    continuedQuote: null,
    templateStack: [],
  };
  let depth = 0;
  let consecutiveBlanks = 0;

  for (const rawLine of rawLines) {
    // Preserve lines starting inside multi-line template literals or backslash-continued strings
    if (isInRawJsLiteral(state)) {
      out.push(rawLine);
      const { netDelta } = analyzeJsLine(rawLine, state);
      depth = Math.max(0, depth + netDelta);
      consecutiveBlanks = 0;
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && consecutiveBlanks === 0) {
        out.push('');
        consecutiveBlanks++;
      }
      continue;
    }
    consecutiveBlanks = 0;

    const wasInBlockComment = state.inBlockComment;
    const { leadingClosers, netDelta } = analyzeJsLine(
      rawLine.trimStart(),
      state,
    );
    const lineDepth = Math.max(0, depth - leadingClosers);
    // Preserve trailing spaces when a line ends inside a template literal or continued string
    const body = isInRawJsLiteral(state) ? rawLine.trimStart() : trimmed;

    if (wasInBlockComment && trimmed.startsWith('*')) {
      out.push(`${INDENT.repeat(lineDepth)} ${body}`);
    } else {
      out.push(`${INDENT.repeat(lineDepth)}${body}`);
    }

    depth = Math.max(0, depth + netDelta);
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const RAW_HTML_TAGS = new Set(['pre', 'textarea', 'script', 'style']);

function matchesAsciiCaseInsensitive(
  text: string,
  index: number,
  lowerAsciiTarget: string,
): boolean {
  const len = lowerAsciiTarget.length;
  if (index + len > text.length) {
    return false;
  }
  for (let k = 0; k < len; k++) {
    let code = text.charCodeAt(index + k);
    if (code >= 65 && code <= 90) {
      code += 32;
    }
    if (code !== lowerAsciiTarget.charCodeAt(k)) {
      return false;
    }
  }
  return true;
}

function findRawCloseTag(
  text: string,
  tagName: string,
  startIdx: number,
  inPreComment: boolean,
): { closeIndex: number; endIndex: number; inPreComment: boolean } {
  const closePrefix = `</${tagName}`;
  let commentOpen = tagName === 'pre' ? inPreComment : false;
  let i = startIdx;

  while (i < text.length) {
    if (tagName === 'pre' && commentOpen) {
      const endComment = text.indexOf('-->', i);
      if (endComment < 0) {
        return { closeIndex: -1, endIndex: -1, inPreComment: true };
      }
      commentOpen = false;
      i = endComment + 3;
      continue;
    }

    const lt = text.indexOf('<', i);
    if (lt < 0) {
      return { closeIndex: -1, endIndex: -1, inPreComment: false };
    }
    i = lt;

    if (tagName === 'pre' && text.startsWith('<!--', i)) {
      commentOpen = true;
      i += 4;
      continue;
    }

    if (matchesAsciiCaseInsensitive(text, i, closePrefix)) {
      let j = i + closePrefix.length;
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) {
        j++;
      }
      if (j < text.length && text[j] === '>') {
        return { closeIndex: i, endIndex: j + 1, inPreComment: commentOpen };
      }
    }
    i++;
  }

  return { closeIndex: -1, endIndex: -1, inPreComment: commentOpen };
}

function computeHtmlTagDelta(fragment: string): {
  delta: number;
  openedRawTag: string | null;
  inPreComment: boolean;
} {
  let delta = 0;
  let openedRawTag: string | null = null;
  let inPreComment = false;
  let i = 0;

  while (i < fragment.length) {
    if (openedRawTag !== null) {
      const closed = findRawCloseTag(fragment, openedRawTag, i, inPreComment);
      inPreComment = closed.inPreComment;
      if (closed.closeIndex < 0) {
        break;
      }
      delta--;
      openedRawTag = null;
      inPreComment = false;
      i = closed.endIndex;
      continue;
    }

    const lt = fragment.indexOf('<', i);
    if (lt < 0) {
      break;
    }

    if (fragment.startsWith('<!--', lt)) {
      const endComment = fragment.indexOf('-->', lt + 4);
      i = endComment < 0 ? fragment.length : endComment + 3;
      continue;
    }

    if (fragment[lt + 1] === '!' || fragment[lt + 1] === '?') {
      const gt = fragment.indexOf('>', lt + 2);
      i = gt < 0 ? fragment.length : gt + 1;
      continue;
    }

    let pos = lt + 1;
    const isClose = fragment[pos] === '/';
    if (isClose) {
      pos++;
    }

    const nameStart = pos;
    if (pos < fragment.length && /[a-zA-Z]/.test(fragment[pos])) {
      pos++;
      while (pos < fragment.length && /[\w-]/.test(fragment[pos])) {
        pos++;
      }
    }
    const tagName = fragment.slice(nameStart, pos).toLowerCase();
    if (!tagName) {
      i = lt + 1;
      continue;
    }

    // Scan attributes respecting quoted strings so `<` / `>` inside attribute values do not break tag matching
    let attrQuote: '"' | "'" | null = null;
    let tagEnd = -1;
    while (pos < fragment.length) {
      const ch = fragment[pos];
      if (attrQuote) {
        if (ch === attrQuote) {
          attrQuote = null;
        }
        pos++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        attrQuote = ch;
        pos++;
        continue;
      }
      if (ch === '>') {
        tagEnd = pos;
        break;
      }
      pos++;
    }

    if (tagEnd < 0) {
      break;
    }

    let beforeGt = tagEnd - 1;
    while (
      beforeGt > nameStart &&
      (fragment[beforeGt] === ' ' || fragment[beforeGt] === '\t')
    ) {
      beforeGt--;
    }
    const isSelfClose =
      (!isClose && fragment[beforeGt] === '/') || VOID_HTML_TAGS.has(tagName);

    if (isClose) {
      delta--;
    } else if (!isSelfClose) {
      delta++;
      if (RAW_HTML_TAGS.has(tagName)) {
        openedRawTag = tagName;
        inPreComment = false;
      }
    }

    i = tagEnd + 1;
  }

  return { delta, openedRawTag, inPreComment };
}

function formatHtml(source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const out: string[] = [];
  let depth = 0;
  let inRawTag: string | null = null;
  let inPreComment = false;
  let consecutiveBlanks = 0;

  for (const rawLine of rawLines) {
    if (inRawTag) {
      out.push(rawLine);
      const closed = findRawCloseTag(rawLine, inRawTag, 0, inPreComment);
      inPreComment = closed.inPreComment;
      if (closed.closeIndex >= 0) {
        const afterClose = rawLine.slice(closed.endIndex);
        inRawTag = null;
        inPreComment = false;
        const {
          delta,
          openedRawTag,
          inPreComment: nextPreComment,
        } = computeHtmlTagDelta(afterClose);
        depth = Math.max(0, depth - 1 + delta);
        inRawTag = openedRawTag;
        inPreComment = nextPreComment;
      }
      consecutiveBlanks = 0;
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && consecutiveBlanks === 0) {
        out.push('');
        consecutiveBlanks++;
      }
      continue;
    }
    consecutiveBlanks = 0;

    const startsWithClose = /^<\/([a-zA-Z][\w-]*)/.test(trimmed);
    const lineDepth = Math.max(0, startsWithClose ? depth - 1 : depth);
    const {
      delta,
      openedRawTag,
      inPreComment: nextPreComment,
    } = computeHtmlTagDelta(trimmed);
    const body = openedRawTag ? rawLine.trimStart() : trimmed;

    out.push(`${INDENT.repeat(lineDepth)}${body}`);
    inRawTag = openedRawTag;
    inPreComment = nextPreComment;
    depth = Math.max(0, depth + delta);
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

export function formatCode(
  source: string,
  fileType: GasFileType,
): FormatResult {
  if (fileType === 'JSON') {
    try {
      const parsed: unknown = JSON.parse(source);
      return { ok: true, formatted: `${JSON.stringify(parsed, null, 2)}\n` };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `JSON の構文エラーのため整形できません: ${err.message}`
            : 'JSON の構文エラーのため整形できません。',
      };
    }
  }

  if (fileType === 'HTML') {
    if (source.includes('<?')) {
      return {
        ok: false,
        error: 'GAS の <? ?> を含む HTML は整形できません。',
      };
    }
    return { ok: true, formatted: formatHtml(source) };
  }

  return { ok: true, formatted: formatJavaScript(source) };
}
