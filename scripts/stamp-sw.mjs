import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(
  rootDir,
  '.cloudflare',
  'output',
  'v1',
  'workers',
  'default',
  'assets',
);
const swPath = path.join(assetsDir, 'sw.js');
const indexHtmlPath = path.join(assetsDir, 'index.html');

function extractInitialAssets(html) {
  const urls = new Set();
  for (const match of html.matchAll(
    /(?:src|href)=["'](\/assets\/[^"']+)["']/g,
  )) {
    urls.add(match[1]);
  }
  return [...urls].sort();
}

function computeBuildId() {
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (fullPath === swPath) {
        continue;
      }
      const rel = path.relative(assetsDir, fullPath).replaceAll('\\', '/');
      hash.update(rel);
      hash.update(fs.readFileSync(fullPath));
    }
  };
  walk(assetsDir);
  return hash.digest('hex').slice(0, 12);
}

function main() {
  if (!fs.existsSync(swPath) || !fs.existsSync(indexHtmlPath)) {
    throw new Error(`Build output not found in ${assetsDir}`);
  }

  const buildId = computeBuildId();
  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const initialAssets = extractInitialAssets(indexHtml);
  const appShellUrls = [
    '/',
    '/manifest.json',
    '/favicon.svg',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    ...initialAssets,
  ];

  let swSource = fs.readFileSync(swPath, 'utf8');
  const cacheNamePattern = /const CACHE_NAME = 'cassette-gas-[^']*';/;
  if (!cacheNamePattern.test(swSource)) {
    throw new Error('Could not locate CACHE_NAME in sw.js');
  }
  swSource = swSource.replace(
    cacheNamePattern,
    `const CACHE_NAME = 'cassette-gas-${buildId}';`,
  );

  const appShellPattern = /const APP_SHELL_URLS = \[[\s\S]*?\];/;
  if (!appShellPattern.test(swSource)) {
    throw new Error('Could not locate APP_SHELL_URLS in sw.js');
  }
  const formattedUrls = appShellUrls.map((u) => `  '${u}',`).join('\n');
  swSource = swSource.replace(
    appShellPattern,
    `const APP_SHELL_URLS = [\n${formattedUrls}\n];`,
  );

  fs.writeFileSync(swPath, swSource, 'utf8');
  console.log(
    `Stamped sw.js with cache cassette-gas-${buildId} (${appShellUrls.length} precached URLs)`,
  );
}

main();
