// Isolated server only: the alert colour token resolves in light, dark and nord,
// every theme defines it, each value is inside sRGB, and each reaches 4.5:1 on
// its three surfaces. No screen uses the token yet.
// SCOTTY_TEST_TMP=/tmp/sct-a scripts/with-server.sh 3211 node scripts/test-alert-token.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// OKLCH->sRGB via Oklab and the WCAG 2.1 contrast ratio; see
// https://bottosson.github.io/posts/oklab.html and https://www.w3.org/TR/WCAG21/#dfn-contrast-ratio.
function oklchToSrgb(L, C, Hdeg) {
  const H = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  const gamma = (u) => (u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055);
  return [gamma(rLin), gamma(gLin), gamma(bLin)];
}
function srgbToHex(r, g, b) {
  const cl = (u) => Math.max(0, Math.min(255, Math.round(u * 255)));
  return `#${((cl(r) << 16) | (cl(g) << 8) | cl(b)).toString(16).padStart(6, '0')}`;
}
function hexToLinear(hex) {
  const h = hex.trim().replace(/^#/, '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const toLin = (u) => {
    const v = parseInt(u, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [toLin(full.slice(0, 2)), toLin(full.slice(2, 4)), toLin(full.slice(4, 6))];
}
function luminance(hex) {
  const [r, g, b] = hexToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(hexA, hexB) {
  const hi = Math.max(luminance(hexA), luminance(hexB));
  const lo = Math.min(luminance(hexA), luminance(hexB));
  return (hi + 0.05) / (lo + 0.05);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const css = fs.readFileSync(path.join(root, 'app', 'globals.css'), 'utf8');
function blockOf(re) {
  const m = css.match(re);
  assert.ok(m, `globals.css must contain ${re}`);
  return m[1];
}
function decl(block, name) {
  const m = block.match(new RegExp(`${name}:\\s*([^;]+);`));
  assert.ok(m, `globals.css block must define ${name}`);
  return m[1].trim();
}
function parseOklch(value) {
  const m = value.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/);
  assert.ok(m, `expected oklch() but found ${value}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

const themeBlocks = {
  light: blockOf(/:root\s*\{([\s\S]*?)\}/),
  dark: blockOf(/\.dark\s*\{([\s\S]*?)\}/),
};
for (const id of ['dracula', 'nord', 'solarized-dark', 'gruvbox-dark', 'tokyo-night', 'catppuccin-mocha', 'rose-pine']) {
  themeBlocks[id] = blockOf(new RegExp(`html\\[data-theme="${id}"\\]\\s*\\{([\\s\\S]*?)\\}`));
}
// @theme inline forwards the raw token to Tailwind.
assert.ok(/--color-alert:\s*var\(--alert\)/.test(css), '--color-alert must forward var(--alert)');
// Every theme defines the raw token, each value is inside sRGB, and each
// reaches 4.5:1 on its own three surfaces.
for (const [id, block] of Object.entries(themeBlocks)) {
  const raw = decl(block, '--alert');
  const [L, C, H] = parseOklch(raw);
  const [r, g, b] = oklchToSrgb(L, C, H);
  assert.ok(r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1, `${id} --alert ${raw} must be inside sRGB`);
  const alertHex = srgbToHex(r, g, b);
  for (const surface of ['--bg', '--surface', '--surface-2']) {
    const ratio = contrast(alertHex, decl(block, surface));
    assert.ok(ratio >= 4.5, `${id} alert ${raw} (${alertHex}) must reach 4.5:1 on ${surface}, got ${ratio.toFixed(2)}`);
  }
}
// No screen uses the token yet: only the stylesheet and this script may name it.
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(tsx?|css|mjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}
const offenders = [];
for (const dir of ['app', 'components', 'lib', 'hooks']) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) continue;
  for (const file of walk(abs)) {
    if (file === path.join(root, 'app', 'globals.css')) continue;
    const body = fs.readFileSync(file, 'utf8');
    if (body.includes('--alert') || body.includes('color-alert')) offenders.push(path.relative(root, file));
  }
}
assert.deepEqual(offenders, [], 'no screen may reference the alert token yet');

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, 'Set SCOTTY_TEST_URL to an isolated development server');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/p/demo?view=epics`);
  for (const theme of ['light', 'dark', 'nord']) {
    await page.evaluate((id) => localStorage.setItem('bmus.theme.demo', id), theme);
    await page.reload();
    await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
    const read = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return { alert: cs.getPropertyValue('--alert').trim(), colorAlert: cs.getPropertyValue('--color-alert').trim() };
    });
    assert.ok(read.alert, `--alert must resolve on the root in ${theme}`);
    assert.ok(read.colorAlert, `--color-alert must resolve on the root in ${theme}`);
    assert.equal(read.colorAlert, read.alert, `--color-alert must forward --alert in ${theme}`);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: --alert and --color-alert resolve in light, dark and nord; every theme passes 4.5:1 inside sRGB');
} finally {
  await browser.close();
}
