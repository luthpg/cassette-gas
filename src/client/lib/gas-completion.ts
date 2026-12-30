import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';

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

const CONSOLE_MEMBERS: GasMemberCompletion[] = [
  { n: 'log', k: 'm', s: '(...data)', r: 'void' },
  { n: 'info', k: 'm', s: '(...data)', r: 'void' },
  { n: 'warn', k: 'm', s: '(...data)', r: 'void' },
  { n: 'error', k: 'm', s: '(...data)', r: 'void' },
  { n: 'time', k: 'm', s: '(label?)', r: 'void' },
  { n: 'timeEnd', k: 'm', s: '(label?)', r: 'void' },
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
  const dotIdx = typeKey.lastIndexOf('.');
  return dotIdx >= 0 ? typeKey.slice(dotIdx + 1) : typeKey;
}

function memberToCompletion(member: GasMemberCompletion): Completion {
  const isMethod = member.k === 'm';
  const sig = member.s ?? '()';
  const ret = shortTypeName(member.r);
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

/**
 * Parse a trailing member chain right before the cursor using a linear backward scan.
 * (e.g. "SpreadsheetApp.getActiveSpreadsheet().get" -> { segments: ["SpreadsheetApp", "getActiveSpreadsheet"], prefix: "get" }).
 * Returns null if the cursor is not in a member access expression.
 */
function parseMemberChain(
  lineBeforeCursor: string,
): { segments: string[]; prefix: string } | null {
  const text =
    lineBeforeCursor.length > MAX_CHAIN_SCAN_LEN
      ? lineBeforeCursor.slice(-MAX_CHAIN_SCAN_LEN)
      : lineBeforeCursor;

  let i = text.length;
  // 1. Read trailing partial identifier (prefix after the last '.')
  const prefixEnd = i;
  while (i > 0 && isIdentChar(text[i - 1])) {
    i--;
  }
  const prefix = text.slice(i, prefixEnd);

  // Must be immediately preceded by '.'
  if (i === 0 || text[i - 1] !== '.') {
    return null;
  }
  i--; // consume '.'

  // 2. Walk backward through `<ident>(...)?` segments separated by '.'
  const reversedSegments: string[] = [];
  while (i > 0) {
    if (text[i - 1] === ')') {
      // Skip balanced simple call parentheses (reject nested parens beyond simple calls)
      let depth = 1;
      i--;
      while (i > 0 && depth > 0) {
        const ch = text[i - 1];
        if (ch === ')') depth++;
        else if (ch === '(') depth--;
        i--;
      }
      if (depth !== 0) {
        break;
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
    reversedSegments.push(seg);

    if (i > 0 && text[i - 1] === '.') {
      i--;
      continue;
    }
    break;
  }

  if (reversedSegments.length === 0) {
    return null;
  }

  return { segments: reversedSegments.reverse(), prefix };
}

/**
 * Pure helper to resolve GAS completion candidates for a given line prefix before cursor.
 */
export function resolveGasCompletions(
  lineBeforeCursor: string,
  data: GasCompletionsData,
  explicit = false,
): { prefixLength: number; options: Completion[] } | null {
  const chain = parseMemberChain(lineBeforeCursor);
  if (chain) {
    const [root, ...rest] = chain.segments;

    // Special case: console.<method>
    if (root === 'console' && rest.length === 0) {
      return {
        prefixLength: chain.prefix.length,
        options: CONSOLE_MEMBERS.map(memberToCompletion),
      };
    }

    const initialType = data.globals[root];
    if (!initialType) {
      return null;
    }

    let currentType: string = initialType;
    for (const seg of rest) {
      const members: GasMemberCompletion[] | undefined =
        data.types[currentType];
      if (!members) {
        return null;
      }
      const found = members.find((m) => m.n === seg);
      if (!found?.r || found.r.endsWith('[]')) {
        return null;
      }
      currentType = found.r;
    }

    const members = data.types[currentType];
    if (!members || members.length === 0) {
      return null;
    }

    return {
      prefixLength: chain.prefix.length,
      options: members.map(memberToCompletion),
    };
  }

  // Top-level global / trigger completion (linear backward scan to avoid regex backtracking)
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

  const globalOptions: Completion[] = Object.entries(data.globals).map(
    ([name, typeKey]) => ({
      label: name,
      type: 'namespace',
      detail: shortTypeName(typeKey) ?? 'GAS',
      boost: 2,
    }),
  );

  const options: Completion[] = [
    ...globalOptions,
    { label: 'console', type: 'namespace', detail: 'Console', boost: 1 },
    ...GAS_TRIGGER_COMPLETIONS,
  ];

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
  const resolved = resolveGasCompletions(
    lineBeforeCursor,
    data,
    context.explicit,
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
