import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const faviconPath = join(repoRoot, 'docs/public/favicon.svg');
const iconsDir = join(repoRoot, 'docs/public/icons');
const TILE = '#1b1b1f';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.CHROME_BIN,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

function chromeExecutable() {
  const found = CHROME_CANDIDATES.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    throw new Error('Icon rendering needs Chrome. Set CHROME_PATH to the executable.');
  }
  return found;
}

function innerMarkup(svg) {
  return svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
}

function viewBoxOf(svg) {
  const match = svg.match(/viewBox="([^"]+)"/);
  return match?.[1] ?? '0 0 32 32';
}

function maskableSvg(inner, viewBox) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${TILE}"/>
  <svg x="128" y="128" width="256" height="256" viewBox="${viewBox}">
    ${inner}
  </svg>
</svg>`;
}

function appleSvg(inner, viewBox) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="${viewBox}">
  <rect width="32" height="32" fill="${TILE}"/>
  ${inner}
</svg>`;
}

function pngSize(bytes) {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited ${code}\n${stderr}`));
    });
  });
}

async function raster(chrome, svg, size) {
  const dir = join(tmpdir(), `factory-icon-${size}-${process.pid}`);
  await mkdir(dir, { recursive: true });
  const htmlPath = join(dir, 'icon.html');
  const pngPath = join(dir, 'icon.png');
  const html = `<!doctype html><html><head><style>
      html,body{margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent;}
      body > svg{display:block;width:${size}px;height:${size}px;}
    </style></head><body>${svg}</body></html>`;
  await writeFile(htmlPath, html);
  try {
    await run(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${size},${size}`,
      '--default-background-color=00000000',
      `--screenshot=${pngPath}`,
      `file://${htmlPath}`,
    ]);
    const bytes = await readFile(pngPath);
    const actual = pngSize(bytes);
    if (actual.width !== size || actual.height !== size) {
      throw new Error(`Expected ${size}x${size}, got ${actual.width}x${actual.height}`);
    }
    return bytes;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const favicon = await readFile(faviconPath, 'utf8');
const inner = innerMarkup(favicon);
const viewBox = viewBoxOf(favicon);
await mkdir(iconsDir, { recursive: true });
const chrome = chromeExecutable();
const outputs = [
  ['icon-192.png', favicon, 192],
  ['icon-512.png', favicon, 512],
  ['icon-maskable-512.png', maskableSvg(inner, viewBox), 512],
  ['apple-touch-icon.png', appleSvg(inner, viewBox), 180],
];
for (const [name, svg, size] of outputs) {
  const bytes = await raster(chrome, svg, size);
  await writeFile(join(iconsDir, name), bytes);
  console.log(`${name} ${size}x${size}`);
}
