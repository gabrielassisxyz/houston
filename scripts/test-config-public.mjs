// The collection token stays on the server: every answer that carries the
// config sends the PublicConfig projection, and no write can name the token.
//
// Pure half: one child process per case loads lib/config.ts against a
// throwaway config directory. The token is read, refused at load with a
// warning that never prints it, kept by an unrelated write, and left out of
// the projection.
//
// Server half: under SCOTTY_TEST_URL, against a server started from a seeded
// config file that holds a token. Write the seed, then start the server from it:
//
//   node scripts/test-config-public.mjs --write-seed /tmp/sct-d/config-seed.json
//   SCOTTY_TEST_CONFIG=/tmp/sct-d/config-seed.json scripts/with-server.sh 3217 node scripts/test-config-public.mjs
//
// The three answers that carry the config are read as JSON text and hold
// neither the token's key nor its value, and a write naming the token answers
// 400 and changes nothing.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const scriptPath = fileURLToPath(import.meta.url);
const KEY = 'workDashboardToken';
const TOKEN = 'synthetic-token-0123456789abcdef';
const SEED_POLL = 45000;
const PUBLIC_KEYS = [
  'humanActor',
  'humanAllowlist',
  'pollIntervalMs',
  'projects',
  'orders',
  'gamification',
  'humanActorChosen',
  'workDashboardUrl',
  'snapshotPath',
  'serviceNowHost',
  'githubOrgs',
  'notesServiceUrl',
  'obsidianVault',
  'workRenewCommand',
];
// Each refused token is distinctive, so finding it in a warning means the value leaked.
const REFUSED = {
  'token-15': 'short-token-015',
  'token-257': `long-token-${'z'.repeat(246)}`,
  'token-space': 'token-holding a-space-0001',
};

if (process.argv[2] === '--write-seed') {
  const target = process.argv[3];
  if (!target) {
    console.error('usage: node scripts/test-config-public.mjs --write-seed <path>');
    process.exit(2);
  }
  fs.writeFileSync(target, JSON.stringify({ projects: [], pollIntervalMs: SEED_POLL, [KEY]: TOKEN }, null, 2), { mode: 0o600 });
  console.log(`seed written: ${target}`);
  process.exit(0);
}

// Child entry: re-executes this script with SCOTTY_PUBLIC_CHILD set.
if (process.env.SCOTTY_PUBLIC_CHILD) {
  const loaded = {};
  function load(name) {
    if (loaded[name]) return loaded[name];
    const code = ts.transpileModule(fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const exports = {};
    const req = (id) => {
      if (id === 'server-only') return {};
      if (id.startsWith('./')) return load(id.slice(2));
      return require(id);
    };
    vm.runInNewContext(code, { exports, require: req, structuredClone, Date, process, console, URL }, { filename: name });
    return (loaded[name] = exports);
  }
  const config = load('config');
  const cfgFile = path.join(process.env.XDG_CONFIG_HOME, 'houston', 'config.json');
  const onDisk = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const which = process.env.SCOTTY_PUBLIC_CHILD;

  if (which === 'token-valid') {
    const cfg = config.getConfig();
    assert.equal(cfg[KEY], TOKEN, 'a valid token on disk is read');
    const projected = config.publicConfig(cfg);
    assert.ok(!Object.hasOwn(projected, KEY), 'the projection has no token key');
    const text = JSON.stringify(projected);
    assert.ok(!text.includes(KEY) && !text.includes(TOKEN), 'the projection text holds neither the key nor the value');
    assert.equal(projected.pollIntervalMs, 30000, 'the projection keeps a public key');

    const saved = config.saveConfig({ pollIntervalMs: 15000 });
    assert.equal(saved[KEY], TOKEN, 'an unrelated write keeps the token in memory');
    assert.equal(onDisk()[KEY], TOKEN, 'an unrelated write keeps the token on disk');
    assert.equal(onDisk().pollIntervalMs, 15000, 'the unrelated write lands');

    // The route refuses the key; saveConfig has no field for it either.
    config.saveConfig({ pollIntervalMs: 20000, [KEY]: 'replaced-token-000000000' });
    assert.equal(config.getConfig()[KEY], TOKEN, 'saveConfig never writes the token in memory');
    assert.equal(onDisk()[KEY], TOKEN, 'saveConfig never writes the token on disk');
  } else if (Object.hasOwn(REFUSED, which)) {
    for (const cfg of [config.getConfig(), config.getConfig()]) {
      assert.ok(!Object.hasOwn(cfg, KEY), `${which} is left out`);
      assert.equal(cfg.pollIntervalMs, 30000, `${which} leaves the keys beside it`);
    }
  } else if (which === 'projection-keys') {
    const cfg = config.getConfig();
    assert.deepEqual([...config.PUBLIC_CONFIG_KEYS].sort(), [...PUBLIC_KEYS].sort(), 'the public keys are exactly the listed ones');
    assert.ok(!config.PUBLIC_CONFIG_KEYS.includes(KEY), 'the token is not a public key');
    for (const key of PUBLIC_KEYS) {
      assert.ok(Object.hasOwn(cfg, key), `the seeded config sets ${key}`);
    }
    const projected = config.publicConfig({ ...cfg, futureSecret: 'not-listed-value' });
    assert.deepEqual(Object.keys(projected).sort(), [...PUBLIC_KEYS].sort(), 'the projection carries every public key and nothing else');
    for (const key of PUBLIC_KEYS) {
      assert.deepEqual(projected[key], cfg[key], `the projection carries ${key} unchanged`);
    }
    const sparse = config.publicConfig({ ...cfg, workDashboardUrl: undefined });
    assert.ok(!Object.hasOwn(sparse, 'workDashboardUrl'), 'an unset key stays absent in the projection');
  } else {
    throw new Error(`unknown child case ${which}`);
  }
  process.exit(0);
}

// Parent: pure half.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'scotty-public-'));
const isolatedGit = { GIT_CONFIG_GLOBAL: path.join(scratch, 'no-global'), GIT_CONFIG_NOSYSTEM: '1' };
function runCase(name, onDisk) {
  const xdg = fs.mkdtempSync(path.join(scratch, 'xdg-'));
  fs.mkdirSync(path.join(xdg, 'houston'), { recursive: true });
  fs.writeFileSync(path.join(xdg, 'houston', 'config.json'), JSON.stringify(onDisk));
  const work = fs.mkdtempSync(path.join(scratch, 'work-'));
  const childEnv = { ...process.env, ...isolatedGit, XDG_CONFIG_HOME: xdg, SCOTTY_PUBLIC_CHILD: name };
  delete childEnv.BEADS_ACTOR;
  delete childEnv.BEADS_REPO;
  delete childEnv.SCOTTY_TEST_URL;
  const res = spawnSync(process.execPath, [scriptPath], { cwd: work, env: childEnv, encoding: 'utf8' });
  assert.equal(res.status, 0, `${name} exited ${res.status}: stdout=${res.stdout} stderr=${res.stderr}`);
  return res;
}
const warnings = (stderr) => stderr.split(`[houston] config: ${KEY} ignored:`).length - 1;

try {
  let res = runCase('token-valid', { projects: [], pollIntervalMs: 30000, [KEY]: TOKEN });
  assert.equal(warnings(res.stderr), 0, 'a valid token warns never');
  assert.ok(!res.stderr.includes(TOKEN) && !res.stdout.includes(TOKEN), 'a valid token is never printed');

  for (const [name, value] of Object.entries(REFUSED)) {
    res = runCase(name, { projects: [], pollIntervalMs: 30000, [KEY]: value });
    assert.equal(warnings(res.stderr), 1, `${name} warns exactly once across two reads`);
    assert.ok(!res.stderr.includes(value) && !res.stdout.includes(value), `${name}: the warning does not print the value`);
  }

  runCase('projection-keys', {
    humanActor: 'actor-a',
    humanAllowlist: ['actor-a'],
    pollIntervalMs: 30000,
    projects: [],
    orders: { 'project-a': { open: ['pa-1'] } },
    gamification: true,
    humanActorChosen: true,
    workDashboardUrl: 'http://127.0.0.1:8000/',
    snapshotPath: '/snapshots/chain.json',
    serviceNowHost: 'example.com',
    githubOrgs: ['org'],
    notesServiceUrl: 'http://127.0.0.1:3301/',
    obsidianVault: 'Work Notes',
    workRenewCommand: 'renew-session --profile example',
    [KEY]: TOKEN,
  });

  console.log('PASS (unit): the token is read, refused without its value, kept by a write and never projected');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

// Server half.
const base = process.env.SCOTTY_TEST_URL;
if (!base) {
  console.log('SKIP server half: SCOTTY_TEST_URL is not set');
  process.exit(0);
}
const seedPath = process.env.SCOTTY_TEST_CONFIG;
if (!seedPath) {
  // Without a seed the token is absent and every absence check passes vacuously.
  console.error('FAIL server half: start the server from a seeded token, as the header of this script shows');
  process.exit(1);
}
const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const token = seed[KEY];
assert.ok(typeof token === 'string' && token.length >= 16, 'the seed holds a token');
const serverDir = process.env.SCOTTY_TEST_CONFIG_HOME;
assert.ok(serverDir, 'the wrapper names the server config directory');
const serverFile = path.join(serverDir, 'houston', 'config.json');
const serverLog = path.join(serverDir, 'server.log');
const BR = process.env.BR_BIN || 'br';

const json = { 'Content-Type': 'application/json' };
const call = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, { method, headers: json, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
};
function holdsNoToken(answer, label) {
  assert.ok(!answer.text.includes(KEY), `${label} does not hold the token's key`);
  assert.ok(!answer.text.includes(token), `${label} does not hold the token's value`);
}

const dirs = [];
const registered = [];
try {
  // The read.
  let got = await call('GET', '/api/config');
  assert.equal(got.status, 200, got.text);
  holdsNoToken(got, 'GET /api/config');
  assert.equal(got.body.pollIntervalMs, seed.pollIntervalMs, 'the server started from the seeded file');
  assert.equal(JSON.parse(fs.readFileSync(serverFile, 'utf8'))[KEY], token, 'the seed was copied into the server config directory');

  // The health check of a project this test registers.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scotty-public-'));
  dirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync(BR, ['init', '--prefix', 'cp'], { cwd: dir, encoding: 'utf8' });
  const added = await call('POST', '/api/projects', { path: dir });
  assert.equal(added.status, 201, `register ${dir}: ${added.text}`);
  registered.push(added.body.id);
  const doctor = await call('GET', `/api/p/${added.body.id}/doctor`);
  assert.equal(doctor.status, 200, doctor.text);
  holdsNoToken(doctor, 'the doctor answer');
  assert.equal(doctor.body.config.pollIntervalMs, seed.pollIntervalMs, 'the doctor answer carries the config');

  // The answer of a write.
  const put = await call('PUT', '/api/config', { pollIntervalMs: 20000 });
  assert.equal(put.status, 200, put.text);
  holdsNoToken(put, 'the PUT answer');
  assert.equal(put.body.pollIntervalMs, 20000, 'the PUT answer carries the config');
  assert.equal(JSON.parse(fs.readFileSync(serverFile, 'utf8'))[KEY], token, 'an accepted write keeps the token on disk');

  // A write naming the token is refused and changes nothing.
  const refused = [
    { [KEY]: 'replaced-token-0000000001' },
    { [KEY]: null },
    { [KEY]: '' },
    { pollIntervalMs: 25000, [KEY]: 'replaced-token-0000000002' },
  ];
  for (const patch of refused) {
    const label = JSON.stringify(patch);
    const before = await call('GET', '/api/config');
    const fileBefore = fs.readFileSync(serverFile, 'utf8');
    const answer = await call('PUT', '/api/config', patch);
    assert.equal(answer.status, 400, `${label} answers 400: ${answer.text}`);
    assert.equal(answer.body.code, 'server_only_key', `${label} answers server_only_key`);
    assert.ok(!answer.text.includes(token), `${label}: the refusal does not hold the token`);
    if (typeof patch[KEY] === 'string' && patch[KEY] !== '') {
      assert.ok(!answer.text.includes(patch[KEY]), `${label}: the refusal does not echo the value sent`);
    }
    const after = await call('GET', '/api/config');
    assert.equal(after.text, before.text, `${label} changes nothing in the config`);
    assert.equal(fs.readFileSync(serverFile, 'utf8'), fileBefore, `${label} changes nothing on disk`);
  }

  assert.ok(!fs.readFileSync(serverLog, 'utf8').includes(token), 'the server log does not hold the token');
  console.log('PASS (server): the read, the doctor answer and the PUT answer hold no token; a write naming it is refused');
} finally {
  await call('PUT', '/api/config', { pollIntervalMs: seed.pollIntervalMs }).catch(() => {});
  for (const id of registered) {
    await fetch(`${base}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
  }
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
