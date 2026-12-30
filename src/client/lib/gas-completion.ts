import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete';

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
      .catch(() => null);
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

/**
 * Parse a trailing member chain right before the cursor (e.g.
 * "SpreadsheetApp.getActiveSpreadsheet().get" -> { segments: ["SpreadsheetApp", "getActiveSpreadsheet"], prefix: "get" }).
 * Returns null if the cursor is not in a member access expression.
 */
function parseMemberChain(
  lineBeforeCursor: string,
): { segments: string[]; prefix: string } | null {
  // Match a chain ending with `.` + optional partial identifier
  // Allows simple balanced single-level call parens like foo(a, 'b')
  const match = lineBeforeCursor.match(
    /([A-Za-z_$][\w$]*(?:\([^()]*\))?(?:\.[A-Za-z_$][\w$]*(?:\([^()]*\))?)*)\.([A-Za-z_$][\w$]*)?$/,
  );
  if (!match) {
    return null;
  }

  const rawChain = match[1];
  const prefix = match[2] ?? '';

  // Split chain by '.' outside parentheses
  const segments: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawChain.length; i++) {
    const ch = rawChain[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === '.' && depth === 0) {
      segments.push(rawChain.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(rawChain.slice(start));

  const cleaned = segments.map((seg) => seg.replace(/\([^()]*\)$/, '').trim());
  if (cleaned.some((s) => !s)) {
    return null;
  }

  return { segments: cleaned, prefix };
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

  // Top-level global / trigger completion
  const wordMatch = lineBeforeCursor.match(/([A-Za-z_$][\w$]*)$/);
  const word = wordMatch?.[1] ?? '';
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

export async function gasCompletionSource(
  context: CompletionContext,
): Promise<CompletionResult | null> {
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
