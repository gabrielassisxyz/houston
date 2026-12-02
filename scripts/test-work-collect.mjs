// The collection proxy: POST /api/work/collect and GET /api/work/collect/status
// call the collector with the token and answer one of five outcomes.
//
// Pure half: lib/work-collect.ts loaded without a build, with a fake fetch. The
// capability, the 404 while it is off, the self-target cases (the collector is
// never called), the request the collector receives, and the development
// request log leaving /api/work/ out, read through Next's own predicate.
//
// Server half: under SCOTTY_TEST_URL, against a server started from a seeded
// config file that holds a token, with a stub collector this script starts on a
// free loopback port and points the address at. Write the seed, then start:
//
//   node scripts/test-work-collect.mjs --write-seed /tmp/sct-c/config-seed.json
//   SCOTTY_TEST_CONFIG=/tmp/sct-c/config-seed.json scripts/with-server.sh 3215 node scripts/test-work-collect.mjs
//
// Every outcome, a redirect, an oversized body, a 500, each broken status rule,
// the 5-second bound, the self address, and neither the stub's body nor the
// token in any answer or in the server log.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const KEY = 'workDashboardToken';
const TOKEN = 'synthetic-collect-token-0123456789';
// Every stub answer carries this, so finding it in a hub answer means the body leaked.
const MARKER = 'stub-body-marker-5b1e0c';

if (process.argv[2] === '--write-seed') {
  const target = process.argv[3];
  if (!target) {
    console.error('usage: node scripts/test-work-collect.mjs --write-seed <path>');
    process.exit(2);
  }
  fs.writeFileSync(target, JSON.stringify({ projects: [], [KEY]: TOKEN }, null, 2), { mode: 0o600 });
  console.log(`seed written: ${target}`);
  process.exit(0);
}

function transpile(file) {
  return ts.transpileModule(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
}

const loaded = {};
function load(name) {
  if (loaded[name]) return loaded[name];
  const exports = {};
  const req = (id) => {
    if (id.startsWith('./')) return load(id.slice(2));
    throw new Error(`lib/${name}.ts must import only relative modules, got ${id}`);
  };
  vm.runInNewContext(transpile(`lib/${name}.ts`), { exports, require: req, URL, AbortSignal, TextDecoder, TextEncoder, console }, { filename: name });
  return (loaded[name] = exports);
}

const collectorStatus = (over = {}) => ({
  running: false,
  run_id: 7,
  source: MARKER,
  started_at: '2026-12-01T09:00:00Z',
  finished_at: '2026-12-01T09:02:00Z',
  next_run_at: '2026-12-01T10:00:00Z',
  exit_code: 0,
  note: MARKER,
  ...over,
});
const shaped = (s) => ({
  running: s.running,
  runId: s.run_id,
  startedAt: s.started_at,
  finishedAt: s.finished_at,
  exitCode: s.exit_code,
  nextRunAt: s.next_run_at,
});
const RUNNING = collectorStatus({ running: true, run_id: 8, started_at: '2026-12-01T09:30:00Z', finished_at: null, exit_code: null });

// ── Pure half ─────────────────────────────────────────────────────────────
{
  const collect = load('work-collect');
  const settings = { workDashboardUrl: 'http://127.0.0.1:4322/dashboard/page', [KEY]: TOKEN };

  assert.equal(collect.collectEnabled(settings), true, 'the address and the token: collect');
  assert.equal(collect.collectEnabled({ workDashboardUrl: settings.workDashboardUrl }), false, 'the address alone: no collect');
  assert.equal(collect.collectEnabled({ [KEY]: TOKEN }), false, 'the token alone: no collect');
  assert.equal(collect.collectEnabled({}), false, 'neither: no collect');

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(RUNNING), { status: 202 });
  };
  const incoming = (url, host) => new Request(url, { headers: host ? { host } : {} });

  for (const off of [{ workDashboardUrl: settings.workDashboardUrl }, { [KEY]: TOKEN }, {}]) {
    const answer = await collect.answerCollectCall('start', off, incoming('http://127.0.0.1:3215/api/work/collect'), fakeFetch);
    assert.equal(answer.httpStatus, 404, `collect off (${Object.keys(off).join(', ') || 'nothing set'}): 404`);
    assert.equal(answer.body.code, 'collect_unconfigured');
  }
  assert.equal(calls.length, 0, 'collect off: the collector is never called');

  // Houston's own address, seen through the request URL, the Host header or a local alias.
  const selfCases = [
    ['http://127.0.0.1:4322/', 'http://127.0.0.1:4322/api/work/collect', null, 'same origin, no Host'],
    ['http://127.0.0.1:4322/dashboard/', 'http://127.0.0.1:4322/api/work/collect', '127.0.0.1:4322', 'same origin, another path'],
    ['http://127.0.0.1:4322/', 'http://0.0.0.0:4322/api/work/collect', null, 'wildcard request URL'],
    ['http://127.0.0.1:4322/', 'http://localhost:4322/api/work/collect', 'localhost:4322', 'localhost request URL'],
    ['http://127.0.0.1:4322/', 'http://127.0.0.1:9999/api/work/collect', '127.0.0.1:4322', 'Host header alone'],
  ];
  for (const [workDashboardUrl, requestUrl, host, label] of selfCases) {
    for (const call of ['start', 'status']) {
      const answer = await collect.answerCollectCall(call, { workDashboardUrl, [KEY]: TOKEN }, incoming(requestUrl, host), fakeFetch);
      assert.deepEqual({ ...answer, body: { ...answer.body } }, { httpStatus: 200, body: { outcome: 'unavailable', status: null } }, `self (${label}, ${call}): unavailable`);
    }
  }
  assert.equal(calls.length, 0, 'self: the collector is never called');

  // Another port is not self, and the collector receives the token, no body, no redirect.
  const answer = await collect.answerCollectCall('start', settings, incoming('http://127.0.0.1:3215/api/work/collect', '127.0.0.1:3215'), fakeFetch);
  assert.equal(answer.httpStatus, 200);
  assert.equal(answer.body.outcome, 'started', 'another port: the collector is called');
  assert.deepEqual({ ...answer.body.status }, shaped(RUNNING), 'the status is shaped');
  await collect.answerCollectCall('status', settings, incoming('http://127.0.0.1:3215/api/work/collect/status'), fakeFetch);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'http://127.0.0.1:4322/api/collect', 'a start goes to /api/collect at the origin, the path ignored');
  assert.equal(calls[1].url, 'http://127.0.0.1:4322/api/collect/status', 'a status read goes to /api/collect/status');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[1].init.method, 'GET');
  for (const { init } of calls) {
    assert.equal(new Headers(init.headers).get('x-houston-token'), TOKEN, 'the token travels in X-Houston-Token');
    assert.equal(init.redirect, 'manual', 'no redirect is followed');
    assert.equal(init.body, undefined, 'no body is sent');
    assert.ok(init.signal instanceof AbortSignal, 'the call carries a signal');
  }

  // The development request log, through the predicate Next itself applies.
  const nextConfig = {};
  const stubs = { './package.json': { version: '0.0.0' }, 'node:child_process': { execSync: () => '' } };
  vm.runInNewContext(transpile('next.config.ts'), { exports: nextConfig, require: (id) => stubs[id], process }, { filename: 'next.config.ts' });
  const { ignoreLoggingIncomingRequests } = require('next/dist/server/dev/log-requests.js');
  const logged = (url) => !ignoreLoggingIncomingRequests({ url }, nextConfig.default.logging);
  for (const url of ['/api/work/collect', '/api/work/collect/status', '/api/work/snapshot', '/api/work/incidents/INC00000001', '/api/p/demo/beads']) {
    assert.equal(logged(url), false, `${url} is left out of the development request log`);
  }
  for (const url of ['/api/config', '/api/capabilities', '/work', '/api/workers']) {
    assert.equal(logged(url), true, `${url} is still logged`);
  }

  console.log('PASS (unit): collect needs both settings; off answers 404; the self address is never called; the call carries the token; /api/work/ is not logged');
}

// ── Server half ───────────────────────────────────────────────────────────
const base = process.env.SCOTTY_TEST_URL;
if (!base) {
  console.log('SKIP server half: SCOTTY_TEST_URL is not set');
  process.exit(0);
}
const seedPath = process.env.SCOTTY_TEST_CONFIG;
if (!seedPath) {
  // Without a seeded token collect stays off and every route answers 404.
  console.error('FAIL server half: start the server from the seed, as the header of this script shows');
  process.exit(1);
}
assert.equal(JSON.parse(fs.readFileSync(seedPath, 'utf8'))[KEY], TOKEN, 'the seed holds this script\'s token');
const serverDir = process.env.SCOTTY_TEST_CONFIG_HOME;
assert.ok(serverDir, 'the wrapper names the server config directory');

const sendJson = (code, value) => (req, res) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
};
const sendText = (code, text) => (req, res) => {
  res.writeHead(code, { 'Content-Type': 'text/plain' });
  res.end(text);
};
// Chunked, so no Content-Length tells the reader the size in advance.
const sendPadded = (bytes) => (req, res) => {
  const json = JSON.stringify(collectorStatus());
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write(json);
  for (let left = bytes - json.length; left > 0; left -= 4096) res.write(' '.repeat(Math.min(4096, left)));
  res.end();
};

const seen = [];
const stalled = [];
let reply = sendJson(500, {});
const stub = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, token: req.headers['x-houston-token'], body: Buffer.concat(chunks).toString() });
    reply(req, res);
  });
});
await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
const stubOrigin = `http://127.0.0.1:${stub.address().port}`;

const answers = [];
async function hub(call, { cookie, body } = {}) {
  const [method, route] = call === 'start' ? ['POST', '/api/work/collect'] : ['GET', '/api/work/collect/status'];
  const headers = { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) };
  const res = await fetch(`${base}${route}`, { method, headers, body });
  const text = await res.text();
  answers.push(`${method} ${route}: ${text}`);
  // A body that is not JSON is kept as undefined, so the status assertion names the failure.
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: res.status, cache: res.headers.get('cache-control') ?? '', text, body: parsed };
}
const config = async (patch) => {
  const res = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  assert.equal(res.status, 200, `PUT /api/config ${JSON.stringify(patch)}: ${await res.text()}`);
};
const capabilities = async () => {
  const res = await fetch(`${base}/api/capabilities`);
  const text = await res.text();
  answers.push(`GET /api/capabilities: ${text}`);
  return JSON.parse(text);
};

async function expectAnswer(label, call, outcome, status, options) {
  const got = await hub(call, options);
  assert.equal(got.status, 200, `${label}: the hub answers 200, got ${got.status} ${got.text}`);
  assert.ok(got.cache.includes('no-store'), `${label}: no-store`);
  assert.deepEqual(got.body, { outcome, status }, `${label}: ${outcome}`);
  return got;
}

try {
  await config({ workDashboardUrl: `${stubOrigin}/dashboard/page` });
  assert.equal((await capabilities()).collect, true, 'the address and the seeded token turn collect on');

  // The five outcomes, on both calls.
  const idle = collectorStatus();
  const failedStart = collectorStatus({ run_id: 9, started_at: null, finished_at: null, exit_code: 127 });
  const outcomes = [
    ['202 to a start', 'start', sendJson(202, RUNNING), 'started', shaped(RUNNING)],
    ['200 running to a start', 'start', sendJson(200, RUNNING), 'already_running', shaped(RUNNING)],
    ['200 not running to a start', 'start', sendJson(200, failedStart), 'not_started', shaped(failedStart)],
    ['403 to a start', 'start', sendText(403, MARKER), 'unauthorized', null],
    ['500 to a start', 'start', sendJson(500, RUNNING), 'unavailable', null],
    ['200 running to a status read', 'status', sendJson(200, RUNNING), 'already_running', shaped(RUNNING)],
    ['200 not running to a status read', 'status', sendJson(200, idle), 'not_started', shaped(idle)],
    ['202 to a status read', 'status', sendJson(202, idle), 'not_started', shaped(idle)],
    ['403 to a status read', 'status', sendText(403, MARKER), 'unauthorized', null],
    ['500 to a status read', 'status', sendText(500, MARKER), 'unavailable', null],
    ['404 to a status read', 'status', sendText(404, MARKER), 'unavailable', null],
  ];
  for (const [label, call, answer, outcome, status] of outcomes) {
    reply = answer;
    await expectAnswer(label, call, outcome, status);
  }

  // Accepted edges of the status rules.
  const fresh = collectorStatus({ run_id: null, started_at: null, finished_at: null, next_run_at: null, exit_code: null });
  const edges = collectorStatus({ run_id: 0, exit_code: 255, started_at: '2026-12-01T06:00:00-03:00', finished_at: '2026-12-01T09:02:00.123Z' });
  for (const [label, value] of [['a fresh collector', fresh], ['bounds and offsets', edges]]) {
    reply = sendJson(200, value);
    await expectAnswer(label, 'status', 'not_started', shaped(value));
  }

  // A redirect is answered unavailable and never followed.
  for (const code of [301, 302, 307, 308]) {
    for (const call of ['start', 'status']) {
      reply = (req, res) => {
        if (req.url === '/elsewhere') return sendJson(202, RUNNING)(req, res);
        res.writeHead(code, { Location: `${stubOrigin}/elsewhere` });
        res.end(MARKER);
      };
      await expectAnswer(`${code} to a ${call}`, call, 'unavailable', null);
    }
  }
  assert.ok(!seen.some((r) => r.url === '/elsewhere'), 'no redirect was followed');

  // Bodies: the size bound, counted as read, and bodies that do not parse.
  reply = sendPadded(65536);
  await expectAnswer('a body of exactly 64 KB', 'status', 'not_started', shaped(idle));
  for (const bytes of [65537, 200000]) {
    reply = sendPadded(bytes);
    await expectAnswer(`a body of ${bytes} bytes`, 'status', 'unavailable', null);
    await expectAnswer(`a body of ${bytes} bytes to a start`, 'start', 'unavailable', null);
  }
  const unparsable = [
    ['a truncated object', sendText(200, '{"running": fal')],
    ['an empty body', sendText(200, '')],
    ['a text body', sendText(200, MARKER)],
    ['a JSON array', sendJson(200, [idle])],
    ['JSON null', sendJson(200, null)],
    ['invalid UTF-8', (req, res) => { res.writeHead(200); res.end(Buffer.from([0x7b, 0xff, 0xfe, 0x7d])); }],
  ];
  for (const [label, answer] of unparsable) {
    reply = answer;
    await expectAnswer(label, 'status', 'unavailable', null);
  }

  // Each broken status rule, on a status read and on a start's 202.
  const withoutRunId = { ...idle };
  delete withoutRunId.run_id;
  const broken = [
    ['running with a finishedAt', { ...RUNNING, finished_at: '2026-12-01T09:31:00Z' }],
    ['running without a startedAt', { ...RUNNING, started_at: null }],
    ['a negative runId', collectorStatus({ run_id: -1 })],
    ['a blank runId', collectorStatus({ run_id: '' })],
    ['a fractional runId', collectorStatus({ run_id: 1.5 })],
    ['a runId as text', collectorStatus({ run_id: '7' })],
    ['a missing runId', withoutRunId],
    ['a calendar date for startedAt', collectorStatus({ started_at: '2026-12-01' })],
    ['a startedAt without an offset', collectorStatus({ started_at: '2026-12-01T09:00:00' })],
    ['a finishedAt that is not a date', collectorStatus({ finished_at: 'yesterday' })],
    ['a nextRunAt on a day that does not exist', collectorStatus({ next_run_at: '2026-02-31T10:00:00Z' })],
    ['an exitCode of 256', collectorStatus({ exit_code: 256 })],
    ['a negative exitCode', collectorStatus({ exit_code: -1 })],
    ['an exitCode as text', collectorStatus({ exit_code: '0' })],
    ['running as text', collectorStatus({ running: 'false' })],
  ];
  for (const [label, value] of broken) {
    reply = sendJson(200, value);
    await expectAnswer(`${label} (status read)`, 'status', 'unavailable', null);
    reply = sendJson(202, value);
    await expectAnswer(`${label} (start)`, 'start', 'unavailable', null);
  }

  // The 5-second bound, on an answer that never comes and on a body that never ends.
  const timed = [
    ['no answer', () => {}],
    ['a body that never ends', (req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{"running": false,'); stalled.push(res); }],
  ];
  for (const [label, answer] of timed) {
    reply = answer;
    const started = Date.now();
    await expectAnswer(label, 'status', 'unavailable', null);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 4500 && elapsed < 8000, `${label}: answered after the 5-second bound, took ${elapsed} ms`);
  }

  // The hub's POST takes no body and never reads one, in viewer mode too.
  for (const [label, options] of [
    ['an empty body under a JSON content type', {}],
    ['a body that is not JSON', { body: '{not json' }],
    ['viewer mode', { cookie: 'scotty-viewer-mode=read-only' }],
  ]) {
    reply = sendJson(202, RUNNING);
    await expectAnswer(label, 'start', 'started', shaped(RUNNING), options);
  }
  reply = sendJson(200, idle);
  await expectAnswer('a status read in viewer mode', 'status', 'not_started', shaped(idle), { cookie: 'scotty-viewer-mode=read-only' });

  // What the collector received: the token on every call, the fixed paths, no body.
  assert.ok(seen.length > 0, 'the stub was called');
  for (const r of seen) {
    assert.equal(r.token, TOKEN, `${r.method} ${r.url} carries the token`);
    assert.ok(
      (r.method === 'POST' && r.url === '/api/collect') || (r.method === 'GET' && r.url === '/api/collect/status'),
      `the collector is called on its two paths, got ${r.method} ${r.url}`,
    );
    assert.equal(r.body, '', `${r.method} ${r.url} sends no body`);
  }

  // No collector listening.
  const closed = net.createServer();
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const closedPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  await config({ workDashboardUrl: `http://127.0.0.1:${closedPort}/` });
  await expectAnswer('no collector listening', 'start', 'unavailable', null);

  // Houston's own address is refused before any call.
  const before = seen.length;
  for (const own of [`${base}/`, `${base}/dashboard/page`]) {
    await config({ workDashboardUrl: own });
    for (const call of ['start', 'status']) {
      await expectAnswer(`Houston's own address ${own} (${call})`, call, 'unavailable', null);
    }
  }
  assert.equal(seen.length, before, 'the stub saw nothing while the address was Houston\'s own');

  // Off without the address: both routes answer 404 and nothing is called.
  await config({ workDashboardUrl: null });
  assert.equal((await capabilities()).collect, false, 'collect is off without the address');
  for (const call of ['start', 'status']) {
    const got = await hub(call);
    assert.equal(got.status, 404, `${call} answers 404 while collect is off`);
    assert.equal(got.body.code, 'collect_unconfigured');
  }
  assert.equal(seen.length, before, 'nothing was called while collect was off');

  // Neither the stub's body nor the token in any answer or in the server log.
  for (const text of answers) {
    assert.ok(!text.includes(MARKER), `an answer holds the stub's body: ${text}`);
    assert.ok(!text.includes(TOKEN), `an answer holds the token: ${text}`);
  }
  const log = fs.readFileSync(path.join(serverDir, 'server.log'), 'utf8');
  assert.ok(!log.includes(TOKEN), 'the server log does not hold the token');
  assert.ok(!log.includes(MARKER), 'the server log does not hold the stub\'s body');

  console.log(`PASS (server): ${answers.length} answers: every outcome, redirects, sizes, broken status rules, the 5-second bound, the self address; no body or token echoed`);
} finally {
  await config({ workDashboardUrl: null }).catch(() => {});
  for (const res of stalled) res.destroy();
  stub.closeAllConnections();
  await new Promise((resolve) => stub.close(resolve));
}
