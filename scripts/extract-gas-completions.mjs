import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const typesDir = path.join(
  rootDir,
  'node_modules',
  '@types',
  'google-apps-script',
);
const outFile = path.join(
  rootDir,
  'src',
  'client',
  'generated',
  'gas-completions.json',
);

const EXCLUDED_GLOBALS = new Set(['console', 'Date2']);

const EXTRA_CHAIN_TYPES = new Set([
  'Base.Blob',
  'Base.User',
  'Cache.Cache',
  'Calendar.Calendar',
  'Calendar.CalendarEvent',
  'Content.MimeType',
  'Content.TextOutput',
  'Document.Body',
  'Document.Document',
  'Drive.File',
  'Drive.FileIterator',
  'Drive.Folder',
  'Drive.FolderIterator',
  'Forms.Form',
  'Forms.FormResponse',
  'Gmail.GmailMessage',
  'Gmail.GmailThread',
  'HTML.HtmlOutput',
  'HTML.HtmlTemplate',
  'HTML.SandboxMode',
  'HTML.XFrameOptionsMode',
  'Lock.Lock',
  'Properties.Properties',
  'Script.ClockTriggerBuilder',
  'Script.Trigger',
  'Script.TriggerBuilder',
  'Spreadsheet.Range',
  'Spreadsheet.Sheet',
  'Spreadsheet.Spreadsheet',
  'URL_Fetch.HTTPResponse',
]);

/**
 * Strip block comments (/* ... *\/) and line comments (// ...) while preserving newlines.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

/**
 * Find matching closing brace index for an opening '{' at startIndex.
 */
function findMatchingBrace(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Simplify a TypeScript return type string to a concise display / lookup name.
 */
function simplifyType(rawType, currentNamespace) {
  const cleaned = rawType
    .replace(/^typeof\s+/, '')
    .replace(/\s*\|\s*(null|undefined)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return undefined;
  }

  // Extract array suffix if present
  const isArray = cleaned.endsWith('[]');
  const base = isArray ? cleaned.slice(0, -2).trim() : cleaned;

  // Strip GoogleAppsScript. prefix if present
  const withoutRoot = base.replace(/^GoogleAppsScript\./, '');

  // If it's a qualified name like Base.Blob or Spreadsheet.Sheet, keep it when known
  if (withoutRoot.includes('.')) {
    return isArray ? `${withoutRoot}[]` : withoutRoot;
  }

  // Primitive or simple identifier
  const primitives = new Set([
    'void',
    'string',
    'number',
    'boolean',
    'object',
    'any',
    'unknown',
    'Date',
    'Integer',
    'Byte',
    'Char',
  ]);
  if (primitives.has(withoutRoot)) {
    return isArray ? `${withoutRoot}[]` : withoutRoot;
  }

  if (/^[A-Za-z_]\w*$/.test(withoutRoot) && currentNamespace) {
    const qualified = `${currentNamespace}.${withoutRoot}`;
    return isArray ? `${qualified}[]` : qualified;
  }

  return cleaned.length <= 32 ? cleaned : undefined;
}

/**
 * Extract top-level parameter names (concise) from a parameter list string.
 */
function formatParams(rawParams) {
  const trimmed = rawParams.trim();
  if (!trimmed) {
    return '()';
  }
  // Split parameters at depth 0 (ignoring nested generics/braces/parens)
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') {
      depth++;
    } else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      parts.push(trimmed.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(trimmed.slice(start).trim());

  const names = parts
    .filter(Boolean)
    .map((part) => {
      const colonIdx = part.indexOf(':');
      const lhs = (colonIdx >= 0 ? part.slice(0, colonIdx) : part).trim();
      return lhs;
    })
    .filter(Boolean);

  return `(${names.join(', ')})`;
}

/**
 * Parse members from an interface body.
 */
function parseInterfaceMembers(body, currentNamespace) {
  /** @type {Map<string, { n: string; k: 'm' | 'p'; s?: string; r?: string }>} */
  const memberMap = new Map();
  const lines = body.split('\n');
  let buffer = '';
  let braceDepth = 0;
  let parenDepth = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    buffer = buffer ? `${buffer} ${line}` : line;
    for (const ch of line) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      else if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
    }

    if (braceDepth <= 0 && parenDepth <= 0 && buffer.endsWith(';')) {
      const stmt = buffer.slice(0, -1).trim();
      buffer = '';

      // Skip index signatures or call signatures
      if (
        stmt.startsWith('[') ||
        stmt.startsWith('(') ||
        stmt.startsWith('new(')
      ) {
        continue;
      }

      // Method: name(params): ReturnType
      const methodMatch = stmt.match(
        /^(?:readonly\s+)?([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(([\s\S]*)\)\s*:\s*([\s\S]+)$/,
      );
      if (methodMatch) {
        const [, name, rawParams, rawRet] = methodMatch;
        const sig = formatParams(rawParams);
        const ret = simplifyType(rawRet, currentNamespace);
        const existing = memberMap.get(name);
        if (!existing) {
          memberMap.set(name, {
            n: name,
            k: 'm',
            s: sig,
            ...(ret ? { r: ret } : {}),
          });
        } else if (existing.s === '()' && sig !== '()') {
          // Prefer a signature showing parameters when overloaded
          existing.s = sig;
          if (!existing.r && ret) {
            existing.r = ret;
          }
        }
        continue;
      }

      // Property: readonly? name?: Type
      const propMatch = stmt.match(
        /^(?:readonly\s+)?([A-Za-z_]\w*)\??\s*:\s*([\s\S]+)$/,
      );
      if (propMatch) {
        const [, name, rawType] = propMatch;
        const ret = simplifyType(rawType, currentNamespace);
        if (!memberMap.has(name)) {
          memberMap.set(name, {
            n: name,
            k: 'p',
            ...(ret ? { r: ret } : {}),
          });
        }
      }
    }
  }

  return [...memberMap.values()].sort((a, b) => a.n.localeCompare(b.n));
}

/**
 * Parse members from an enum body.
 */
function parseEnumMembers(body) {
  const members = [];
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim().replace(/,$/, '');
    const match = line.match(/^([A-Za-z_]\w*)(?:\s*=.*)?$/);
    if (match) {
      members.push({ n: match[1], k: 'p' });
    }
  }
  return members.sort((a, b) => a.n.localeCompare(b.n));
}

function main() {
  if (!fs.existsSync(typesDir)) {
    throw new Error(`@types/google-apps-script not found at ${typesDir}`);
  }

  const dtsFiles = fs
    .readdirSync(typesDir)
    .filter((f) => f.startsWith('google-apps-script.') && f.endsWith('.d.ts'))
    .sort();

  /** @type {Record<string, string>} */
  const globals = {};
  /** @type {Map<string, Array<{ n: string; k: 'm' | 'p'; s?: string; r?: string }>>} */
  const allTypes = new Map();

  for (const file of dtsFiles) {
    const raw = fs.readFileSync(path.join(typesDir, file), 'utf8');
    const clean = stripComments(raw);

    // 1. Collect declare var <Global>: GoogleAppsScript.<NS>.<Type>;
    for (const match of clean.matchAll(
      /declare\s+var\s+([A-Za-z_]\w*)\s*:\s*GoogleAppsScript\.([A-Za-z_]\w*\.[A-Za-z_]\w*)\s*;/g,
    )) {
      const [, globalName, typeKey] = match;
      if (!EXCLUDED_GLOBALS.has(globalName)) {
        globals[globalName] = typeKey;
      }
    }

    // 2. Collect namespace blocks inside declare namespace GoogleAppsScript { ... }
    const nsRegex = /namespace\s+([A-Za-z_]\w*)\s*\{/g;
    for (const nsMatch of clean.matchAll(nsRegex)) {
      const nsName = nsMatch[1];
      if (nsName === 'GoogleAppsScript') {
        continue;
      }
      const openIdx = nsMatch.index + nsMatch[0].length - 1;
      const closeIdx = findMatchingBrace(clean, openIdx);
      if (closeIdx < 0) {
        continue;
      }
      const nsBody = clean.slice(openIdx + 1, closeIdx);

      // Extract interfaces in this namespace
      const ifaceRegex =
        /interface\s+([A-Za-z_]\w*)(?:\s+extends\s+[^{]+)?\s*\{/g;
      for (const ifMatch of nsBody.matchAll(ifaceRegex)) {
        const ifaceName = ifMatch[1];
        const iOpen = ifMatch.index + ifMatch[0].length - 1;
        const iClose = findMatchingBrace(nsBody, iOpen);
        if (iClose < 0) {
          continue;
        }
        const members = parseInterfaceMembers(
          nsBody.slice(iOpen + 1, iClose),
          nsName,
        );
        if (members.length > 0) {
          allTypes.set(`${nsName}.${ifaceName}`, members);
        }
      }

      // Extract enums in this namespace
      const enumRegex = /(?:const\s+)?enum\s+([A-Za-z_]\w*)\s*\{/g;
      for (const enMatch of nsBody.matchAll(enumRegex)) {
        const enumName = enMatch[1];
        const eOpen = enMatch.index + enMatch[0].length - 1;
        const eClose = findMatchingBrace(nsBody, eOpen);
        if (eClose < 0) {
          continue;
        }
        const members = parseEnumMembers(nsBody.slice(eOpen + 1, eClose));
        if (members.length > 0) {
          allTypes.set(`${nsName}.${enumName}`, members);
        }
      }
    }
  }

  // Keep only global target types + curated chain types
  const keepTypes = new Set([...Object.values(globals), ...EXTRA_CHAIN_TYPES]);

  /** @type {Record<string, Array<{ n: string; k: 'm' | 'p'; s?: string; r?: string }>>} */
  const types = {};
  for (const key of [...keepTypes].sort()) {
    const members = allTypes.get(key);
    if (members && members.length > 0) {
      types[key] = members;
    }
  }

  // Sort globals deterministically
  /** @type {Record<string, string>} */
  const sortedGlobals = {};
  for (const key of Object.keys(globals).sort()) {
    if (types[globals[key]]) {
      sortedGlobals[key] = globals[key];
    }
  }

  const output = {
    globals: sortedGlobals,
    types,
  };

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(output)}\n`, 'utf8');

  const sizeKb = (
    Buffer.byteLength(JSON.stringify(output), 'utf8') / 1024
  ).toFixed(1);
  console.log(
    `Generated ${path.relative(rootDir, outFile)}: ${Object.keys(sortedGlobals).length} globals, ${Object.keys(types).length} types (${sizeKb} KB)`,
  );
}

main();
