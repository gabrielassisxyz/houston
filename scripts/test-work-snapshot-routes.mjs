// Server-backed script for the snapshot summary and incident detail routes:
// both routes over each fixture, the 304, the size cap, a missing key, each
// failure reason with its pathId, and a key with reserved characters. Run
// through the wrapper, which starts an isolated server from the current
// build: SCOTTY_TEST_TMP=/tmp/sct-a scripts/with-server.sh 3211 node
// scripts/test-work-snapshot-routes.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, 'Set SCOTTY_TEST_URL to an isolated server started from the current build');

const json = { 'Content-Type': 'application/json' };
const dirs = [];
const tmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

const fixtureDir = new URL('./fixtures/', import.meta.url);
const readFixture = (name) => fs.readFileSync(new URL(name, fixtureDir), 'utf8');

async function putConfig(patch) {
  const res = await fetch(`${base}/api/config`, { method: 'PUT', headers: json, body: JSON.stringify(patch) });
  assert.equal(res.status, 200, `PUT /api/config ${JSON.stringify(patch)}: ${await res.clone().text()}`);
  return res.json();
}

// Every answer of both routes, 304 and 404 included, carries no-store.
async function getSnapshot(extraHeaders = {}) {
  const res = await fetch(`${base}/api/work/snapshot`, { headers: extraHeaders });
  assert.equal(res.headers.get('cache-control'), 'no-store', 'GET /api/work/snapshot: cache-control is no-store');
  const etag = res.headers.get('etag');
  if (res.status === 304) {
    await res.arrayBuffer().catch(() => {});
    return { status: 304, etag, body: null };
  }
  return { status: res.status, etag, body: await res.json() };
}

async function getDetail(keyOrPath, extraHeaders = {}) {
  const res = await fetch(`${base}${keyOrPath}`, { headers: extraHeaders });
  assert.equal(res.headers.get('cache-control'), 'no-store', `${keyOrPath}: cache-control is no-store`);
  const etag = res.headers.get('etag');
  if (res.status === 304) {
    await res.arrayBuffer().catch(() => {});
    return { status: 304, etag, body: null };
  }
  return { status: res.status, etag, body: await res.json() };
}

function assertQuotedStrongEtag(etag, label) {
  assert.ok(typeof etag === 'string' && etag.length > 2, `${label}: ETag is present`);
  assert.ok(etag.startsWith('"') && etag.endsWith('"'), `${label}: ETag is a quoted strong tag, got ${etag}`);
  assert.ok(!etag.startsWith('W/'), `${label}: ETag is not weak`);
}

try {
  const work = tmp('scotty-work-snap-');
  const copyV1 = path.join(work, 'snapshot-v1.json');
  const copyFull = path.join(work, 'snapshot-full.json');
  const copyKeys = path.join(work, 'snapshot-keys.json');
  fs.writeFileSync(copyV1, readFixture('snapshot-v1.json'));
  fs.writeFileSync(copyFull, readFixture('snapshot-full.json'));
  fs.writeFileSync(copyKeys, readFixture('snapshot-keys.json'));

  // Unconfigured answers exactly what the browser harness fixtures.
  await putConfig({ snapshotPath: null, serviceNowHost: null, githubOrgs: null });
  {
    const { status, body } = await getSnapshot();
    assert.equal(status, 200, 'unconfigured: status is 200');
    assert.deepEqual(body, { available: false, pathId: null, reason: 'unconfigured' }, 'unconfigured: exact shape');
    const detail = await getDetail('/api/work/incidents/whatever');
    assert.equal(detail.status, 200, 'unconfigured detail: status is 200');
    assert.deepEqual(detail.body, { available: false, pathId: null, reason: 'unconfigured' }, 'unconfigured detail: exact shape');
  }

  // Over each fixture, with the example settings.
  await putConfig({ snapshotPath: copyFull, serviceNowHost: 'example.com', githubOrgs: ['org'] });
  let fullRevision = '';
  let fullPathId = '';
  {
    const { status, body, etag } = await getSnapshot();
    assert.equal(status, 200, 'full: status is 200');
    assert.equal(body.available, true, 'full: available');
    assert.ok(typeof body.pathId === 'string' && body.pathId.length === 16, 'full: pathId is 16 hex chars');
    assert.ok(!body.pathId.includes('/') && !body.pathId.includes(copyFull), 'full: pathId never holds the path');
    assert.ok(typeof body.revision === 'string' && body.revision.length >= 16, 'full: revision is present');
    assertQuotedStrongEtag(etag, 'full');
    assert.equal(etag, `"${body.revision}"`, 'full: ETag is the quoted revision');
    assert.ok(typeof body.generatedAt === 'string', 'full: generatedAt is present');
    fullRevision = body.revision;
    fullPathId = body.pathId;
    for (const name of [
      'incidents',
      'changes',
      'work_tracker_stories',
      'work_tracker_bugs',
      'work_tracker_tasks',
      'work_tracker_subtasks',
      'ritms',
      'approvals',
      'pipeline',
      'daily_load',
      'observability_logs',
      'observability_apm',
      'observability_monitors',
      'series',
    ]) {
      assert.ok(body.sources[name], `full: source ${name} is present`);
      assert.ok(typeof body.sources[name].status === 'string', `full: ${name} has a status`);
      assert.equal(typeof body.sources[name].complete, 'boolean', `full: ${name} has completeness`);
      assert.ok('source_url' in body.sources[name], `full: ${name} has a link`);
    }
    assert.ok(body.comparison, 'full: comparison is present');
    assert.equal(body.sources.daily_load.summary.day_status, 'ok', 'full: daily load summary is kept');
    assert.equal(body.sources.daily_load.days.length, 2, 'full: daily load days are kept');
    assert.equal(body.sources.observability_logs.records[0].errors_last_hour, 12, 'full: logs record is kept');
    assert.equal(body.sources.series.records[0].service, 'service-a', 'full: series service is kept');

    // An incident is found by a word that is only in its description.
    const incident = body.sources.incidents.records.find((r) => r.number === 'INC00000001');
    assert.ok(incident, 'full: INC00000001 is in the summary');
    const listText = [incident.number, incident.title, incident.type, incident.service, incident.state, incident.priority, incident.assignee]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    assert.ok(!listText.includes('description'), 'full: the word "description" is in no list field');
    assert.ok(incident.searchText.includes('description'), 'full: searchText holds the description word');
    assert.ok(new TextEncoder().encode(incident.searchText).length <= 4096, 'full: searchText fits 4,096 bytes');
    assert.equal(incident.searchText, incident.searchText.trim().toLowerCase(), 'full: searchText is normalised');
    assert.ok(!incident.searchText.includes('synthetic transcript text'), 'full: the transcript is never searched');
    assert.ok(!('detail' in incident), 'full: the summary carries no detail');
    assert.ok(incident.link !== null && incident.link.startsWith('https://example.com/'), 'full: a passing link reaches the browser');

    // A matching If-None-Match answers 304.
    const again = await getSnapshot({ 'If-None-Match': etag });
    assert.equal(again.status, 304, 'full: matching ETag answers 304');
    assert.equal(again.etag, etag, 'full: the 304 keeps the ETag');
  }

  // The detail of one incident, with the pathId and revision it was read from.
  {
    const key = '00000000000000000000000000000101';
    const { status, body, etag } = await getDetail(`/api/work/incidents/${key}`);
    assert.equal(status, 200, 'detail: status is 200');
    assert.equal(body.available, true, 'detail: available');
    assert.equal(body.pathId, fullPathId, 'detail: pathId matches the summary');
    assert.equal(body.revision, fullRevision, 'detail: revision matches the summary');
    assertQuotedStrongEtag(etag, 'detail');
    assert.equal(body.incident.key, key, 'detail: the record');
    assert.equal(body.incident.number, 'INC00000001', 'detail: the number');
    assert.ok(body.incident.link.startsWith('https://example.com/'), 'detail: vetted incident link');
    assert.equal(body.incident.detail.description, 'Synthetic incident description.', 'detail: description');
    assert.equal(body.incident.detail.tasks[0].link, 'https://example.com/incident_task.do?sys_id=00000000000000000000000000000111', 'detail: vetted task link');
    assert.equal(
      body.incident.detail.attachments[0].link,
      'https://example.com/sys_attachment.do?sys_id=00000000000000000000000000000112',
      'detail: vetted attachment link',
    );
    const missing = await getDetail('/api/work/incidents/00000000000000000000000000000999');
    assert.equal(missing.status, 404, 'missing key: status is 404');
    assert.deepEqual(missing.body, { missing: true }, 'missing key: exact shape');
  }

  // The v1 and keys fixtures answer too.
  for (const [copy, label] of [[copyV1, 'v1'], [copyKeys, 'keys']]) {
    await putConfig({ snapshotPath: copy });
    const { status, body } = await getSnapshot();
    assert.equal(status, 200, `${label}: status is 200`);
    assert.equal(body.available, true, `${label}: available`);
    assert.ok(body.sources.incidents.records.length >= 1, `${label}: incidents read`);
  }
  // The keys fixture dropped a blank and a repeated key.
  await putConfig({ snapshotPath: copyKeys });
  {
    const { body } = await getSnapshot();
    assert.equal(body.sources.incidents.dropped, 2, 'keys: blank and repeated keys are both dropped');
    assert.equal(body.sources.incidents.status, 'partial', 'keys: incidents becomes partial');
    assert.equal(body.sources.incidents.complete, false, 'keys: incidents is incomplete');
  }

  // A link that fails the builders reaches the browser as null.
  await putConfig({ snapshotPath: copyFull, serviceNowHost: 'example.com', githubOrgs: ['org'] });
  {
    const { body } = await getSnapshot();
    const run = body.sources.pipeline.records.find((r) => r.key === 'run:org/repo-b:102');
    assert.ok(run, 'links: the second repo run is in the summary');
    assert.ok(run.link.includes('github.com/org/repo-b/actions/runs/102'), 'links: a run under an allowed owner has a link');
    const pr = body.sources.pipeline.records.find((r) => r.key === 'pr:org/repo-a:201');
    assert.ok(pr.link.includes('github.com/org/repo-a/pull/201'), 'links: an allowed pull request has a link');
    const existing = run.link !== null;
    assert.ok(existing, 'links: run links are built as the chain does');
  }
  await putConfig({ githubOrgs: ['other-owner'] });
  {
    const { body } = await getSnapshot();
    const run = body.sources.pipeline.records.find((r) => r.key === 'run:org/repo-b:102');
    assert.equal(run.link, null, 'links: a run outside the allowed owners has no link');
    const pr = body.sources.pipeline.records.find((r) => r.key === 'pr:org/repo-a:201');
    assert.equal(pr.link, null, 'links: a pull request outside the allowed owners has no link');
  }
  await putConfig({ githubOrgs: ['org'] });
  await putConfig({ serviceNowHost: 'other.example.org' });
  {
    const { body } = await getSnapshot();
    const incident = body.sources.incidents.records.find((r) => r.number === 'INC00000001');
    assert.equal(incident.link, null, 'links: a ticket link on another host is null');
    assert.equal(body.sources.incidents.source_url, null, 'links: a source_url on another host is null');
  }
  // A change of serviceNowHost or githubOrgs changes the revision.
  await putConfig({ snapshotPath: copyFull, serviceNowHost: 'example.com', githubOrgs: ['org'] });
  const before = (await getSnapshot()).body.revision;
  await putConfig({ serviceNowHost: 'other.example.org' });
  const afterHost = (await getSnapshot()).body.revision;
  assert.notEqual(afterHost, before, 'revision: a host change changes the revision');
  const stale = await getSnapshot({ 'If-None-Match': `"${before}"` });
  assert.equal(stale.status, 200, 'revision: a config edit is never answered by a stale 304');
  await putConfig({ serviceNowHost: 'example.com', githubOrgs: ['org-a'] });
  const afterOrgs = (await getSnapshot()).body.revision;
  assert.notEqual(afterOrgs, before, 'revision: an owners change changes the revision');
  await putConfig({ serviceNowHost: 'example.com', githubOrgs: ['org'] });

  // pathId is the same for one path, different for another, and null with no path.
  await putConfig({ snapshotPath: copyFull });
  const idFull = (await getSnapshot()).body.pathId;
  await putConfig({ snapshotPath: copyV1 });
  const idV1 = (await getSnapshot()).body.pathId;
  assert.notEqual(idV1, idFull, 'pathId: another path has another id');
  await putConfig({ snapshotPath: copyFull });
  assert.equal((await getSnapshot()).body.pathId, idFull, 'pathId: the same path has the same id');
  assert.ok(!idFull.includes(copyFull) && !idFull.includes('/'), 'pathId: never holds the path');

  // Each failure reason with its pathId.
  await putConfig({ snapshotPath: copyFull });
  const goodId = (await getSnapshot()).body.pathId;
  const missingPath = path.join(work, 'no-such-file.json');
  await putConfig({ snapshotPath: missingPath });
  {
    const { status, body } = await getSnapshot();
    assert.equal(status, 200, 'missing: status is 200');
    assert.deepEqual(body, { available: false, pathId: body.pathId, reason: 'missing' }, 'missing: shape carries available, pathId and reason');
    assert.ok(typeof body.pathId === 'string' && body.pathId.length === 16, 'missing: pathId is set');
    assert.notEqual(body.pathId, goodId, 'missing: another path has another pathId');
  }
  await putConfig({ snapshotPath: work });
  {
    const { body } = await getSnapshot();
    assert.deepEqual(body, { available: false, pathId: body.pathId, reason: 'not_a_file' }, 'not_a_file: exact reason');
  }
  const unreadable = path.join(work, 'unreadable.json');
  fs.writeFileSync(unreadable, readFixture('snapshot-v1.json'));
  fs.chmodSync(unreadable, 0o000);
  try {
    await putConfig({ snapshotPath: unreadable });
    const { body } = await getSnapshot();
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      assert.equal(body.available, true, 'unreadable: root still reads, noted and kept available');
    } else {
      assert.deepEqual(body, { available: false, pathId: body.pathId, reason: 'unreadable' }, 'unreadable: exact reason');
    }
  } finally {
    fs.chmodSync(unreadable, 0o644);
  }
  const malformed = path.join(work, 'malformed.json');
  fs.writeFileSync(malformed, '{"schema_version": 1,');
  await putConfig({ snapshotPath: malformed });
  {
    const { body } = await getSnapshot();
    assert.deepEqual(body, { available: false, pathId: body.pathId, reason: 'malformed' }, 'malformed: exact reason');
  }
  const big = path.join(work, 'big.json');
  fs.writeFileSync(big, `{"schema_version": 1, "sources": {}, "pad": "${'a'.repeat(20 * 1024 * 1024)}"}`);
  const bigBytes = fs.statSync(big).size;
  assert.ok(bigBytes > 20 * 1024 * 1024, 'precondition: the big file exceeds 20 MB');
  await putConfig({ snapshotPath: big });
  {
    const { body } = await getSnapshot();
    assert.deepEqual(body, { available: false, pathId: body.pathId, reason: 'too_large' }, 'too_large: exact reason, without being parsed');
  }

  // A key holding /, %, ?, # and a space stays in the path.
  const reservedKey = 'a/b%c?d#e f';
  const reservedDoc = JSON.parse(readFixture('snapshot-full.json'));
  reservedDoc.sources.incidents.records.push({
    key: reservedKey,
    number: 'INC00000009',
    title: 'Synthetic reserved-key incident',
    state: 'New',
    link: 'https://example.com/incident.do?sys_id=reserved',
  });
  const reservedCopy = path.join(work, 'snapshot-reserved.json');
  fs.writeFileSync(reservedCopy, JSON.stringify(reservedDoc));
  await putConfig({ snapshotPath: reservedCopy, serviceNowHost: 'example.com', githubOrgs: ['org'] });
  {
    const encoded = encodeURIComponent(reservedKey);
    assert.ok(encoded.includes('%2F') && encoded.includes('%25') && encoded.includes('%3F') && encoded.includes('%23') && encoded.includes('%20'), 'precondition: the key encodes every reserved character');
    const { status, body } = await getDetail(`/api/work/incidents/${encoded}`);
    assert.equal(status, 200, 'reserved key in the path: status is 200');
    assert.equal(body.incident.key, reservedKey, 'reserved key in the path: the key travels verbatim');
    const viaQuery = await getDetail(`/api/work/incidents/ignored?key=${encoded}`);
    assert.equal(viaQuery.status, 200, 'reserved key as ?key=: status is 200');
    assert.equal(viaQuery.body.incident.key, reservedKey, 'reserved key as ?key=: the key travels verbatim');
  }

  // searchText stops at 4,096 UTF-8 bytes on a code-point boundary, however long the
  // description: a character of three bytes that normalisation leaves alone, 6,000 bytes of it.
  const longDoc = JSON.parse(readFixture('snapshot-full.json'));
  longDoc.sources.incidents.records.find((r) => r.number === 'INC00000001').detail.description = '\u6f22'.repeat(2000);
  const longCopy = path.join(work, 'snapshot-long-description.json');
  fs.writeFileSync(longCopy, JSON.stringify(longDoc));
  await putConfig({ snapshotPath: longCopy, serviceNowHost: 'example.com', githubOrgs: ['org'] });
  {
    const { body } = await getSnapshot();
    const cut = body.sources.incidents.records.find((r) => r.number === 'INC00000001').searchText;
    const bytes = new TextEncoder().encode(cut).length;
    assert.ok(bytes <= 4096, `long description: searchText fits 4,096 bytes, got ${bytes}`);
    assert.ok(bytes > 4090, `long description: searchText is cut at the bound, not dropped, got ${bytes}`);
    assert.ok(!cut.includes('\ufffd'), 'long description: the cut falls on a code-point boundary');
  }

  console.log('PASS (server): work snapshot summary and incident detail routes');
} finally {
  await putConfig({ snapshotPath: null, serviceNowHost: null, githubOrgs: null }).catch(() => {});
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
