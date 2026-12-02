// Pure test for the snapshot contract presence check. No build, no server.
// Runs scripts/check-snapshot-contract.mjs over the fixtures, asserts the counts,
// asserts that no input value reaches the output, and asserts the check walks the
// file on its own.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const check = path.join(root, 'scripts', 'check-snapshot-contract.mjs');
const fixtureV1 = path.join(root, 'scripts', 'fixtures', 'snapshot-v1.json');
const fixtureKeys = path.join(root, 'scripts', 'fixtures', 'snapshot-keys.json');

const checkText = fs.readFileSync(check, 'utf8');
assert.ok(!checkText.includes('snapshot-format'), 'the check does not import the reader');
assert.ok(!checkText.includes('../lib/'), 'the check does not import from lib');
assert.ok(!checkText.includes('from \'lib'), 'the check does not import from lib');

function runOver(fixture) {
  const output = execFileSync(process.execPath, [check, fixture], { encoding: 'utf8' });
  assert.ok(output.includes('top-level keys:'), `the check prints top-level keys for ${path.basename(fixture)}`);
  assert.ok(output.includes('daily_load keys:'), `the check prints daily_load keys for ${path.basename(fixture)}`);
  assert.ok(output.includes('series keys:'), `the check prints series keys for ${path.basename(fixture)}`);
  assert.ok(output.includes('incident detail keys:'), `the check prints incident detail keys for ${path.basename(fixture)}`);
  return output;
}

function lineFor(output, prefix) {
  const line = output.split('\n').find((entry) => entry.startsWith(prefix));
  assert.ok(line, `the output has a line starting with ${prefix}`);
  return line;
}

function countOf(output, prefix) {
  const line = lineFor(output, prefix);
  const match = /: (\d+)\s*$/.exec(line);
  assert.ok(match, `${prefix} ends with a count`);
  return Number(match[1]);
}

// The check over today's fixture.
{
  const output = runOver(fixtureV1);
  assert.ok(output.includes('comparison'), 'v1: top-level comparison is named');
  assert.ok(output.includes('generated_at'), 'v1: top-level generated_at is named');
  assert.ok(output.includes('sources'), 'v1: top-level sources is named');
  const incidents = lineFor(output, 'source incidents:');
  assert.match(incidents, /status=ok/, 'v1: incidents is ok');
  assert.match(incidents, /records=1/, 'v1: incidents has one record');
  assert.equal(countOf(output, 'source incidents field key:'), 1, 'v1: every incident carries its key');
  assert.equal(countOf(output, 'source incidents field number:'), 1, 'v1: every incident carries its number');
  assert.equal(countOf(output, 'source incidents field type:'), 0, 'v1: no incident carries the future type yet');
  assert.equal(countOf(output, 'source incidents field detail:'), 0, 'v1: no incident carries detail yet');
  const keys = lineFor(output, 'source incidents keys:');
  assert.match(keys, /missing=0/, 'v1: no incident key is missing');
  assert.match(keys, /blank=0/, 'v1: no incident key is blank');
  assert.match(keys, /non-text=0/, 'v1: no incident key is outside text');
  assert.match(keys, /repeated=0/, 'v1: no incident key is repeated');
  assert.ok(lineFor(output, 'daily_load keys:').includes('(none)'), 'v1: no daily load yet');
  assert.ok(lineFor(output, 'series keys:').includes('(none)'), 'v1: no series yet');
  assert.ok(lineFor(output, 'incident detail keys:').includes('(none)'), 'v1: no incident detail yet');
}

// The fixture with one blank and one repeated key, plus the blocks W1 and W3 add.
{
  const output = runOver(fixtureKeys);
  const incidents = lineFor(output, 'source incidents:');
  assert.match(incidents, /records=3/, 'keys: incidents has three records');
  const keys = lineFor(output, 'source incidents keys:');
  assert.match(keys, /missing=0/, 'keys: no incident key is missing');
  assert.match(keys, /blank=1/, 'keys: one incident key is blank');
  assert.match(keys, /non-text=0/, 'keys: no incident key is outside text');
  assert.match(keys, /repeated=1/, 'keys: one incident key is repeated');
  assert.equal(countOf(output, 'source incidents field key:'), 3, 'keys: every incident carries a key entry, blank included');
  assert.equal(countOf(output, 'source incidents field detail:'), 1, 'keys: one incident carries detail');
  assert.equal(countOf(output, 'source incidents field service:'), 1, 'keys: one incident carries a service');
  const changesKeys = lineFor(output, 'source changes keys:');
  assert.match(changesKeys, /blank=0/, 'keys: the other source has no blank key');
  assert.match(changesKeys, /repeated=0/, 'keys: the other source has no repeated key');
  const daily = lineFor(output, 'daily_load keys:');
  for (const name of ['summary', 'days', 'dispatch', 'alarms', 'dispatch_expected']) {
    assert.ok(daily.includes(name), `keys: daily_load names ${name}`);
  }
  const series = lineFor(output, 'series keys:');
  for (const name of ['interval_minutes', 'end_at']) {
    assert.ok(series.includes(name), `keys: series names ${name}`);
  }
  assert.equal(countOf(output, 'source series field service:'), 1, 'keys: the series carries one service');
  assert.equal(countOf(output, 'source series field log_errors:'), 1, 'keys: the series carries log_errors');
  const detail = lineFor(output, 'incident detail keys:');
  for (const name of ['description', 'attributes', 'tasks', 'transcript']) {
    assert.ok(detail.includes(name), `keys: incident detail names ${name}`);
  }
}

// No value of the input file appears in the output, over every fixture.
// A string that is also a key somewhere in the file (for example the provider
// "pipeline", which names a source too) is a name, not a leaked value, so keys
// are collected first and skipped. Statuses stay printable by allowlist.
{
  const allowed = new Set([
    'ok',
    'partial',
    'error',
    'not_collected',
    'auth_expired',
    '(invalid)',
    '(missing)',
    '(none)',
  ]);
  for (const fixture of [fixtureV1, fixtureKeys]) {
    const document = JSON.parse(fs.readFileSync(fixture, 'utf8'));
    const keys = new Set();
    const collectKeys = (value) => {
      if (Array.isArray(value)) {
        for (const entry of value) collectKeys(entry);
      } else if (value !== null && typeof value === 'object') {
        for (const [key, entry] of Object.entries(value)) {
          keys.add(key);
          collectKeys(entry);
        }
      }
    };
    collectKeys(document);
    const values = [];
    const collect = (value) => {
      if (typeof value === 'string') {
        if (value.length >= 4 && !allowed.has(value) && !keys.has(value)) values.push(value);
      } else if (Array.isArray(value)) {
        for (const entry of value) collect(entry);
      } else if (value !== null && typeof value === 'object') {
        for (const entry of Object.values(value)) collect(entry);
      }
    };
    collect(document);
    const output = runOver(fixture);
    const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const value of values) {
      const pattern = new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(value)}($|[^A-Za-z0-9_])`);
      assert.ok(!pattern.test(output), `no value leaks for ${path.basename(fixture)}: ${JSON.stringify(value.slice(0, 80))}`);
    }
  }
}

console.log('PASS snapshot contract check: counts, key kinds, inner names and no leaked values');
