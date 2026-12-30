import type { GasFileType } from '../../shared/types.ts';

export type FormatResult =
  { ok: true; formatted: string } | { ok: false; error: string };

const INDENT = '  ';

/**
 * Strip strings, template literals, regexes, and comments from a single line
 * so brace/bracket counting for indentation never miscounts characters inside literals.
 */
function analyzeJsLine(
  line: string,
  state: { inBlockComment: boolean; inTemplate: boolean },
): { leadingClosers: number; netDelta: number } {
  let leadingClosers = 0;
  let seenNonCloser = false;
  let netDelta = 0;
  let quote: '"' | "'" | null = null;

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

    if (state.inTemplate) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '`') {
        state.inTemplate = false;
      }
      continue;
    }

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

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      seenNonCloser = true;
      quote = ch;
      continue;
    }
    if (ch === '`') {
      seenNonCloser = true;
      state.inTemplate = true;
      continue;
    }

    if (ch === '}' || ch === ']' || ch === ')') {
      if (!seenNonCloser) {
        leadingClosers++;
      }
      netDelta--;
      continue;
    }

    if (ch === '{' || ch === '[' || ch === '(') {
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
  const state = { inBlockComment: false, inTemplate: false };
  let depth = 0;
  let consecutiveBlanks = 0;

  for (const rawLine of rawLines) {
    // Preserve lines inside multi-line template literals verbatim (except trailing CR)
    if (state.inTemplate) {
      out.push(rawLine);
      analyzeJsLine(rawLine, state);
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
    const { leadingClosers, netDelta } = analyzeJsLine(trimmed, state);
    const lineDepth = Math.max(0, depth - leadingClosers);

    if (wasInBlockComment && trimmed.startsWith('*')) {
      out.push(`${INDENT.repeat(lineDepth)} ${trimmed}`);
    } else {
      out.push(`${INDENT.repeat(lineDepth)}${trimmed}`);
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

function formatHtml(source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const out: string[] = [];
  let depth = 0;
  let inRawTag: 'pre' | 'textarea' | null = null;
  let consecutiveBlanks = 0;

  for (const rawLine of rawLines) {
    if (inRawTag) {
      out.push(rawLine);
      if (new RegExp(`</${inRawTag}\\s*>`, 'i').test(rawLine)) {
        inRawTag = null;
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
    out.push(`${INDENT.repeat(lineDepth)}${trimmed}`);

    // Compute net tag depth change on this line
    let delta = 0;
    const tagRegex = /<(\/)?([a-zA-Z][\w-]*)(?:\s[^<>]*?)?(\/)?>/g;
    let match: RegExpExecArray | null = tagRegex.exec(trimmed);
    while (match !== null) {
      const isClose = Boolean(match[1]);
      const tagName = match[2].toLowerCase();
      const isSelfClose = Boolean(match[3]) || VOID_HTML_TAGS.has(tagName);
      if (isClose) {
        delta--;
      } else if (!isSelfClose) {
        delta++;
        if (tagName === 'pre' || tagName === 'textarea') {
          inRawTag = tagName;
        }
      }
      match = tagRegex.exec(trimmed);
    }
    if (inRawTag && new RegExp(`</${inRawTag}\\s*>`, 'i').test(trimmed)) {
      inRawTag = null;
    }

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
