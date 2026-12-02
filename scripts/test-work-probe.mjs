// Self-target check for the work dashboard address (`isSelfTarget`).
//
// Pure only: the probe route is deleted, so there is no server half.
import assert from 'node:assert/strict';
import { isSelfTarget } from '../lib/work-probe.ts';

// ── Pure half ─────────────────────────────────────────────────────────────
const p = 4321;
const target = `http://127.0.0.1:${p}/`;

assert.equal(
  isSelfTarget(target, `http://127.0.0.1:${p}/api/work/probe`, null),
  true,
  'same origin, no Host: self',
);
assert.equal(
  isSelfTarget(target, `http://127.0.0.1:${p}/api/work/probe`, `127.0.0.1:${p}`),
  true,
  'same origin, matching Host: self',
);
assert.equal(
  isSelfTarget(target, `http://0.0.0.0:${p}/api/work/probe`, `127.0.0.1:${p}`),
  true,
  'wildcard 0.0.0.0 request URL, matching Host: self',
);
assert.equal(
  isSelfTarget(target, `http://0.0.0.0:${p}/api/work/probe`, null),
  true,
  'wildcard 0.0.0.0 request URL, no Host: self through the alias branch',
);
assert.equal(
  isSelfTarget(target, `http://[::]:${p}/api/work/probe`, `127.0.0.1:${p}`),
  true,
  'wildcard [::] request URL, matching Host: self',
);
assert.equal(
  isSelfTarget(target, `http://[::]:${p}/api/work/probe`, null),
  true,
  'wildcard [::] request URL, no Host: self through the bracket strip',
);
assert.equal(
  isSelfTarget(target, `http://localhost:${p}/api/work/probe`, `localhost:${p}`),
  true,
  'localhost request URL, localhost Host: self',
);
assert.equal(
  isSelfTarget(target, `http://localhost:${p}/api/work/probe`, `[::1]:${p}`),
  true,
  'localhost request URL, [::1] Host: self through the bracket strip',
);
assert.equal(
  isSelfTarget(target, `http://127.0.0.1:${p + 1}/api/work/probe`, `127.0.0.1:${p}`),
  true,
  'request URL on another port, matching Host: self through the Host candidate alone',
);
assert.equal(
  isSelfTarget('http://127.0.0.1/', 'http://127.0.0.1/', '127.0.0.1:80'),
  true,
  'default port written on one side only: self, ports normalised by the parser',
);
assert.equal(
  isSelfTarget(target, `http://127.0.0.1:${p + 1}/api/work/probe`, `127.0.0.1:${p + 1}`),
  false,
  'another port: not self',
);
assert.equal(
  isSelfTarget(target, `https://127.0.0.1:${p}/api/work/probe`, `127.0.0.1:${p}`),
  false,
  'another scheme: not self',
);
assert.doesNotThrow(
  () => isSelfTarget(target, `http://127.0.0.1:${p + 1}/api/work/probe`, ':::bogus'),
  'malformed Host: no throw',
);
assert.equal(
  isSelfTarget(target, `http://127.0.0.1:${p + 1}/api/work/probe`, ':::bogus'),
  false,
  'malformed Host: not self',
);

console.log('PASS (unit): isSelfTarget over request URL and Host combinations');
