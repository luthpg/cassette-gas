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

function computeHtmlTagDelta(fragment: string): {
  delta: number;
  openedRawTag: string | null;
} {
  let delta = 0;
  let openedRawTag: string | null = null;
  const tagRegex = /<(\/)?([a-zA-Z][\w-]*)(?:\s[^<>]*?)?(\/)?>/g;
  let match: RegExpExecArray | null = tagRegex.exec(fragment);
  while (match !== null) {
    const isClose = Boolean(match[1]);
    const tagName = match[2].toLowerCase();
    const isSelfClose = Boolean(match[3]) || VOID_HTML_TAGS.has(tagName);
    if (isClose) {
      delta--;
      if (openedRawTag === tagName) {
        openedRawTag = null;
      }
    } else if (!isSelfClose) {
      delta++;
      if (RAW_HTML_TAGS.has(tagName)) {
        openedRawTag = tagName;
      }
    }
    match = tagRegex.exec(fragment);
  }
  return { delta, openedRawTag };
}

function formatHtml(source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const out: string[] = [];
  let depth = 0;
  let inRawTag: string | null = null;
  let consecutiveBlanks = 0;

  for (const rawLine of rawLines) {
    if (inRawTag) {
      out.push(rawLine);
      const closeRe = new RegExp(`</${inRawTag}\\s*>`, 'i');
      const closeMatch = closeRe.exec(rawLine);
      if (closeMatch) {
        const afterClose = rawLine.slice(closeMatch.index);
        inRawTag = null;
        const { delta, openedRawTag } = computeHtmlTagDelta(afterClose);
        depth = Math.max(0, depth + delta);
        inRawTag = openedRawTag;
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
    const { delta, openedRawTag } = computeHtmlTagDelta(trimmed);
    const body = openedRawTag ? rawLine.trimStart() : trimmed;

    out.push(`${INDENT.repeat(lineDepth)}${body}`);
    inRawTag = openedRawTag;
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
    return { ok: true, formatted: formatHtml(source) };
  }

  return { ok: true, formatted: formatJavaScript(source) };
}
