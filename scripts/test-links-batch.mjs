// The batch links route, GET /api/links?ids=, over real `br` trackers and a
// stub notes service: 1 to 50 identifiers as repeated `ids`, none and 51
// refused, a repeated identifier answered once, an identifier holding a
// comma, one failure among successes, the epic, bead and note counts, and
// ten identifiers costing one read of the projects and one notes call.
// Skipped when `br` is not installed. Beads are written with the `br` CLI in
// throwaway directories, never through the API, so this passes under both
// launch modes.
//
// SCOTTY_TEST_TMP=/tmp/sct-h scripts/with-server.sh 3235 node scripts/test-links-batch.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const base = process.env.SCOTTY_TEST_URL;
if (!base) {
  console.log('SKIP server half: SCOTTY_TEST_URL is not set');
  process.exit(0);
}
const BR = process.env.BR_BIN || 'br';
try { execFileSync(BR, ['--version'], { stdio: 'ignore' }); } catch {
  console.log('SKIP server half: br is not installed');
  process.exit(0);
}

const json = { 'Content-Type': 'application/json' };
const dirs = [];
const registered = [];
const tmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); dirs.push(d); return d; };
const brIn = (cwd, args) => execFileSync(BR, args, { cwd, encoding: 'utf8' });
const create = (cwd, title, { type = 'task', ref, parent } = {}) => {
  const args = ['--json', 'create', `--type=${type}`, '--priority=2'];
  if (ref) args.push(`--external-ref=${ref}`);
  if (parent) args.push(`--parent=${parent}`);
  args.push('--', title);
  return JSON.parse(brIn(cwd, args)).id;
};
const initTracker = (dir) => {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  brIn(dir, ['init', '--prefix', 'bd']);
};
const register = async (dir) => {
  const res = await fetch(`${base}/api/projects`, { method: 'POST', headers: json, body: JSON.stringify({ path: dir }) });
  assert.equal(res.status, 201, `register ${dir}: ${await res.clone().text()}`);
  const id = (await res.json()).id;
  registered.push(id);
  return id;
};
const putConfig = async (patch) => {
  const res = await fetch(`${base}/api/config`, { method: 'PUT', headers: json, body: JSON.stringify(patch) });
  assert.equal(res.status, 200, `config: ${await res.clone().text()}`);
};
const query = (ids) => {
  const params = new URLSearchParams();
  for (const id of ids) params.append('ids', id);
  return `/api/links?${params.toString()}`;
};
// Every answer, 400 included, carries no-store.
const get = async (p) => {
  const res = await fetch(`${base}${p}`);
  assert.equal(res.headers.get('cache-control'), 'no-store', `${p.slice(0, 80)}: cache-control`);
  return { status: res.status, body: await res.json() };
};
const until = async (check, label, timeout = 20_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out: ${label}`);
};

// A FIFO stands in for a tracker's issues.jsonl: each read of the projects
// opens it once, and the open is seen here. `feed` answers one waiting reader
// and says whether there was one.
const feed = (fifo, content) => {
  let fd;
  try {
    fd = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENXIO') return false;
    throw error;
  }
  try { fs.writeSync(fd, content); } finally { fs.closeSync(fd); }
  return true;
};

const S = (n) => `STRY00000${String(n).padStart(3, '0')}`;
let fifo = null;

const stubCalls = [];
const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const ids = (url.searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  stubCalls.push({ path: url.pathname, ids, hop: url.searchParams.get('hop') });
  if (url.pathname !== '/api/notes/refs') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'no fixture' }));
    return;
  }
  // S(901) is cited by two notes, one of them in another casing and one also
  // citing S(902); S(903) by one. Only notes matching an asked identifier
  // come back, as the service answers.
  const asked = new Set(ids.map((id) => id.toLowerCase()));
  const all = [
    { id: 'note-a', title: 'Note A', path: 'a.md', kind: 'plano', tags: [], matchedRefs: [S(901), S(902)] },
    { id: 'note-b', title: 'Note B', path: 'b.md', kind: 'nota', tags: [], matchedRefs: [S(901).toLowerCase()] },
    { id: 'note-c', title: 'Note C', path: 'c.md', kind: 'evidencia', tags: [], matchedRefs: [S(903)] },
  ];
  const notes = all
    .map((note) => ({ ...note, matchedRefs: note.matchedRefs.filter((ref) => asked.has(ref.toLowerCase())) }))
    .filter((note) => note.matchedRefs.length > 0);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ notes, linked: [], linkedOmitted: 0 }));
});

try {
  // A tracker holds each reference once, so a count above one spans two.
  // Tracker A: an epic carrying S(901) with a child carrying S(902); a loose
  // bead carrying S(903); a second epic with a grandchild carrying S(904).
  // Tracker B: an epic carrying S(904) and a loose bead carrying S(901).
  const a = tmp('scotty-links-a-');
  initTracker(a);
  const epicA = create(a, 'Synthetic epic A', { type: 'epic', ref: S(901) });
  const childA2 = create(a, 'Synthetic child', { parent: epicA, ref: S(902) });
  create(a, 'Synthetic loose bead', { ref: S(903) });
  const epicA2 = create(a, 'Synthetic epic A2', { type: 'epic' });
  const middle = create(a, 'Synthetic middle', { parent: epicA2 });
  create(a, 'Synthetic grandchild', { parent: middle, ref: S(904) });
  const b = tmp('scotty-links-b-');
  initTracker(b);
  create(b, 'Synthetic epic B', { type: 'epic', ref: S(904) });
  create(b, 'Synthetic loose bead of B', { ref: S(901) });
  const aId = await register(a);
  const bId = await register(b);
  const own = new Set([aId, bId]);
  const ownUnreadable = (body) => body.unreadable.filter((entry) => own.has(entry.id));

  // None is refused, however it is spelled; a bare path is the batch route.
  for (const p of ['/api/links', '/api/links?ids=', '/api/links?ids=%20&ids=', '/api/links?id=STRY00000901']) {
    const { status, body } = await get(p);
    assert.equal(status, 400, `${p}: none is refused`);
    assert.equal(body.code, 'invalid_input', `${p}: code`);
  }

  // Without a notes service every identifier answers, with notes null.
  {
    const { status, body } = await get(query([S(901), S(902), S(903), S(904), S(999), S(901).toLowerCase(), childA2]));
    assert.equal(status, 200);
    assert.deepEqual(ownUnreadable(body), []);
    assert.deepEqual(
      Object.keys(body.results),
      [S(901), S(902), S(903), S(904), S(999), S(901).toLowerCase(), childA2],
      'every identifier answered, in the order asked',
    );
    const r = body.results;
    assert.deepEqual(r[S(901)], { ok: true, epic: { id: epicA, title: 'Synthetic epic A' }, epics: 1, beads: 2, notes: null }, 'an epic and a loose bead in another tracker carry S(901)');
    assert.deepEqual(r[S(902)], { ok: true, epic: { id: epicA, title: 'Synthetic epic A' }, epics: 1, beads: 1, notes: null }, 'a child names its epic');
    assert.deepEqual(r[S(903)], { ok: true, epic: null, epics: 0, beads: 1, notes: null }, 'a loose bead has no epic');
    assert.deepEqual(r[S(904)], { ok: true, epic: { id: epicA2, title: 'Synthetic epic A2' }, epics: 2, beads: 2, notes: null }, 'two epics: the first in project order and the count');
    assert.deepEqual(r[S(999)], { ok: true, epic: null, epics: 0, beads: 0, notes: null }, 'nothing carries S(999)');
    assert.deepEqual(r[S(901).toLowerCase()], r[S(901)], 'beads match without regard to case');
    assert.equal(r[childA2].beads, 1, 'a bead id matches its bead');
    assert.equal(r[childA2].epic.id, epicA);
  }

  // A repeated identifier is answered once and counted once.
  {
    const { status, body } = await get(`${query([S(901), S(901)])}&ids=${encodeURIComponent(`  ${S(901)}  `)}`);
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body.results), [S(901)], 'a repeat answered once');
    assert.equal(body.results[S(901)].beads, 2, 'a repeat counted once');
  }

  // 50 accepted; 51 refused; 51 holding one repeat is 50 and accepted.
  {
    const fifty = Array.from({ length: 50 }, (_, i) => S(100 + i));
    const ok = await get(query(fifty));
    assert.equal(ok.status, 200, '50 identifiers are accepted');
    assert.deepEqual(Object.keys(ok.body.results), fifty, '50 answered');
    const refused = await get(query([...fifty, S(150)]));
    assert.equal(refused.status, 400, '51 identifiers are refused');
    assert.equal(refused.body.code, 'invalid_input');
    const repeated = await get(query([...fifty, S(100)]));
    assert.equal(repeated.status, 200, '51 with one repeat are 50 once repeats are removed');
  }

  // One failure among successes: the others are still answered.
  {
    const long = 'A'.repeat(129);
    const { status, body } = await get(query([S(901), long, `${S(902)}\u0001`, S(903)]));
    assert.equal(status, 200, 'a bad identifier does not fail the request');
    assert.equal(body.results[long].ok, false, 'a 129-character identifier fails');
    assert.ok(typeof body.results[long].reason === 'string' && body.results[long].reason.length > 0, 'its reason says why');
    assert.equal(body.results[`${S(902)}\u0001`].ok, false, 'an identifier holding a control character fails');
    assert.equal(body.results[S(901)].ok, true, 'the one before is answered');
    assert.equal(body.results[S(903)].beads, 1, 'the one after is answered');
  }

  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  await putConfig({ notesServiceUrl: `http://127.0.0.1:${stub.address().port}/` });

  // An identifier holding a comma: answered, left out of the notes call, its
  // notes null while the others' are counted.
  {
    const comma = `${S(901)},${S(903)}`;
    stubCalls.length = 0;
    const { status, body } = await get(query([comma, S(901)]));
    assert.equal(status, 200);
    assert.equal(body.results[comma].ok, true, 'an identifier with a comma is answered');
    assert.equal(body.results[comma].notes, null, 'its notes are null');
    assert.equal(body.results[S(901)].notes, 2, 'the other identifier still has its notes');
    assert.equal(stubCalls.length, 1);
    assert.deepEqual(stubCalls[0].ids, [S(901)], 'the identifier with a comma is not sent');
  }

  // Tracker C joins, and its issues.jsonl becomes a FIFO, so every read of
  // it is an open seen here.
  const c = tmp('scotty-links-c-');
  initTracker(c);
  const epicC = create(c, 'Synthetic epic C', { type: 'epic', ref: S(905) });
  create(c, 'Synthetic child of C', { parent: epicC, ref: S(906) });
  own.add(await register(c));
  // The first read creates the project's store, which probes `br` once.
  assert.equal((await get(query([S(905)]))).body.results[S(905)].beads, 1, 'tracker C reads before the swap');
  const jsonl = path.join(c, '.beads', 'issues.jsonl');
  const content = fs.readFileSync(jsonl, 'utf8');
  fs.rmSync(jsonl);
  execFileSync('mkfifo', [jsonl]);
  fifo = jsonl;

  // Ten identifiers: one read of the projects and one notes call, with hop=0.
  {
    const ten = [S(901), S(902), S(903), S(904), S(905), S(906), S(907), S(908), S(909), S(910)];
    stubCalls.length = 0;
    const pending = get(query(ten));
    await until(() => feed(fifo, content), 'the request reads tracker C');
    const { status, body } = await pending;
    assert.equal(status, 200);
    assert.deepEqual(ownUnreadable(body), [], `the projects were read more than once: ${JSON.stringify(ownUnreadable(body))}`);
    assert.equal(feed(fifo, content), false, 'no second read of the projects is waiting');
    assert.equal(body.results[S(905)].epic.id, epicC, 'tracker C was read from the one read');
    assert.equal(body.results[S(906)].beads, 1);
    assert.equal(stubCalls.length, 1, 'ten identifiers cost one notes call');
    assert.equal(stubCalls[0].path, '/api/notes/refs');
    assert.equal(stubCalls[0].hop, '0', 'direct references only');
    assert.deepEqual(stubCalls[0].ids, ten, 'the call asks for the union');
    const notes = Object.fromEntries(ten.map((id) => [id, body.results[id].notes]));
    assert.deepEqual(notes, { ...Object.fromEntries(ten.map((id) => [id, 0])), [S(901)]: 2, [S(902)]: 1, [S(903)]: 1 }, 'notes counted per identifier');
  }

  // With the service stopped every notes count is null and the rest unchanged.
  stub.closeAllConnections();
  await new Promise((resolve) => stub.close(resolve));
  {
    const pending = get(query([S(901), S(903)]));
    await until(() => feed(fifo, content), 'the request reads tracker C');
    const { status, body } = await pending;
    assert.equal(status, 200);
    assert.equal(body.results[S(901)].notes, null, 'notes null when the service did not answer');
    assert.equal(body.results[S(901)].beads, 2, 'beads unchanged');
    assert.equal(body.results[S(903)].notes, null);
  }

  // A tracker that cannot be read is named; the others are still answered.
  fs.rmSync(fifo);
  fifo = null;
  {
    const { status, body } = await get(query([S(901)]));
    assert.equal(status, 200);
    assert.equal(ownUnreadable(body).length, 1, 'tracker C is unreadable');
    assert.ok(ownUnreadable(body)[0].error.length > 0, 'the failure says why');
    assert.equal(body.results[S(901)].beads, 2, 'the others are still answered');
  }

  console.log('PASS (server): batch links: none and 51 refused, 50 accepted, a repeat once, a comma, one failure among successes, epic and counts, one read of the projects and one notes call for ten');
} finally {
  // A reader still blocked on the FIFO is let go before anything is removed.
  if (fifo !== null) while (feed(fifo, '')) { /* each open releases every waiting reader */ }
  if (stub.listening) {
    stub.closeAllConnections();
    await new Promise((resolve) => stub.close(resolve));
  }
  for (const id of registered) await fetch(`${base}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
  await putConfig({ notesServiceUrl: '' }).catch(() => {});
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
