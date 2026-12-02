// The format-v1 snapshot reader. Pure, no build and no server: lib/snapshot-format.ts loads
// through a transpile-then-vm loader and runs over scripts/fixtures/snapshot-v1.json and copies of
// it edited case by case. lib/snapshot.ts runs in child processes (this script re-executed with
// SCOTTY_SNAPSHOT_CHILD naming the case), each with a throwaway config directory, working
// directory and snapshot files under os.tmpdir().
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const fixtureText = fs.readFileSync(new URL('./fixtures/snapshot-v1.json', import.meta.url), 'utf8');
const fullFixtureText = fs.readFileSync(new URL('./fixtures/snapshot-full.json', import.meta.url), 'utf8');
const keysFixtureText = fs.readFileSync(new URL('./fixtures/snapshot-keys.json', import.meta.url), 'utf8');

// Memoized by name, so every `./config` import of one process is the same module and the
// `saveConfig` a case calls is the one lib/snapshot.ts reads. esModuleInterop, because without it
// `import fs from "node:fs"` compiles to an undefined `node_fs_1.default`.
function makeLoader(external) {
  const moduleCache = new Map();
  function load(name) {
    if (moduleCache.has(name)) return moduleCache.get(name);
    const exports = {};
    moduleCache.set(name, exports);
    const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const wrapper = vm.runInThisContext(`(function (exports, require) {\n${code}\n})`, { filename: `lib/${name}.ts` });
    wrapper(exports, (id) => (id.startsWith('./') ? load(id.slice(2)) : external(id)));
    return exports;
  }
  return load;
}

if (process.env.SCOTTY_SNAPSHOT_CHILD) {
  runChild(process.env.SCOTTY_SNAPSHOT_CHILD, process.env.SCOTTY_SNAPSHOT_FILES);
} else {
  pureCases();
  childCases();
  console.log('test-snapshot: ok');
}

// ------------------------------------------------------------------ pure: lib/snapshot-format.ts

function pureCases() {
  const format = makeLoader((id) => require(id))('snapshot-format');
  const TICKETS = [
    'incidents',
    'changes',
    'work_tracker_stories',
    'work_tracker_bugs',
    'work_tracker_tasks',
    'work_tracker_subtasks',
    'ritms',
  ];
  const base = () => JSON.parse(fixtureText);
  const read = (doc) => {
    const result = format.readSnapshotDocument(doc);
    assert.equal(result.ok, true, `the document reads: ${result.reason}`);
    return result.snapshot;
  };
  const variant = (edit) => {
    const doc = base();
    edit(doc.sources, doc);
    return read(doc);
  };
  const lookup = format.lookupTicket;
  const snapshot = read(base());
  const fallback = (key) => ({
    label: key,
    provider: null,
    status: 'error',
    complete: false,
    last_attempt_at: null,
    last_success_at: null,
    error: 'invalid envelope',
  });
  const notCollected = (key) => ({ ...fallback(key), status: 'not_collected', error: null });
  const ticketSource = (snap, key) => snap.tickets[key];
  // One more record of any shape appended to a source's records.
  const withRecord = (source, record) => variant((s) => s[source].records.push(record));
  const validRecord = (number) => ({
    key: `key-${number}`,
    number,
    title: 'Synthetic record',
    state: 'Open',
    link: 'https://example.com/record.do?sys_id=00000000000000000000000000000099',
  });

  // The fixture as a whole.
  {
    const parsed = format.parseSnapshot(fixtureText);
    assert.equal(parsed.ok, true, 'the fixture parses from its text');
    assert.equal(snapshot.generated_at, '2026-11-20T12:01:00+00:00', 'fixture: generated_at is kept');
    for (const key of TICKETS) {
      const source = ticketSource(snapshot, key);
      assert.equal(source.dropped, 0, `fixture: no ${key} record is dropped`);
      assert.equal(source.effectiveStatus, 'ok', `fixture: ${key} is ok`);
    }
    assert.equal(ticketSource(snapshot, 'work_tracker_stories').records[0].sprint, 'sprint-a', 'a story keeps its sprint');
    assert.equal(snapshot.approvals.dropped, 0, 'fixture: no approval record is dropped');
    assert.equal(snapshot.approvals.records.length, 3, 'fixture: every approval reads');
    assert.equal(snapshot.pipeline.dropped, 0, 'fixture: no pipeline record is dropped');
    assert.equal(snapshot.pipeline.records.length, 6, 'fixture: every pipeline record reads');
  }

  // Freshness, one value from each of three envelopes of the fixture.
  assert.deepEqual(ticketSource(snapshot, 'incidents').freshness, { state: 'confirmed' }, 'freshness confirmed: ok and complete');
  assert.deepEqual(
    snapshot.approvals.freshness,
    { state: 'historical', at: '2026-11-19T12:00:30.123456+00:00' },
    'freshness historical: a failed source with a last_success_at carrying fractional seconds',
  );
  assert.deepEqual(snapshot.pipeline.freshness, { state: 'partial' }, 'freshness partial: no last_success_at');

  // Found.
  {
    const answer = lookup(snapshot, 'inc00000001');
    assert.equal(answer.result, 'found', 'found: a lowercase identifier finds an uppercase number');
    assert.equal(answer.source, 'incidents', 'found: the source is named');
    assert.equal(answer.record.number, 'INC00000001', 'found: the record is returned');
    assert.deepEqual(answer.freshness, { state: 'confirmed' }, 'found: with its source freshness');
    assert.deepEqual(answer.approvals, [], 'found: no approval of another number');
    assert.equal(lookup(snapshot, 'Stry00000001').source, 'work_tracker_stories', 'found in a later source');
    assert.equal(lookup(snapshot, 'RITM00000001').source, 'ritms', 'found in the last source');
    assert.equal(lookup(snapshot, '  INC00000001\t').result, 'found', 'the identifier is trimmed');
    const padded = withRecord('work_tracker_bugs', validRecord(' BUG00000002 '));
    assert.equal(lookup(padded, 'bug00000002').result, 'found', "a record's number is trimmed");
    const failed = variant((s) => Object.assign(s.incidents, { status: 'error', complete: false }));
    assert.deepEqual(
      lookup(failed, 'INC00000001').freshness,
      { state: 'historical', at: '2026-11-20T12:00:30+00:00' },
      'found in a failed source carries its historical freshness',
    );
    const both = withRecord('ritms', validRecord('INC00000001'));
    assert.equal(lookup(both, 'INC00000001').source, 'incidents', 'the first source in the fixed order wins');
  }

  // Absent.
  {
    const answer = lookup(snapshot, 'STRY00000099');
    assert.equal(answer.result, 'absent', 'absent: every ticket source ok and complete');
    assert.deepEqual(answer.approvals, [], 'absent: no approval');
    assert.equal(lookup(snapshot, '201').result, 'absent', 'a pipeline record is not a ticket');
    const other = variant((s) => {
      s.other_tickets = { ...s.incidents, label: 'Other', records: [validRecord('INC00000077')] };
    });
    assert.equal(lookup(other, 'INC00000077').result, 'absent', 'a source this phase does not read is never searched');
  }

  // Unconfirmed: any single ticket source partial, not collected, or malformed.
  for (const key of TICKETS) {
    const partial = variant((s) => Object.assign(s[key], { status: 'partial', complete: false }));
    const answer = lookup(partial, 'STRY00000099');
    assert.equal(answer.result, 'unconfirmed', `unconfirmed because ${key} is partial`);
    assert.deepEqual(answer.incompleteSources, [key], `unconfirmed names ${key}`);

    const missing = variant((s) => delete s[key]);
    assert.deepEqual(ticketSource(missing, key).envelope, notCollected(key), `${key} absent from the file is not_collected`);
    assert.deepEqual(ticketSource(missing, key).records, [], `${key} absent from the file has no records`);
    assert.equal(lookup(missing, 'STRY00000099').result, 'unconfirmed', `unconfirmed because ${key} is missing`);
  }
  for (const [label, value] of [
    ['null', null],
    ['an array', []],
    ['missing fields', { label: 'Changes', status: 'ok', complete: true, records: [] }],
    ['a status outside the closed set', { ...base().sources.changes, status: 'done' }],
    ['records not a list', { ...base().sources.changes, records: {} }],
  ]) {
    const snap = variant((s) => {
      s.changes = value;
    });
    assert.deepEqual(ticketSource(snap, 'changes').envelope, fallback('changes'), `an envelope with ${label} becomes the fallback`);
    assert.equal(lookup(snap, 'CHG00000001').result, 'unconfirmed', `a lookup beside an envelope with ${label} is unconfirmed`);
  }

  // A record dropped by validation makes its source partial even with last_success_at set.
  {
    const failed = { status: 'error', complete: false, error: 'Source consultation failed.' };
    const kept = variant((s) => Object.assign(s.changes, failed));
    assert.deepEqual(
      ticketSource(kept, 'changes').freshness,
      { state: 'historical', at: '2026-11-20T12:00:30+00:00' },
      'control: a failed source whose records all read is historical',
    );
    const dropped = variant((s) => {
      Object.assign(s.changes, failed);
      s.changes.records.push({ key: 'bad', number: 5 });
    });
    assert.equal(ticketSource(dropped, 'changes').dropped, 1, 'the invalid record is counted');
    assert.equal(ticketSource(dropped, 'changes').records.length, 1, 'the valid record is kept');
    assert.deepEqual(ticketSource(dropped, 'changes').freshness, { state: 'partial' }, 'a dropped record makes a source partial despite last_success_at');
    assert.equal(ticketSource(dropped, 'changes').effectiveStatus, 'error', 'a dropped record leaves a failed status as it is');
  }

  // A record dropped from a source that says ok and complete.
  {
    const snap = withRecord('changes', { ...validRecord('CHG00000009'), number: null });
    const source = ticketSource(snap, 'changes');
    assert.equal(source.dropped, 1, 'ok source: the invalid record is counted');
    assert.equal(source.effectiveStatus, 'partial', 'ok source with a dropped record has the effective status partial');
    assert.equal(source.effectiveComplete, false, 'ok source with a dropped record is not complete');
    assert.deepEqual(source.freshness, { state: 'partial' }, 'ok source with a dropped record is partial, not confirmed');
    const answer = lookup(snap, 'STRY00000099');
    assert.equal(answer.result, 'unconfirmed', 'a miss is unconfirmed when an ok and complete source dropped a record');
    assert.deepEqual(answer.incompleteSources, ['changes'], 'the source that dropped a record is named');
  }

  // ok with complete: false.
  {
    const snap = variant((s) => {
      s.changes.complete = false;
    });
    assert.equal(ticketSource(snap, 'changes').effectiveStatus, 'partial', 'ok with complete false has the effective status partial');
    assert.deepEqual(
      ticketSource(snap, 'changes').freshness,
      { state: 'historical', at: '2026-11-20T12:00:30+00:00' },
      'ok with complete false is historical, not confirmed',
    );
    assert.equal(lookup(snap, 'STRY00000099').result, 'unconfirmed', 'a miss is unconfirmed beside an ok but incomplete source');
  }

  // last_success_at: what counts as a date-time.
  {
    const freshnessWith = (value) =>
      ticketSource(
        variant((s) => Object.assign(s.changes, { status: 'error', complete: false, last_success_at: value })),
        'changes',
      ).freshness;
    for (const value of [
      '2026-11-20T12:00:00Z',
      '2026-11-20T12:00:00-03:00',
      '2026-11-20T12:00:00.5Z',
      '2026-11-20T12:00:30.123456+00:00',
      '2024-02-29T00:00:00+00:00',
      '2026-11-20T23:59:59+23:59',
    ]) {
      assert.deepEqual(freshnessWith(value), { state: 'historical', at: value }, `last_success_at ${value} is historical`);
    }
    for (const value of [
      '1',
      'yesterday',
      '',
      '2026-02-31T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2026-11-20T12:00:00+24:00',
      '2026-11-20T12:00:00+03:60',
      '2026-11-20T24:00:00Z',
      '2026-11-20T12:00:00',
      '2026-11-20 12:00:00Z',
      '2026-11-20T12:00Z',
      '2026-11-20T12:00:00.Z',
    ]) {
      assert.deepEqual(freshnessWith(value), { state: 'partial' }, `last_success_at ${JSON.stringify(value)} is not historical`);
    }
    assert.equal(format.isIsoDateTime('0099-01-01T00:00:00Z'), false, 'a year Date.UTC moves into the 1900s does not read back');
  }

  // Sources a ticket lookup never depends on.
  {
    const withUnknown = variant((s, doc) => {
      doc.future_top_level_block = { version: 99 };
      s.another_unknown_source = 'ignored';
    });
    assert.deepEqual(snapshot, withUnknown, 'unknown top-level and source keys change nothing');
    const brokenPipeline = variant((s) => {
      s.pipeline = { status: 'bogus' };
    });
    assert.deepEqual(brokenPipeline.pipeline.envelope, fallback('pipeline'), 'a malformed pipeline envelope becomes the fallback');
    for (const id of ['INC00000001', 'STRY00000099', 'CHG00000002']) {
      assert.deepEqual(lookup(brokenPipeline, id), lookup(snapshot, id), `a malformed pipeline envelope does not change the lookup of ${id}`);
    }
    const brokenApprovals = variant((s) => {
      s.approvals = 'oops';
    });
    assert.equal(lookup(brokenApprovals, 'CHG00000002').result, 'absent', 'a malformed approvals envelope does not make a miss unconfirmed');
    assert.deepEqual(lookup(brokenApprovals, 'CHG00000002').approvals, [], 'a malformed approvals envelope returns no approval');
  }

  // Approvals, returned with every answer and never the primary record.
  {
    const historical = { state: 'historical', at: '2026-11-19T12:00:30.123456+00:00' };
    const found = lookup(snapshot, 'CHG00000001');
    assert.equal(found.result, 'found', 'a change with an approval is found');
    assert.equal(found.source, 'changes', 'found in changes, not in approvals');
    assert.equal(found.approvals.length, 1, 'found: its approval comes with it');
    assert.equal(found.approvals[0].record.key, '00000000000000000000000000000011', "the approval keeps its own key");
    assert.equal(found.approvals[0].record.record_type, 'change_request', "the approval names the ticket's class");
    assert.match(found.approvals[0].record.link, /sysapproval_approver/, "the approval keeps its own link");
    assert.deepEqual(found.approvals[0].freshness, historical, "an approval carries the approvals source's freshness");

    const absent = lookup(snapshot, 'chg00000002');
    assert.equal(absent.result, 'absent', 'an approval alone never makes an answer found');
    assert.deepEqual(
      absent.approvals.map((match) => match.record.key),
      ['00000000000000000000000000000012'],
      'absent: the approval of a change outside the collected scope, found by a lowercase identifier',
    );

    const partial = variant((s) => Object.assign(s.changes, { status: 'partial', complete: false }));
    const unconfirmed = lookup(partial, 'CHG00000002');
    assert.equal(unconfirmed.result, 'unconfirmed', 'unconfirmed beside a partial changes source');
    assert.deepEqual(
      unconfirmed.approvals.map((match) => match.record.key),
      ['00000000000000000000000000000012'],
      'unconfirmed: the approval comes with it',
    );

    const confirmedApprovals = variant((s) => Object.assign(s.approvals, { status: 'ok', complete: true }));
    assert.deepEqual(lookup(confirmedApprovals, 'CHG00000002').approvals[0].freshness, { state: 'confirmed' }, 'approvals freshness follows its own envelope');
    const paddedApproval = variant((s) => {
      s.approvals.records[1].number = ' CHG00000002 ';
    });
    assert.equal(lookup(paddedApproval, 'CHG00000002').approvals.length, 1, "an approval's number is trimmed");
  }

  // An empty identifier finds nothing, even beside a record and an approval whose number is "".
  for (const empty of ['', '   ']) {
    const answer = lookup(snapshot, empty);
    assert.equal(answer.result, 'absent', `the identifier ${JSON.stringify(empty)} finds no ticket`);
    assert.deepEqual(answer.approvals, [], `the identifier ${JSON.stringify(empty)} finds no approval`);
  }

  // Pipeline records.
  {
    const records = snapshot.pipeline.records;
    assert.equal(snapshot.pipeline.dropped, 0, 'pipeline: no fixture record is dropped');
    assert.equal(records.length, 6, 'pipeline: every fixture record reads');
    const byKey = (key) => records.find((record) => record.key === key);
    const waiting = byKey('run:org/repo-a:101');
    assert.equal(waiting.kind, 'run', 'a waiting run parses');
    assert.equal(waiting.conclusion, null, 'a waiting run has no conclusion');
    assert.deepEqual(waiting.changes, ['CHG00000001'], 'a run keeps its changes');
    assert.deepEqual(waiting.existing_prs, [201], 'a run keeps its existing pull requests');
    assert.equal(byKey('run:org/repo-b:102').head, null, 'a run with no head parses');
    assert.deepEqual(byKey('pr:org/repo-a:201').anomalies, ['stale_release'], 'a pull request parses');
    assert.equal(byKey('pr:org/repo-a:201').author, 'human', 'a pull request keeps a known author classification');
    const repoIssue = byKey('issue:org/repo-b:pulls');
    assert.equal(repoIssue.run_id, undefined, 'a repository-level issue with run_id null reads it as absent');
    assert.ok(!('run_id' in repoIssue), 'a repository-level issue omits run_id when null');
    assert.equal(repoIssue.repo, 'org/repo-b', 'a repository-level issue keeps its repo');
    assert.equal(byKey('issue:org/repo-a:annotations:101').run_id, 101, 'a run-level issue parses with its run_id');
    const budget = byKey('issue:budget');
    assert.equal(budget.limit, 120, 'the budget issue parses with its limit');
    assert.ok(!('repo' in budget) && !('run_id' in budget), 'the budget issue has no repo and no run_id');
  }
  {
    const issue = (extra) => ({ key: 'issue:x', kind: 'issue', repo: 'org/repo-a', part: 'recent', error: 'Failed.', ...extra });
    const run = (extra) => ({
      key: 'run:x',
      kind: 'run',
      repo: 'org/repo-a',
      id: 103,
      created_at: '2026-11-20T08:00:00Z',
      status: 'completed',
      conclusion: 'failure',
      head: 'main',
      ...extra,
    });
    const accepted = (label, record) =>
      assert.equal(withRecord('pipeline', record).pipeline.dropped, 0, `pipeline accepts ${label}`);
    const dropped = (label, record) => {
      const snap = withRecord('pipeline', record);
      assert.equal(snap.pipeline.dropped, 1, `pipeline drops ${label}`);
      assert.equal(snap.pipeline.records.length, 6, `pipeline keeps the others beside ${label}`);
    };
    accepted('a repository issue with no run_id', issue({}));
    accepted('a run id of 2**53 - 1', run({ id: Number.MAX_SAFE_INTEGER }));
    dropped('a repository issue without repo', issue({ repo: undefined, part: 'annotations', run_id: 101 }));
    dropped('a repository issue without error', issue({ error: undefined }));
    dropped('a repository issue with a limit', issue({ limit: 120 }));
    dropped('an issue with an empty part', issue({ part: '' }));
    dropped('a budget part with a repo and no limit', issue({ part: 'budget' }));
    dropped('a budget issue with a repo', { key: 'issue:budget:2', kind: 'issue', part: 'budget', limit: 120, repo: 'org/repo-a' });
    dropped('a budget issue with a run_id', { key: 'issue:budget:2', kind: 'issue', part: 'budget', limit: 120, run_id: null });
    dropped('a budget issue without a limit', { key: 'issue:budget:2', kind: 'issue', part: 'budget' });
    dropped('a run id of 2**53', run({ id: 2 ** 53 }));
    dropped('a run id of 0', run({ id: 0 }));
    dropped('a run id as a string', run({ id: '103' }));
    dropped('a run without conclusion', run({ conclusion: undefined }));
    dropped('a pull request number of 2**53', {
      key: 'pr:x',
      kind: 'pr',
      repo: 'org/repo-a',
      number: 2 ** 53,
      base: 'main',
      head: 'release/example-a',
      anomalies: [],
    });
    dropped('an unknown kind', { key: 'deploy:x', kind: 'deploy', repo: 'org/repo-a' });
  }

  // Ticket and approval records.
  {
    const noTitle = { ...validRecord('INC00000002'), title: undefined };
    assert.equal(withRecord('incidents', noTitle).tickets.incidents.dropped, 1, 'a ticket record without a title is dropped');
    assert.equal(withRecord('ritms', validRecord('')).tickets.ritms.dropped, 0, 'a request item whose number is "" is kept');
    assert.equal(withRecord('approvals', validRecord('CHG00000003')).approvals.dropped, 1, 'an approval without record_type is dropped');
  }

  // Record identity: key is required, non-blank, opaque and unique inside each of the nine sources.
  {
    const ALL_SOURCES = [...TICKETS, 'approvals', 'pipeline'];
    const sourceOf = (snap, name) => (name === 'approvals' ? snap.approvals : name === 'pipeline' ? snap.pipeline : snap.tickets[name]);
    const validFor = (name, key) => {
      if (name === 'approvals') return { ...validRecord('CHG00000090'), key, record_type: 'change_request' };
      if (name === 'pipeline') {
        return {
          key,
          kind: 'pr',
          repo: 'org/repo-a',
          number: 299,
          base: 'main',
          head: 'release/example-b',
          anomalies: [],
        };
      }
      return { ...validRecord('INC00000090'), key };
    };

    for (const name of ALL_SOURCES) {
      const baseCount = sourceOf(snapshot, name).records.length;
      for (const badKey of ['', '   ', '\t\n', null, 123, undefined]) {
        const snap = variant((s) => {
          s[name].status = 'ok';
          s[name].complete = true;
          const rec = validFor(name, 'placeholder');
          if (badKey === undefined) delete rec.key;
          else rec.key = badKey;
          s[name].records.push(rec);
        });
        const src = sourceOf(snap, name);
        assert.equal(src.dropped, 1, `${name}: key ${JSON.stringify(badKey)} drops the record`);
        assert.equal(src.records.length, baseCount, `${name}: existing records are kept beside key ${JSON.stringify(badKey)}`);
        assert.equal(src.effectiveComplete, false, `${name}: key ${JSON.stringify(badKey)} makes the source incomplete`);
        assert.equal(src.effectiveStatus, 'partial', `${name}: ok source becomes partial after key ${JSON.stringify(badKey)}`);
        assert.deepEqual(src.freshness, { state: 'partial' }, `${name}: freshness becomes partial after key ${JSON.stringify(badKey)}`);
      }

      const repeated = variant((s) => {
        s[name].status = 'ok';
        s[name].complete = true;
        s[name].records.push(validFor(name, 'dup-key'), validFor(name, 'dup-key'));
      });
      const repSource = sourceOf(repeated, name);
      assert.equal(repSource.dropped, 1, `${name}: a repeated key drops the second record`);
      assert.equal(repSource.records.length, baseCount + 1, `${name}: the first record with the repeated key is kept`);
      assert.equal(repSource.effectiveComplete, false, `${name}: a repeated key makes the source incomplete`);
      assert.equal(repSource.effectiveStatus, 'partial', `${name}: ok source becomes partial after a repeated key`);
      assert.deepEqual(repSource.freshness, { state: 'partial' }, `${name}: freshness becomes partial after a repeated key`);
    }

    // Uniqueness is scoped to one source: two different sources may share a key.
    const crossSource = variant((s) => {
      s.incidents.records.push(validFor('incidents', 'shared-key'));
      s.changes.records.push(validFor('changes', 'shared-key'));
    });
    assert.equal(crossSource.tickets.incidents.dropped, 0, 'same key in another source is allowed (incidents)');
    assert.equal(crossSource.tickets.changes.dropped, 0, 'same key in another source is allowed (changes)');

    // Keys are opaque and never trimmed.
    const opaque = variant((s) => {
      s.incidents.records.push(
        validFor('incidents', ' key/with spaces?a=1#b '),
        validFor('incidents', 'opaque'),
        validFor('incidents', 'opaque '),
      );
    });
    assert.equal(opaque.tickets.incidents.dropped, 0, 'opaque keys with spaces and punctuation are distinct and kept');
    assert.ok(
      opaque.tickets.incidents.records.some((r) => r.key === ' key/with spaces?a=1#b '),
      'an opaque key is kept verbatim without trimming',
    );

    // The contract-check fixture carrying one blank and one repeated incident key.
    const keysParsed = format.parseSnapshot(keysFixtureText);
    assert.equal(keysParsed.ok, true, 'snapshot-keys.json parses');
    assert.equal(keysParsed.snapshot.tickets.incidents.records.length, 1, 'snapshot-keys: only the first valid incident is kept');
    assert.equal(keysParsed.snapshot.tickets.incidents.dropped, 2, 'snapshot-keys: blank and repeated keys are both dropped');
    assert.equal(keysParsed.snapshot.tickets.incidents.effectiveComplete, false, 'snapshot-keys: incidents is incomplete');
    assert.equal(keysParsed.snapshot.tickets.incidents.effectiveStatus, 'partial', 'snapshot-keys: incidents becomes partial');
    assert.equal(keysParsed.snapshot.tickets.changes.dropped, 0, 'snapshot-keys: changes drops nothing');
  }

  // Tolerant optional fields: absent, null, wrong type or outside a closed list reads as absent
  // and keeps the record.
  {
    const basePr = (extra) => ({
      key: 'pr:org/repo-a:202',
      kind: 'pr',
      repo: 'org/repo-a',
      number: 202,
      base: 'main',
      head: 'release/example-b',
      anomalies: [],
      ...extra,
    });
    const baseRun = (extra) => ({
      key: 'run:org/repo-a:104',
      kind: 'run',
      repo: 'org/repo-a',
      id: 104,
      created_at: '2026-11-20T08:00:00Z',
      status: 'completed',
      conclusion: 'success',
      head: 'main',
      ...extra,
    });
    const baseIssue = (extra) => ({
      key: 'issue:org/repo-a:recent',
      kind: 'issue',
      repo: 'org/repo-a',
      part: 'recent',
      error: 'Failed.',
      ...extra,
    });

    // Pull request author: the four contract values are kept; anything else reads as absent.
    for (const validAuthor of ['human', 'bot', 'dependabot', 'unknown']) {
      const snap = withRecord('pipeline', basePr({ author: validAuthor }));
      assert.equal(snap.pipeline.dropped, 0, `pr author ${validAuthor} is kept`);
      const pr = snap.pipeline.records.find((r) => r.key === 'pr:org/repo-a:202');
      assert.equal(pr.author, validAuthor, `pr keeps author ${validAuthor}`);
    }
    const omittedPr = withRecord('pipeline', basePr({})).pipeline.records.find((r) => r.key === 'pr:org/repo-a:202');
    for (const [label, value] of [
      ['null', null],
      ['wrong type (number)', 42],
      ['wrong type (object)', { login: 'x' }],
      ['outside closed list', 'external'],
      ['wrong case', 'HUMAN'],
      ['empty string', ''],
    ]) {
      const snap = withRecord('pipeline', basePr({ author: value }));
      assert.equal(snap.pipeline.dropped, 0, `pr author ${label} does not drop the record`);
      const pr = snap.pipeline.records.find((r) => r.key === 'pr:org/repo-a:202');
      assert.equal(pr.author, undefined, `pr author ${label} reads as absent`);
      assert.ok(!('author' in pr), `pr author ${label} is omitted from the parsed record`);
      assert.deepEqual(pr, omittedPr, `pr author ${label} matches an omitted author`);
    }

    // Wrong types on every optional field read as absent and keep their record.
    for (const badSprint of [null, 7, true, []]) {
      const snap = withRecord('work_tracker_stories', { ...validRecord('STRY00000002'), sprint: badSprint });
      assert.equal(snap.tickets.work_tracker_stories.dropped, 0, `story sprint ${JSON.stringify(badSprint)} keeps the record`);
      const story = snap.tickets.work_tracker_stories.records.find((r) => r.key === 'key-STRY00000002');
      assert.equal(story.sprint, undefined, `story sprint ${JSON.stringify(badSprint)} reads as absent`);
      assert.ok(!('sprint' in story), `story sprint ${JSON.stringify(badSprint)} is omitted`);
    }
    for (const badChanges of [null, 'CHG00000001', 7, [7]]) {
      const snap = withRecord('pipeline', baseRun({ changes: badChanges }));
      assert.equal(snap.pipeline.dropped, 0, `run changes ${JSON.stringify(badChanges)} keeps the record`);
      const run = snap.pipeline.records.find((r) => r.key === 'run:org/repo-a:104');
      assert.equal(run.changes, undefined, `run changes ${JSON.stringify(badChanges)} reads as absent`);
      assert.ok(!('changes' in run), `run changes ${JSON.stringify(badChanges)} is omitted`);
    }
    for (const badPrs of [null, '201', 201, [0], [1.5]]) {
      const snap = withRecord('pipeline', baseRun({ existing_prs: badPrs }));
      assert.equal(snap.pipeline.dropped, 0, `run existing_prs ${JSON.stringify(badPrs)} keeps the record`);
      const run = snap.pipeline.records.find((r) => r.key === 'run:org/repo-a:104');
      assert.equal(run.existing_prs, undefined, `run existing_prs ${JSON.stringify(badPrs)} reads as absent`);
      assert.ok(!('existing_prs' in run), `run existing_prs ${JSON.stringify(badPrs)} is omitted`);
    }
    for (const badRunId of [null, 1.5, 0, '101', 2 ** 53]) {
      const snap = withRecord('pipeline', baseIssue({ run_id: badRunId }));
      assert.equal(snap.pipeline.dropped, 0, `issue run_id ${JSON.stringify(badRunId)} keeps the record`);
      const rec = snap.pipeline.records.find((r) => r.key === 'issue:org/repo-a:recent');
      assert.equal(rec.run_id, undefined, `issue run_id ${JSON.stringify(badRunId)} reads as absent`);
      assert.ok(!('run_id' in rec), `issue run_id ${JSON.stringify(badRunId)} is omitted`);
    }

    // One document with null in every optional field across the reader.
    const allNulls = variant((s, doc) => {
      doc.generated_at = null;
      for (const source of Object.values(s)) {
        if (source && typeof source === 'object' && 'last_attempt_at' in source) {
          source.last_attempt_at = null;
          source.last_success_at = null;
          source.source_url = null;
        }
      }
      s.work_tracker_stories.records[0].sprint = null;
      s.work_tracker_stories.records[0].quality = null;
      s.work_tracker_stories.records[0].type = null;
      s.incidents.records[0].priority = null;
      s.incidents.records[0].type = null;
      s.incidents.records[0].service = null;
      s.incidents.records[0].assignee = null;
      s.incidents.records[0].opened_at = null;
      s.incidents.records[0].updated_at = null;
      s.incidents.records[0].detail = null;
      s.changes.records[0].window_start = null;
      s.changes.records[0].window_end = null;
      s.changes.records[0].type = null;
      s.ritms.records[0].catalog_item = null;
      s.approvals.records[0].reference = null;
      s.approvals.records[0].priority = null;
      s.approvals.records[0].assignee = null;
      s.approvals.records[0].opened_at = null;
      s.approvals.records[0].updated_at = null;
      s.pipeline.records[0].changes = null;
      s.pipeline.records[0].existing_prs = null;
      s.pipeline.records[0].annotations_complete = null;
      s.pipeline.records[0].gates = null;
      s.pipeline.records[0].scheduled_for = null;
      s.pipeline.records[0].known_warning = null;
      s.pipeline.records[2].author = null;
      s.pipeline.records[2].created_at = null;
      s.pipeline.records[4].run_id = null;
    });
    assert.equal(allNulls.generated_at, undefined, 'all-nulls: generated_at reads as absent');
    assert.ok(!('generated_at' in allNulls), 'all-nulls: generated_at is omitted');
    for (const key of TICKETS) {
      assert.equal(allNulls.tickets[key].dropped, 0, `all-nulls: ${key} drops nothing`);
      assert.equal(allNulls.tickets[key].envelope.last_attempt_at, null, `all-nulls: ${key} last_attempt_at is null`);
      assert.equal(allNulls.tickets[key].envelope.last_success_at, null, `all-nulls: ${key} last_success_at is null`);
    }
    assert.equal(allNulls.tickets.work_tracker_stories.records[0].sprint, undefined, 'all-nulls: story sprint is absent');
    assert.ok(!('source_url' in allNulls.tickets.incidents.envelope), 'all-nulls: source_url null reads as absent');
    assert.equal(allNulls.tickets.incidents.records[0].priority, undefined, 'all-nulls: incident priority is absent');
    assert.ok(!('detail' in allNulls.tickets.incidents.records[0]), 'all-nulls: incident detail null is omitted');
    assert.equal(allNulls.tickets.changes.records[0].window_start, undefined, 'all-nulls: change window_start is absent');
    assert.equal(allNulls.tickets.ritms.records[0].catalog_item, undefined, 'all-nulls: ritm catalog_item is absent');
    assert.equal(allNulls.approvals.dropped, 0, 'all-nulls: approvals drops nothing');
    assert.equal(allNulls.approvals.records[0].reference, undefined, 'all-nulls: approval reference is absent');
    assert.equal(allNulls.pipeline.dropped, 0, 'all-nulls: pipeline drops nothing');
    assert.equal(allNulls.pipeline.records[0].changes, undefined, 'all-nulls: run changes is absent');
    assert.equal(allNulls.pipeline.records[0].existing_prs, undefined, 'all-nulls: run existing_prs is absent');
    assert.equal(allNulls.pipeline.records[0].annotations_complete, undefined, 'all-nulls: run annotations_complete is absent');
    assert.equal(allNulls.pipeline.records[2].author, undefined, 'all-nulls: pr author is absent');
    assert.equal(allNulls.pipeline.records[2].created_at, undefined, 'all-nulls: pr created_at is absent');
    assert.equal(allNulls.pipeline.records[4].run_id, undefined, 'all-nulls: issue run_id is absent');
  }

  // Time kinds: envelope times and generated_at require ISO 8601 with an offset; calendar dates
  // validate real Gregorian days; instant comparison compares moments regardless of offset.
  {
    const badInstants = [
      '2026-11-20T12:00:00',
      '2026-11-20',
      '2026-11-20 12:00:00Z',
      '2026-02-31T00:00:00Z',
      '2025-02-29T00:00:00Z',
      '2026-11-20T12:00:00+24:00',
      'yesterday',
      '',
      null,
      12345,
      undefined,
    ];
    for (const value of badInstants) {
      const snap = variant((s, doc) => {
        if (value === undefined) delete doc.generated_at;
        else doc.generated_at = value;
        if (value === undefined) {
          delete s.changes.last_attempt_at;
          delete s.changes.last_success_at;
        } else {
          s.changes.last_attempt_at = value;
          s.changes.last_success_at = value;
        }
      });
      assert.equal(snap.generated_at, undefined, `generated_at ${JSON.stringify(value)} reads as absent`);
      assert.ok(!('generated_at' in snap), `generated_at ${JSON.stringify(value)} is omitted`);
      assert.equal(snap.tickets.changes.envelope.status, 'ok', `envelope stays valid for invalid time ${JSON.stringify(value)}`);
      assert.equal(snap.tickets.changes.envelope.last_attempt_at, null, `last_attempt_at ${JSON.stringify(value)} reads as absent`);
      assert.equal(snap.tickets.changes.envelope.last_success_at, null, `last_success_at ${JSON.stringify(value)} reads as absent`);
    }

    for (const valid of ['2026-11-19T09:11:00-03:00', '2026-11-20T12:00:00Z', '2024-02-29T23:59:59.5+05:30']) {
      const snap = variant((s, doc) => {
        doc.generated_at = valid;
        s.changes.last_attempt_at = valid;
        s.changes.last_success_at = valid;
      });
      assert.equal(snap.generated_at, valid, `generated_at ${valid} is kept`);
      assert.equal(snap.tickets.changes.envelope.last_attempt_at, valid, `last_attempt_at ${valid} is kept`);
      assert.equal(snap.tickets.changes.envelope.last_success_at, valid, `last_success_at ${valid} is kept`);
    }

    for (const date of ['2026-11-20', '2024-02-29', '2000-02-29']) {
      assert.equal(format.isCalendarDate(date), true, `isCalendarDate accepts ${date}`);
    }
    for (const date of ['2025-02-29', '2026-02-31', '2026-13-01', '2026-00-10', '0099-01-01', '2026-11-20T00:00:00Z', '20/11/2026', '']) {
      assert.equal(format.isCalendarDate(date), false, `isCalendarDate rejects ${JSON.stringify(date)}`);
    }

    assert.equal(
      format.sameInstant('2026-11-19T09:11:00-03:00', '2026-11-19T12:11:00Z'),
      true,
      'sameInstant matches two offsets of one moment',
    );
    assert.equal(
      format.sameInstant('2026-11-19T09:11:00-03:00', '2026-11-19T09:11:00Z'),
      false,
      'sameInstant rejects different moments',
    );
    assert.equal(
      format.sameInstant('2026-11-19T09:11:00', '2026-11-19T09:11:00Z'),
      false,
      'sameInstant rejects a timestamp without an offset',
    );
  }

  // Forward compatibility: a pinned copy of the pre-hou-0cn.3 reader and the current reader both
  // read all nine sources of the full contract fixture with 0 records dropped.
  {
    const pinnedReader = makePinnedV1Reader();
    const expectedCounts = {
      incidents: 2,
      changes: 1,
      work_tracker_stories: 1,
      work_tracker_bugs: 1,
      work_tracker_tasks: 1,
      work_tracker_subtasks: 1,
      ritms: 1,
    };
    const pinned = pinnedReader.parseSnapshot(fullFixtureText);
    assert.equal(pinned.ok, true, `pinned v1 reader parses snapshot-full.json: ${pinned.reason}`);
    const current = format.parseSnapshot(fullFixtureText);
    assert.equal(current.ok, true, `current reader parses snapshot-full.json: ${current.reason}`);

    for (const [label, snap] of [
      ['pinned v1 reader', pinned.snapshot],
      ['current reader', current.snapshot],
    ]) {
      for (const key of TICKETS) {
        const src = snap.tickets[key];
        assert.equal(src.dropped, 0, `${label}: full fixture drops 0 ${key}`);
        assert.equal(src.records.length, expectedCounts[key], `${label}: full fixture reads ${expectedCounts[key]} ${key}`);
        assert.equal(src.effectiveStatus, 'ok', `${label}: full fixture ${key} is ok`);
        assert.equal(src.effectiveComplete, true, `${label}: full fixture ${key} is complete`);
      }
      assert.equal(snap.approvals.dropped, 0, `${label}: full fixture drops 0 approvals`);
      assert.equal(snap.approvals.records.length, 1, `${label}: full fixture reads 1 approval`);
      assert.equal(snap.pipeline.dropped, 0, `${label}: full fixture drops 0 pipeline records`);
      assert.equal(snap.pipeline.records.length, 6, `${label}: full fixture reads 6 pipeline records`);
    }
    assert.equal(current.snapshot.generated_at, '2026-11-19T09:11:00-03:00', 'current reader keeps generated_at on full fixture');
    assert.equal(
      current.snapshot.pipeline.records.find((r) => r.key === 'pr:org/repo-a:201').author,
      'human',
      'current reader keeps pr author on full fixture',
    );

    // Unknown top-level and source keys outside the contract are ignored.
    const fullDoc = JSON.parse(fullFixtureText);
    const withExtras = format.readSnapshotDocument({
      ...fullDoc,
      future_top_level_block: { version: 99 },
      sources: { ...fullDoc.sources, another_unknown_source: 'ignored' },
    });
    assert.equal(withExtras.ok, true, 'extra unknown top-level and source keys parse');
    assert.deepEqual(withExtras.snapshot, current.snapshot, 'unknown top-level and source keys change nothing');
  }

  // The contract's new fields on the sample day: display fields, pipeline fields,
  // incident detail, daily load, observability, series and comparison.
  {
    const full = format.parseSnapshot(fullFixtureText);
    assert.equal(full.ok, true, 'full fixture parses');
    const snap = full.snapshot;
    assert.equal(snap.generated_at, '2026-11-19T09:11:00-03:00', 'full: generated_at is kept');
    assert.equal(snap.tickets.incidents.records[0].type, 'business', 'full: incident type is kept');
    assert.equal(snap.tickets.incidents.records[0].service, 'service-a', 'full: incident service is kept');
    assert.equal(snap.tickets.incidents.records[0].assignee, 'Example assignee', 'full: incident assignee is kept');
    assert.equal(snap.tickets.changes.records[0].window_start, '20/11/2026 09:00:00', 'full: change window_start is kept');
    assert.equal(snap.tickets.changes.records[0].window_end, '20/11/2026 11:00:00', 'full: change window_end is kept');
    assert.equal(snap.tickets.work_tracker_stories.records[0].quality, '85%', 'full: story quality is kept as the string it is');
    assert.equal(snap.tickets.ritms.records[0].catalog_item, 'Example catalog item', 'full: ritm catalog_item is kept');
    assert.equal(snap.approvals.records[0].reference, 'CHG00000001', 'full: approval reference is kept');
    assert.equal(snap.approvals.records[0].priority, '3 - Moderate', 'full: approval priority is kept');
    const run = snap.pipeline.records.find((r) => r.key === 'run:org/repo-a:101');
    assert.equal(run.annotations_complete, true, 'full: run annotations_complete is kept');
    assert.deepEqual(run.gates, ['approval-a'], 'full: run gates are kept');
    assert.deepEqual(run.scheduled_for, ['20/11/2026 09:00'], 'full: run scheduled_for is kept');
    assert.equal(run.known_warning, false, 'full: run known_warning is kept');
    const pr = snap.pipeline.records.find((r) => r.key === 'pr:org/repo-a:201');
    assert.equal(pr.author, 'human', 'full: pr author is kept');
    assert.equal(pr.created_at, '2026-11-19T07:30:00-03:00', 'full: pr created_at is kept as an instant');
    const budget = snap.pipeline.records.find((r) => r.key === 'issue:budget');
    assert.equal(budget.used, 95, 'full: budget used is kept');
    const detail = snap.tickets.incidents.records[0].detail;
    assert.equal(detail.description, 'Synthetic incident description.', 'full: detail description is kept');
    assert.equal(detail.attributes.length, 1, 'full: detail attributes are kept');
    assert.equal(detail.notes.length, 2, 'full: detail notes are kept');
    assert.equal(detail.tasks.length, 1, 'full: detail tasks are kept');
    assert.equal(detail.attachments.length, 1, 'full: detail attachments are kept');
    assert.equal(detail.transcript, 'Synthetic transcript text.', 'full: detail transcript is kept');
    assert.ok(!('truncated' in detail), 'full: detail without cuts has no truncated');
    assert.ok(!('transcriptTruncated' in detail), 'full: detail without cuts has no transcriptTruncated');
    assert.equal(snap.daily_load.summary.day_status, 'ok', 'full: daily_load summary is kept');
    assert.equal(snap.daily_load.days.length, 2, 'full: daily_load days are kept');
    assert.equal(snap.daily_load.dispatch_expected, true, 'full: daily_load dispatch_expected is kept');
    assert.equal(snap.observability_logs.records[0].errors_last_hour, 12, 'full: logs record is kept');
    assert.equal(snap.observability_apm.records[0].status, 'ok', 'full: apm record is kept');
    assert.equal(snap.observability_apm.records[0].error_rate, 0.004, 'full: apm error_rate is kept');
    assert.equal(snap.observability_monitors.records[0].monitors.length, 2, 'full: monitors are kept');
    assert.equal(snap.series.records[0].service, 'service-a', 'full: series service is kept');
    assert.equal(snap.series.interval_minutes, 30, 'full: series interval is kept');
    assert.equal(snap.series.end_at, '2026-11-19T09:00:00-03:00', 'full: series end_at is kept');
    assert.ok(snap.comparison, 'full: comparison is kept');
    assert.equal(snap.comparison.reference, 'yesterday', 'full: comparison reference is kept');
    assert.equal(snap.tickets.incidents.envelope.source_url, 'https://example.com/incident_list.do?sysparm_query=scope-a', 'full: source_url is kept as the text it is');
  }

  // One case per source per data state: sample day, confirmed empty, partial,
  // session expired and not collected.
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readFull = (edit) => {
      const doc = fullDoc();
      if (edit) edit(doc.sources, doc);
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'full variant reads');
      return result.snapshot;
    };
    const checkState = (source, { status, records, dropped, completeExpected }) => {
      assert.equal(source.effectiveStatus, status, `${source.key} effective status`);
      assert.equal(source.effectiveComplete, completeExpected, `${source.key} effective complete`);
      assert.equal(source.records.length, records, `${source.key} records`);
      assert.equal(source.dropped, dropped, `${source.key} dropped`);
    };
    // Confirmed empty: ok and complete with no records.
    {
      const snap = readFull((s) => {
        for (const key of [...TICKETS, 'approvals', 'pipeline']) s[key].records = [];
        s.observability_logs.records = [];
        s.observability_apm.records = [];
        s.observability_monitors.records = [];
        s.series.records = [];
        s.daily_load.days = [];
      });
      for (const key of TICKETS) checkState(snap.tickets[key], { status: 'ok', records: 0, dropped: 0, completeExpected: true });
      checkState(snap.approvals, { status: 'ok', records: 0, dropped: 0, completeExpected: true });
      checkState(snap.pipeline, { status: 'ok', records: 0, dropped: 0, completeExpected: true });
      checkState(snap.observability_logs, { status: 'ok', records: 0, dropped: 0, completeExpected: true });
      checkState(snap.series, { status: 'ok', records: 0, dropped: 0, completeExpected: true });
      assert.deepEqual(snap.daily_load.freshness, { state: 'confirmed' }, 'daily_load confirmed empty is confirmed');
    }
    // Partial: the envelope says partial.
    for (const name of ['incidents', 'daily_load', 'observability_logs', 'observability_apm', 'observability_monitors', 'series']) {
      const snap = readFull((s) => Object.assign(s[name], { status: 'partial', complete: false }));
      const source = name === 'incidents' ? snap.tickets[name] : snap[name];
      assert.equal(source.effectiveStatus, 'partial', `${name} partial envelope reads partial`);
      assert.equal(source.effectiveComplete, false, `${name} partial envelope is not complete`);
    }
    // Session expired.
    for (const name of ['changes', 'approvals', 'pipeline', 'daily_load', 'observability_logs', 'series']) {
      const snap = readFull((s) => Object.assign(s[name], { status: 'auth_expired', complete: false }));
      const source = snap.tickets[name] ?? snap[name];
      assert.equal((source ?? snap[name]).effectiveStatus, 'auth_expired', `${name} auth_expired reads auth_expired`);
    }
    // Not collected.
    for (const name of ['ritms', 'daily_load', 'observability_apm', 'series']) {
      const snap = readFull((s) => delete s[name]);
      const source = snap.tickets[name] ?? snap[name];
      assert.equal(source.effectiveStatus, 'not_collected', `${name} missing reads not_collected`);
      assert.equal(source.records.length, 0, `${name} missing has no records`);
    }
  }

  // Hostile values: HTML-shaped strings stay text; hostile links stay text (the route vets them).
  {
    const hostileTitle = '<img src=x onerror=alert(1)>';
    const snap = variant((s) => {
      s.incidents.records[0].title = hostileTitle;
      s.incidents.records[0].link = 'javascript:alert(1)';
      s.incidents.source_url = 'https://user:pass@example.com/incidents';
    });
    assert.equal(snap.tickets.incidents.records[0].title, hostileTitle, 'hostile HTML title is kept as text');
    assert.equal(snap.tickets.incidents.records[0].link, 'javascript:alert(1)', 'hostile javascript: link is kept as text by the reader');
    assert.equal(snap.tickets.incidents.envelope.source_url, 'https://user:pass@example.com/incidents', 'hostile source_url with credentials is kept as text by the reader');
    const otherHost = variant((s) => {
      s.changes.source_url = 'https://other.example.com/changes';
    });
    assert.equal(otherHost.tickets.changes.envelope.source_url, 'https://other.example.com/changes', 'source_url on another host is kept as text by the reader');
    const malformed = variant((s) => {
      s.ritms.source_url = 'not a url';
      s.ritms.records[0].title = '<script>alert(1)</script>';
    });
    assert.equal(malformed.tickets.ritms.envelope.source_url, 'not a url', 'malformed source_url is kept as text by the reader');
    assert.equal(malformed.tickets.ritms.records[0].title, '<script>alert(1)</script>', 'hostile script title is kept as text');
    const invalidDate = variant((s, doc) => {
      doc.generated_at = '2026-02-31T09:11:00-03:00';
      s.changes.records[0].link = 'https://example.com:abc/change';
    });
    assert.equal(invalidDate.generated_at, undefined, 'invalid generated_at date reads as absent');
    assert.equal(invalidDate.tickets.changes.records[0].link, 'https://example.com:abc/change', 'malformed link with a bad port is kept as text by the reader');
  }

  // A pipeline record with none of the new fields still reads.
  {
    const snap = variant((s) => {
      s.pipeline.records.push({
        key: 'run:org/repo-c:999',
        kind: 'run',
        repo: 'org/repo-c',
        id: 999,
        created_at: '2026-11-20T08:00:00Z',
        status: 'waiting',
        conclusion: null,
        head: null,
      });
    });
    const run = snap.pipeline.records.find((r) => r.key === 'run:org/repo-c:999');
    assert.ok(run, 'pipeline run without new fields reads');
    assert.equal(run.annotations_complete, undefined, 'missing annotations_complete reads as absent');
    assert.ok(!('annotations_complete' in run), 'missing annotations_complete is omitted');
    assert.equal(snap.pipeline.dropped, 0, 'a pipeline record with none of the new fields drops nothing');
  }

  // Transcript over 65,536 bytes: ASCII, multibyte, surrogate pair on the boundary.
  {
    const suffix = '… (truncado)';
    const byteLength = (text) => new TextEncoder().encode(text).length;
    const fullDoc = () => JSON.parse(fullFixtureText);
    const withTranscript = (value) => {
      const doc = fullDoc();
      doc.sources.incidents.records[0].detail = { transcript: value };
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'transcript variant reads');
      return result.snapshot.tickets.incidents.records[0].detail;
    };
    const ascii = 'a'.repeat(70000);
    const cutAscii = withTranscript(ascii);
    assert.equal(cutAscii.transcriptTruncated, true, 'ASCII transcript over the bound sets transcriptTruncated');
    assert.ok(cutAscii.transcript.endsWith(suffix), 'ASCII transcript over the bound appends the suffix');
    assert.ok(byteLength(cutAscii.transcript) <= 65536, 'ASCII transcript cut fits the bound');
    const multibyte = 'é'.repeat(40000);
    assert.ok(byteLength(multibyte) > 65536, 'precondition: multibyte transcript exceeds the bound');
    const cutMulti = withTranscript(multibyte);
    assert.equal(cutMulti.transcriptTruncated, true, 'multibyte transcript over the bound sets transcriptTruncated');
    assert.ok(cutMulti.transcript.endsWith(suffix), 'multibyte transcript appends the suffix');
    assert.ok(byteLength(cutMulti.transcript) <= 65536, 'multibyte transcript cut fits the bound');
    const emoji = '😀'.repeat(20000);
    assert.ok(byteLength(emoji) > 65536, 'precondition: surrogate-pair transcript exceeds the bound');
    const cutEmoji = withTranscript(emoji);
    assert.equal(cutEmoji.transcriptTruncated, true, 'surrogate-pair transcript sets transcriptTruncated');
    assert.ok(cutEmoji.transcript.endsWith(suffix), 'surrogate-pair transcript appends the suffix');
    assert.ok(byteLength(cutEmoji.transcript) <= 65536, 'surrogate-pair transcript cut fits the bound');
    const body = cutEmoji.transcript.slice(0, -suffix.length);
    assert.doesNotMatch(body, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'surrogate-pair cut keeps no lone high surrogate');
    assert.doesNotMatch(body, /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, 'surrogate-pair cut keeps no lone low surrogate');
    const exact = 'b'.repeat(65536 - byteLength(suffix)) + suffix;
    assert.ok(byteLength(exact) <= 65536, 'precondition: exact-bound transcript fits');
    const kept = withTranscript('c'.repeat(100));
    assert.ok(!('transcriptTruncated' in kept), 'short transcript has no transcriptTruncated');
  }

  // Detail bounds and per-entry tolerance.
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readDetail = (detail) => {
      const doc = fullDoc();
      doc.sources.incidents.records[0].detail = detail;
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'detail variant reads');
      return result.snapshot.tickets.incidents.records[0];
    };
    const pair = (n) => ({ label: `L${n}`, value: `V${n}` });
    const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));
    const overPairs = readDetail({ attributes: many(101, pair) });
    assert.equal(overPairs.detail.attributes.length, 100, 'attributes over 100 are cut to 100');
    assert.deepEqual(overPairs.detail.truncated, ['attributes'], 'cut attributes are named in truncated');
    const overNotes = readDetail({ notes: many(501, (i) => ({ author: `A${i}`, kind: 'work', hidden: false, at: '2026-11-19T08:40:00-03:00', body: `B${i}` })) });
    assert.equal(overNotes.detail.notes.length, 500, 'notes over 500 are cut to 500');
    assert.deepEqual(overNotes.detail.truncated, ['notes'], 'cut notes are named in truncated');
    const overTasks = readDetail({
      tasks: many(201, (i) => ({ key: `k${i}`, number: `N${i}`, title: `T${i}`, state: 'Open' })),
    });
    assert.equal(overTasks.detail.tasks.length, 200, 'tasks over 200 are cut to 200');
    assert.deepEqual(overTasks.detail.truncated, ['tasks'], 'cut tasks are named in truncated');
    const overAttachments = readDetail({ attachments: many(201, (i) => ({ name: `n${i}`, meta: `m${i}` })) });
    assert.equal(overAttachments.detail.attachments.length, 200, 'attachments over 200 are cut to 200');
    assert.deepEqual(overAttachments.detail.truncated, ['attachments'], 'cut attachments are named in truncated');
    const malformed = readDetail({
      description: 'kept',
      attributes: [{ label: 'ok', value: 'v' }, { label: 7, value: 'bad' }, { value: 'missing label' }],
      notes: [
        { author: 'A', kind: 'work', hidden: false, at: '2026-11-19T08:40:00-03:00', body: 'kept' },
        { author: 'B', kind: 'nope', hidden: false, at: '2026-11-19T08:40:00-03:00', body: 'bad kind' },
        { author: 'C', kind: 'work', hidden: 'no', at: '2026-11-19T08:40:00-03:00', body: 'bad hidden' },
      ],
      tasks: [
        { key: 'k1', number: 'N1', title: 'T1', state: 'Open' },
        { number: 'N2', title: 'T2', state: 'Open' },
      ],
      attachments: [{ name: 'n', meta: 'm' }, { name: 5, meta: 'm' }],
      transcript: { text: 'not a string' },
    });
    assert.equal(malformed.detail.description, 'kept', 'detail description is kept');
    assert.equal(malformed.detail.attributes.length, 1, 'malformed pair entries drop the entry');
    assert.equal(malformed.detail.notes.length, 1, 'malformed note entries drop the entry');
    assert.equal(malformed.detail.tasks.length, 1, 'malformed task entries drop the entry');
    assert.equal(malformed.detail.attachments.length, 1, 'malformed attachment entries drop the entry');
    assert.ok(!('transcript' in malformed.detail), 'transcript object reads as absent');
    assert.equal(malformed.detail && malformed.key !== undefined ? malformed.number : undefined, 'INC00000001', 'a malformed detail entry keeps the incident');
    const longText = readDetail({ description: 'x'.repeat(20000) });
    assert.ok(new TextEncoder().encode(longText.detail.description).length <= 16384, 'detail text over 16,384 bytes is cut');
    assert.ok(longText.detail.description.endsWith('… (truncado)'), 'detail text cut appends the suffix');
  }

  // Comparison: mismatched snapshot_at ignored; two offsets of one instant agree.
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readWithComparison = (edit) => {
      const doc = fullDoc();
      if (edit) edit(doc);
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'comparison variant reads');
      return result.snapshot;
    };
    const same = readWithComparison();
    assert.ok(same.comparison, 'sample day keeps its comparison');
    const otherInstant = readWithComparison((doc) => {
      doc.comparison.snapshot_at = '2026-11-19T09:12:00-03:00';
    });
    assert.equal(otherInstant.comparison, undefined, 'comparison with another instant than generated_at is ignored');
    const otherOffset = readWithComparison((doc) => {
      doc.comparison.snapshot_at = '2026-11-19T12:11:00Z';
    });
    assert.ok(otherOffset.comparison, 'two offsets of one instant agree');
    assert.equal(otherOffset.comparison.snapshot_at, '2026-11-19T12:11:00Z', 'comparison keeps the offset it was written with');
    const unknownKey = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records.NOT_A_KEY = { kind: 'new', changed: [], chronic: false };
    });
    assert.ok(!('NOT_A_KEY' in unknownKey.comparison.sources.incidents.records), 'comparison entry whose key is not in the source records is ignored');
    const unavailable = readWithComparison((doc) => {
      doc.comparison.sources.incidents.available = false;
    });
    assert.ok(!('incidents' in unavailable.comparison.sources), 'comparison source with available false has no comparison');
    const badReference = readWithComparison((doc) => {
      doc.comparison.reference = 'tomorrow';
    });
    assert.equal(badReference.comparison, undefined, 'comparison with a reference outside yesterday/previous/null is ignored');
    const nullAbsent = readWithComparison((doc) => {
      doc.comparison.reference = null;
      delete doc.comparison.reference_at;
    });
    assert.ok(nullAbsent.comparison, 'comparison with reference null and absent reference_at is kept');
    assert.equal(nullAbsent.comparison.reference, null, 'reference null is kept');
    assert.ok(!('reference_at' in nullAbsent.comparison), 'absent reference_at with reference null reads as absent');
    const nullNull = readWithComparison((doc) => {
      doc.comparison.reference = null;
      doc.comparison.reference_at = null;
    });
    assert.ok(nullNull.comparison, 'comparison with reference null and null reference_at is kept');
    assert.equal(nullNull.comparison.reference, null, 'reference null with null reference_at keeps the reference');
    assert.ok(!('reference_at' in nullNull.comparison), 'null reference_at with reference null reads as absent');
    const missingAt = readWithComparison((doc) => {
      delete doc.comparison.reference_at;
    });
    assert.equal(missingAt.comparison, undefined, 'comparison with reference yesterday and absent reference_at is ignored');
    const badChangedItem = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000102'].changed = ['state', 'bogus', 'priority'];
    });
    assert.deepEqual(
      badChangedItem.comparison.sources.incidents.records['00000000000000000000000000000102'].changed,
      ['state', 'priority'],
      'comparison changed outside its four values is left out of the list',
    );
    assert.equal(
      badChangedItem.comparison.sources.incidents.records['00000000000000000000000000000102'].kind,
      'changed',
      'comparison entry with one bad changed item keeps its kind',
    );
    const missingChanged = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000101'] = { kind: 'new', chronic: true };
    });
    assert.deepEqual(
      missingChanged.comparison.sources.incidents.records['00000000000000000000000000000101'].changed,
      [],
      'comparison missing changed reads as an empty list',
    );
    const malformedChanged = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000101'] = { kind: 'new', changed: 'state', chronic: true };
    });
    assert.deepEqual(
      malformedChanged.comparison.sources.incidents.records['00000000000000000000000000000101'].changed,
      [],
      'comparison malformed changed reads as an empty list',
    );
    const missingChronic = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000101'] = { kind: 'new', changed: [] };
    });
    assert.equal(
      missingChronic.comparison.sources.incidents.records['00000000000000000000000000000101'].chronic,
      false,
      'comparison missing chronic reads as false',
    );
    const badChronic = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000101'] = { kind: 'new', changed: [], chronic: 'yes' };
    });
    assert.equal(
      badChronic.comparison.sources.incidents.records['00000000000000000000000000000101'].chronic,
      false,
      'comparison non-boolean chronic reads as false',
    );
    const unknownKind = readWithComparison((doc) => {
      doc.comparison.sources.incidents.records['00000000000000000000000000000101'] = { kind: 'renamed', changed: [], chronic: false };
    });
    assert.ok(
      !('00000000000000000000000000000101' in unknownKind.comparison.sources.incidents.records),
      'comparison unknown kind still drops the entry',
    );
  }

  // Series: repeated service, bad metric, negative value, more than one day.
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readSeries = (edit) => {
      const doc = fullDoc();
      edit(doc.sources.series);
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'series variant reads');
      return result.snapshot.series;
    };
    const repeated = readSeries((series) => {
      series.records.push({ service: 'service-a', metrics: { log_errors: [1] } });
    });
    assert.equal(repeated.records.length, 1, 'series repeated service keeps its first record');
    assert.equal(repeated.dropped, 1, 'series repeated service drops the rest');
    assert.equal(repeated.effectiveComplete, false, 'series repeated service makes the source incomplete');
    const badMetric = readSeries((series) => {
      series.records[0].metrics.log_errors = 'not a list';
    });
    assert.equal(badMetric.records[0].metrics.log_errors, undefined, 'series metric that is not a list of numbers or nulls is dropped');
    assert.equal(badMetric.effectiveComplete, false, 'series dropped metric makes the source incomplete');
    const negative = readSeries((series) => {
      series.records[0].metrics.requests = [5, -1, 3];
    });
    assert.equal(negative.records[0].metrics.requests, undefined, 'series negative value drops its metric');
    assert.equal(negative.effectiveComplete, true, 'series negative value keeps the source complete');
    const tooLong = readSeries((series) => {
      series.interval_minutes = 60;
      series.records[0].metrics.log_errors = Array.from({ length: 25 }, () => 1);
    });
    assert.equal(tooLong.records.length, 0, 'series with more than one day of buckets is dropped whole');
    assert.equal(tooLong.effectiveComplete, false, 'series dropped whole is incomplete');
    const overlongMetric = readSeries((series) => {
      series.records[0].metrics.log_errors = Array.from({ length: 49 }, () => 1);
    });
    assert.equal(overlongMetric.records.length, 1, 'series metric longer than 48 is dropped, keeping the service');
    assert.equal(overlongMetric.records[0].metrics.log_errors, undefined, 'overlong metric is absent');
    assert.equal(overlongMetric.effectiveComplete, false, 'series overlong metric makes the source incomplete');
    const badEnd = readSeries((series) => {
      series.end_at = 'not an instant';
    });
    assert.equal(badEnd.records.length, 0, 'series with an end_at that is not an instant is dropped');
  }

  // Observability: wrong types drop the record; absent numbers stay (a dash on screen).
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readObs = (name, edit) => {
      const doc = fullDoc();
      edit(doc.sources[name]);
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, `${name} variant reads`);
      return result.snapshot[name];
    };
    const badLogs = readObs('observability_logs', (source) => {
      source.records.push({ service: 'service-b', errors_last_hour: 'many' });
    });
    assert.equal(badLogs.dropped, 1, 'logs record with a field of the wrong type is dropped');
    assert.equal(badLogs.effectiveComplete, false, 'logs dropped record makes its source incomplete');
    const absentNumber = readObs('observability_logs', (source) => {
      source.records.push({ service: 'service-b' });
    });
    assert.equal(absentNumber.dropped, 0, 'logs record with absent numbers drops nothing');
    assert.equal(absentNumber.records.find((r) => r.service === 'service-b').errors_last_hour, undefined, 'logs absent number shows a dash');
    const blankService = readObs('observability_logs', (source) => {
      source.records.push({ service: '   ', errors_last_hour: 1, errors_d1: 1, errors_d7: 1 });
    });
    assert.equal(blankService.dropped, 1, 'logs record with a blank service is dropped');
    const repeatedService = readObs('observability_logs', (source) => {
      source.records.push({ service: 'service-a', errors_last_hour: 1, errors_d1: 1, errors_d7: 1 });
    });
    assert.equal(repeatedService.dropped, 1, 'logs repeated service drops the rest');
    const badApm = readObs('observability_apm', (source) => {
      source.records.push({ service: 'service-c', status: 'weird' });
    });
    assert.equal(badApm.dropped, 1, 'apm record with a status outside ok/no_data is dropped');
    const badRate = readObs('observability_apm', (source) => {
      source.records.push({ service: 'service-c', status: 'ok', error_rate: 2 });
    });
    assert.equal(badRate.dropped, 1, 'apm record with an error_rate outside 0 to 1 is dropped');
    const badMonitor = readObs('observability_monitors', (source) => {
      source.records[0].monitors.push({ id: 'x', state: 'OK' });
    });
    assert.equal(badMonitor.dropped, 0, 'monitors malformed entry drops the entry, not the record');
    assert.equal(badMonitor.effectiveComplete, false, 'monitors dropped entry makes its source incomplete');
    assert.equal(badMonitor.records[0].monitors.length, 2, 'monitors keeps the valid entries');
  }

  // Daily load: unknown day_status, unreadable dates and repeated days make it incomplete.
  {
    const fullDoc = () => JSON.parse(fullFixtureText);
    const readDaily = (edit) => {
      const doc = fullDoc();
      edit(doc.sources.daily_load);
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, true, 'daily_load variant reads');
      return result.snapshot.daily_load;
    };
    // The collector's five verdicts, as the daily table of the contract lists them.
    for (const status of ['ok', 'late', 'not_run', 'failed', 'not_expected']) {
      const kept = readDaily((daily) => {
        daily.summary.day_status = status;
      });
      assert.equal(kept.summary.day_status, status, `daily_load day_status ${status} is kept`);
      assert.equal(kept.effectiveComplete, true, `daily_load day_status ${status} keeps the source complete`);
    }
    const unknownStatus = readDaily((daily) => {
      daily.summary.day_status = 'weird';
    });
    assert.equal(unknownStatus.effectiveComplete, false, 'daily_load summary with an unknown day_status makes the source incomplete');
    const badDate = readDaily((daily) => {
      daily.summary.date = '2026-02-31';
    });
    assert.equal(badDate.effectiveComplete, false, 'daily_load summary with an unreadable date makes the source incomplete');
    const badDay = readDaily((daily) => {
      daily.days.push({ date: 'not a date' });
    });
    assert.equal(badDay.dropped, 1, 'daily_load day with an unreadable date is dropped');
    assert.equal(badDay.effectiveComplete, false, 'daily_load dropped day makes the source incomplete');
    const repeatedDay = readDaily((daily) => {
      daily.days.push({ ...daily.days[0] });
    });
    assert.equal(repeatedDay.dropped, 1, 'daily_load day with a repeated date is dropped');
    const tooMany = readDaily((daily) => {
      daily.days = Array.from({ length: 6 }, (_, i) => ({ date: `2026-11-${String(10 + i).padStart(2, '0')}` }));
    });
    assert.equal(tooMany.days.length, 5, 'daily_load keeps up to five days');
    assert.equal(tooMany.effectiveComplete, false, 'daily_load with more than five days is incomplete');
    const noRecords = readDaily((daily) => {
      delete daily.records;
    });
    assert.equal(noRecords.summary.day_status, 'ok', 'daily_load without records keeps its summary');
    assert.equal(noRecords.days.length, 2, 'daily_load without records keeps its days');
    assert.equal(noRecords.effectiveStatus, 'ok', 'daily_load without records stays ok');
    assert.equal(noRecords.effectiveComplete, true, 'daily_load without records stays complete');
    const noDispatchExpected = readDaily((daily) => {
      delete daily.dispatch_expected;
    });
    assert.equal(noDispatchExpected.effectiveComplete, true, 'daily_load without dispatch_expected stays complete');
    assert.ok(!('dispatch_expected' in noDispatchExpected), 'daily_load absent dispatch_expected reads as absent');
    const nullDispatchExpected = readDaily((daily) => {
      daily.dispatch_expected = null;
    });
    assert.equal(nullDispatchExpected.effectiveComplete, true, 'daily_load null dispatch_expected stays complete');
    assert.ok(!('dispatch_expected' in nullDispatchExpected), 'daily_load null dispatch_expected reads as absent');
    const badDispatchExpected = readDaily((daily) => {
      daily.dispatch_expected = 'yes';
    });
    assert.equal(badDispatchExpected.effectiveComplete, true, 'daily_load non-boolean dispatch_expected stays complete');
    assert.ok(!('dispatch_expected' in badDispatchExpected), 'daily_load non-boolean dispatch_expected reads as absent');
  }

  // The reader's schemas and the presence check name the same fields.
  {
    const checkText = fs.readFileSync(new URL('./check-snapshot-contract.mjs', import.meta.url), 'utf8');
    const match = checkText.match(/const CONTRACT_FIELDS = (\{[\s\S]*?\n\});/);
    assert.ok(match, 'the check defines CONTRACT_FIELDS');
    const checkFields = new Function(`"use strict"; return (${match[1]});`)();
    const readerFields = format.READER_RECORD_FIELDS;
    assert.deepEqual(Object.keys(readerFields).sort(), Object.keys(checkFields).sort(), 'reader and check name the same sources');
    for (const name of Object.keys(checkFields).sort()) {
      assert.deepEqual([...readerFields[name]].sort(), [...checkFields[name]].sort(), `reader and check name the same fields for ${name}`);
    }
  }

  // Unreadable files.
  {
    const unreadable = (label, doc) => {
      const result = format.readSnapshotDocument(doc);
      assert.equal(result.ok, false, `${label} is unreadable`);
      assert.ok(result.reason.length > 0, `${label} comes with a reason`);
    };
    const parsed = format.parseSnapshot('{"schema_version": 1, "sources": {');
    assert.equal(parsed.ok, false, 'a file that is not JSON is unreadable');
    unreadable('schema_version 2', { ...base(), schema_version: 2 });
    unreadable('schema_version "1"', { ...base(), schema_version: '1' });
    unreadable('no schema_version', { sources: base().sources });
    unreadable('sources []', { ...base(), sources: [] });
    unreadable('sources null', { ...base(), sources: null });
    unreadable('no sources', { schema_version: 1 });
    unreadable('a root array', [base()]);
    unreadable('a root null', null);
  }
}

// Pinned copy of the baseline v1 reader (lib/snapshot-format.ts before hou-0cn.3). Kept here so
// a forward-compatibility regression in scripts/fixtures/snapshot-full.json fails the suite.
function makePinnedV1Reader() {
  const { z } = require('zod');
  const TICKET_SOURCES = [
    'incidents',
    'changes',
    'work_tracker_stories',
    'work_tracker_bugs',
    'work_tracker_tasks',
    'work_tracker_subtasks',
    'ritms',
  ];
  const TRACKER_LISTS = ['work_tracker_stories', 'work_tracker_bugs', 'work_tracker_tasks', 'work_tracker_subtasks'];
  const SOURCE_STATUSES = ['not_collected', 'ok', 'partial', 'error', 'auth_expired'];
  const positiveInt = z.number().int().positive();
  const forbidden = z.never().optional();
  const envelopeSchema = z.object({
    label: z.string(),
    provider: z.string().nullable(),
    status: z.enum(SOURCE_STATUSES),
    complete: z.boolean(),
    last_attempt_at: z.string().nullable(),
    last_success_at: z.string().nullable(),
    error: z.string().nullable(),
    records: z.array(z.unknown()),
  });
  const ticketFields = {
    key: z.string(),
    number: z.string(),
    title: z.string(),
    state: z.string(),
    link: z.string(),
  };
  const ticketRecordSchema = z.object(ticketFields);
  const trackerRecordSchema = z.object({ ...ticketFields, sprint: z.string().optional() });
  const approvalRecordSchema = z.object({ ...ticketFields, record_type: z.string() });
  const runRecordSchema = z.object({
    kind: z.literal('run'),
    key: z.string(),
    id: positiveInt,
    repo: z.string(),
    created_at: z.string(),
    status: z.string(),
    conclusion: z.string().nullable(),
    head: z.string().nullable(),
    changes: z.array(z.string()).optional(),
    existing_prs: z.array(positiveInt).optional(),
  });
  const prRecordSchema = z.object({
    kind: z.literal('pr'),
    key: z.string(),
    number: positiveInt,
    repo: z.string(),
    base: z.string(),
    head: z.string(),
    anomalies: z.array(z.string()),
  });
  const budgetIssueSchema = z.object({
    kind: z.literal('issue'),
    key: z.string(),
    part: z.literal('budget'),
    limit: positiveInt,
    repo: forbidden,
    run_id: forbidden,
  });
  const repoIssueSchema = z.object({
    kind: z.literal('issue'),
    key: z.string(),
    part: z.string().min(1).refine((part) => part !== 'budget'),
    repo: z.string(),
    error: z.string(),
    run_id: positiveInt.nullable().optional(),
    limit: forbidden,
  });
  const pipelineRecordSchema = z.union([runRecordSchema, prRecordSchema, budgetIssueSchema, repoIssueSchema]);
  const absentEnvelope = (key) => ({
    label: key,
    provider: null,
    status: 'not_collected',
    complete: false,
    last_attempt_at: null,
    last_success_at: null,
    error: null,
  });
  const invalidEnvelope = (key) => ({ ...absentEnvelope(key), status: 'error', error: 'invalid envelope' });
  const buildSource = (key, envelope, records, dropped) => {
    const effectiveComplete = envelope.complete && dropped === 0;
    const effectiveStatus = envelope.status === 'ok' && !effectiveComplete ? 'partial' : envelope.status;
    return { key, envelope, records, dropped, effectiveStatus, effectiveComplete };
  };
  const readSource = (sources, key, recordSchema) => {
    if (!Object.prototype.hasOwnProperty.call(sources, key)) return buildSource(key, absentEnvelope(key), [], 0);
    const parsed = envelopeSchema.safeParse(sources[key]);
    if (!parsed.success) return buildSource(key, invalidEnvelope(key), [], 0);
    const { records: rawRecords, ...envelope } = parsed.data;
    const records = [];
    let dropped = 0;
    for (const raw of rawRecords) {
      const record = recordSchema.safeParse(raw);
      if (record.success) records.push(record.data);
      else dropped += 1;
    }
    return buildSource(key, envelope, records, dropped);
  };
  const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  const readSnapshotDocument = (document) => {
    if (!isPlainObject(document)) return { ok: false, reason: 'the snapshot is not a JSON object' };
    if (document.schema_version !== 1) return { ok: false, reason: "the snapshot's schema_version is not 1" };
    if (!isPlainObject(document.sources)) return { ok: false, reason: "the snapshot's sources is not an object" };
    const tickets = {};
    for (const key of TICKET_SOURCES) {
      tickets[key] = readSource(document.sources, key, TRACKER_LISTS.includes(key) ? trackerRecordSchema : ticketRecordSchema);
    }
    return {
      ok: true,
      snapshot: {
        tickets,
        approvals: readSource(document.sources, 'approvals', approvalRecordSchema),
        pipeline: readSource(document.sources, 'pipeline', pipelineRecordSchema),
      },
    };
  };
  return {
    parseSnapshot(text) {
      let document;
      try {
        document = JSON.parse(text);
      } catch {
        return { ok: false, reason: 'the snapshot is not valid JSON' };
      }
      return readSnapshotDocument(document);
    },
  };
}

// ------------------------------------------------------------------ child: lib/snapshot.ts

function runChild(which, files) {
  const realFs = require('node:fs');
  const counts = { reads: 0, opens: 0, closes: 0 };
  // Only reads of a descriptor count: lib/config.ts reads config.json by path.
  const spiedFs = {
    ...realFs,
    readFileSync(target, ...rest) {
      if (typeof target === 'number') counts.reads += 1;
      return realFs.readFileSync(target, ...rest);
    },
    openSync(...args) {
      const fd = realFs.openSync(...args);
      counts.opens += 1;
      return fd;
    },
    closeSync(fd) {
      counts.closes += 1;
      return realFs.closeSync(fd);
    },
  };
  const load = makeLoader((id) => {
    if (id === 'server-only') return {};
    if (id === 'node:fs' || id === 'fs') return spiedFs;
    return require(id);
  });
  const config = load('config');
  const { readSnapshot } = load('snapshot');
  const read = () => {
    const result = readSnapshot();
    assert.equal(counts.opens, counts.closes, `${which}: every descriptor opened is closed`);
    return result;
  };
  const firstNumber = (result) => {
    assert.equal(result.available, true, `${which}: the snapshot is available: ${result.reason}`);
    return result.snapshot.tickets.incidents.records[0].number;
  };
  const setPath = (snapshotPath) => config.saveConfig({ snapshotPath });
  const unavailable = (result, pattern, label) => {
    assert.equal(result.available, false, `${label}: unavailable`);
    assert.match(result.reason, pattern, `${label}: with its reason`);
  };
  const fileA = path.join(files, 'a.json');
  const fileC = path.join(files, 'c.json');

  if (which === 'unset') {
    unavailable(read(), /not set/, 'unset path');
    assert.equal(counts.opens, 0, 'unset path: nothing is opened');
  } else if (which === 'missing') {
    setPath(path.join(files, 'none.json'));
    unavailable(read(), /does not exist/, 'missing file');
  } else if (which === 'directory') {
    setPath(files);
    unavailable(read(), /not a regular file/, 'a directory');
    assert.equal(counts.reads, 0, 'a directory is never read');
  } else if (which === 'fifo') {
    setPath(path.join(files, 'pipe.json'));
    unavailable(read(), /not a regular file/, 'a named pipe');
    assert.equal(counts.reads, 0, 'a named pipe is never read');
  } else if (which === 'invalid-json') {
    setPath(fileA);
    unavailable(read(), /not valid JSON/, 'invalid JSON');
    assert.equal(counts.reads, 1, 'invalid JSON: read once');
    unavailable(read(), /not valid JSON/, 'invalid JSON again');
    assert.equal(counts.reads, 1, 'invalid JSON: the unchanged file is not read again');
  } else if (which === 'cache') {
    setPath(fileA);
    const first = read();
    assert.equal(firstNumber(first), 'INC00000001', 'cache: the file is read');
    assert.equal(read(), first, 'cache: a repeated call returns the cached result');
    read();
    assert.equal(counts.reads, 1, 'cache: one read across repeated calls');

    const before = fs.statSync(fileA);
    const temp = path.join(files, 'a.json.tmp');
    fs.writeFileSync(temp, fixtureText.replaceAll('INC00000001', 'INC00000002'));
    fs.renameSync(temp, fileA);
    assert.equal(fs.statSync(fileA).size, before.size, 'cache: the rewrite has equal length');
    assert.equal(firstNumber(read()), 'INC00000002', 'cache: an atomic rewrite of equal length is read again');
    assert.equal(counts.reads, 2, 'cache: two reads after an atomic rewrite');
    read();
    assert.equal(counts.reads, 2, 'cache: the rewritten file is cached in turn');

    setPath(fileC);
    assert.equal(firstNumber(read()), 'INC00000003', 'cache: a new path reads the other file');
    assert.equal(counts.reads, 3, 'cache: three reads after the path changes');
    // A symlink leaves the target's identity untouched, so only the path tells the two apart.
    const alias = path.join(files, 'c-alias.json');
    fs.symlinkSync(fileC, alias);
    setPath(alias);
    assert.equal(firstNumber(read()), 'INC00000003', 'cache: another path to the same file reads it');
    assert.equal(counts.reads, 4, 'cache: the cache is keyed on the path as well as the file');
    setPath(fileC);
    read();
    assert.equal(counts.reads, 5, 'cache: back to the first path reads again');

    setPath(null);
    unavailable(read(), /not set/, 'cache: snapshotPath cleared after a successful read');
    assert.equal(counts.reads, 5, 'cache: a cleared path reads nothing');
    setPath(fileC);
    assert.equal(firstNumber(read()), 'INC00000003', 'cache: the path set again reads its file');
    assert.equal(counts.reads, 6, 'cache: clearing the path cleared the cache');
  } else if (which === 'clears-cache') {
    // Through a symlink, so the target file keeps its exact identity while the path stops
    // naming it: only a cleared cache makes the next call read it again.
    const link = path.join(files, 'link.json');
    const pointAt = (target) => {
      fs.rmSync(link, { force: true });
      fs.symlinkSync(target, link);
    };
    pointAt(fileA);
    setPath(link);
    assert.equal(firstNumber(read()), 'INC00000001', 'clears-cache: read through the link');
    pointAt(path.join(files, 'none.json'));
    unavailable(read(), /does not exist/, 'clears-cache: a missing file');
    pointAt(fileA);
    firstNumber(read());
    assert.equal(counts.reads, 2, 'clears-cache: a missing file cleared the cache');
    pointAt(files);
    unavailable(read(), /not a regular file/, 'clears-cache: a directory');
    pointAt(fileA);
    firstNumber(read());
    assert.equal(counts.reads, 3, 'clears-cache: a directory cleared the cache');
  } else {
    throw new Error(`unknown child case ${which}`);
  }
}

function childCases() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-snapshot-'));
  try {
    const runCase = (name, setup) => {
      const dir = fs.mkdtempSync(path.join(scratch, `${name}-`));
      const xdg = path.join(dir, 'xdg');
      const work = path.join(dir, 'work');
      const files = path.join(dir, 'files');
      fs.mkdirSync(path.join(xdg, 'houston'), { recursive: true });
      fs.writeFileSync(path.join(xdg, 'houston', 'config.json'), JSON.stringify({ projects: [] }));
      fs.mkdirSync(work);
      fs.mkdirSync(files);
      setup?.(files);
      const env = {
        ...process.env,
        GIT_CONFIG_GLOBAL: path.join(dir, 'no-global'),
        GIT_CONFIG_NOSYSTEM: '1',
        XDG_CONFIG_HOME: xdg,
        SCOTTY_SNAPSHOT_CHILD: name,
        SCOTTY_SNAPSHOT_FILES: files,
      };
      delete env.BEADS_REPO;
      delete env.BEADS_ACTOR;
      delete env.SCOTTY_TEST_URL;
      // The timeout catches a named pipe that holds the open.
      const res = spawnSync(process.execPath, [process.argv[1]], { cwd: work, env, encoding: 'utf8', timeout: 20000 });
      assert.equal(res.error, undefined, `${name}: the child ran to its end: ${res.error}`);
      assert.equal(res.status, 0, `${name} exited ${res.status}: stdout=${res.stdout} stderr=${res.stderr}`);
    };
    const writeA = (files) => fs.writeFileSync(path.join(files, 'a.json'), fixtureText);
    runCase('unset');
    runCase('missing');
    runCase('directory');
    runCase('fifo', (files) => execFileSync('mkfifo', [path.join(files, 'pipe.json')]));
    runCase('invalid-json', (files) => fs.writeFileSync(path.join(files, 'a.json'), '{"schema_version": 1,'));
    runCase('cache', (files) => {
      writeA(files);
      fs.writeFileSync(path.join(files, 'c.json'), fixtureText.replaceAll('INC00000001', 'INC00000003'));
    });
    runCase('clears-cache', writeA);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
