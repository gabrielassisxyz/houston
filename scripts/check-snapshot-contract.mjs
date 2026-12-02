// Presence check for the snapshot format contract. Pure, no build, no server.
// Reads a file as raw JSON with a walk of its own and prints names and counts
// only, never a value, so its output can be pasted anywhere.
import fs from 'node:fs';

const KNOWN_STATUSES = new Set(['not_collected', 'ok', 'partial', 'error', 'auth_expired']);

// Record fields the contract names, per source. Envelope fields are reported
// separately. A null value is read as absent and is not counted as carried.
const CONTRACT_FIELDS = {
  incidents: ['key', 'number', 'title', 'state', 'link', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'detail'],
  changes: ['key', 'number', 'title', 'state', 'link', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'window_start', 'window_end'],
  work_tracker_stories: ['key', 'number', 'title', 'state', 'link', 'sprint', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'quality'],
  work_tracker_bugs: ['key', 'number', 'title', 'state', 'link', 'sprint', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'quality'],
  work_tracker_tasks: ['key', 'number', 'title', 'state', 'link', 'sprint', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'quality'],
  work_tracker_subtasks: ['key', 'number', 'title', 'state', 'link', 'sprint', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'quality'],
  ritms: ['key', 'number', 'title', 'state', 'link', 'type', 'service', 'priority', 'assignee', 'opened_at', 'updated_at', 'catalog_item'],
  approvals: ['key', 'number', 'title', 'state', 'link', 'record_type', 'reference', 'priority', 'assignee', 'opened_at', 'updated_at'],
  pipeline: ['kind', 'key', 'id', 'repo', 'created_at', 'status', 'conclusion', 'head', 'changes', 'existing_prs', 'number', 'base', 'anomalies', 'part', 'limit', 'used', 'error', 'run_id', 'annotations_complete', 'gates', 'scheduled_for', 'known_warning', 'author'],
  daily_load: [],
  observability_logs: ['service', 'errors_last_hour', 'errors_d1', 'errors_d7'],
  observability_apm: ['service', 'status', 'latency_p95_ms', 'error_rate'],
  observability_monitors: ['service', 'monitors'],
  series: ['service', 'metrics', 'log_errors', 'latency_p95_ms', 'requests', 'errors_5xx'],
};

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function carries(record, field, source) {
  if (!isPlainObject(record)) return false;
  if (source === 'series' && (field === 'log_errors' || field === 'latency_p95_ms' || field === 'requests' || field === 'errors_5xx')) {
    const metrics = record.metrics;
    if (!isPlainObject(metrics)) return false;
    return Object.hasOwn(metrics, field) && Array.isArray(metrics[field]);
  }
  return Object.hasOwn(record, field) && record[field] !== null && record[field] !== undefined;
}

function identityField(name) {
  if (name === 'daily_load') return null;
  if (name === 'series' || name.startsWith('observability_')) return 'service';
  return 'key';
}

function keyStats(records, field) {
  if (field === null) return { missing: 0, blank: 0, nonText: 0, repeated: 0 };
  let missing = 0;
  let blank = 0;
  let nonText = 0;
  const seen = new Map();
  for (const record of records) {
    if (!isPlainObject(record) || !Object.hasOwn(record, field)) {
      missing += 1;
      continue;
    }
    const key = record[field];
    if (typeof key !== 'string') {
      nonText += 1;
      continue;
    }
    if (key.trim() === '') {
      blank += 1;
      continue;
    }
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  let repeated = 0;
  for (const count of seen.values()) {
    if (count > 1) repeated += count - 1;
  }
  return { missing, blank, nonText, repeated };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/check-snapshot-contract.mjs <snapshot-file>');
    process.exit(2);
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    console.error('the file cannot be read');
    process.exit(1);
  }
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    console.error('the file is not valid JSON');
    process.exit(1);
  }
  const lines = [];
  const topKeys = isPlainObject(document) ? Object.keys(document).sort() : [];
  lines.push(`top-level keys: ${topKeys.join(', ')}`);

  const sources = isPlainObject(document) && isPlainObject(document.sources) ? document.sources : {};
  for (const name of Object.keys(sources).sort()) {
    const source = sources[name];
    const records = isPlainObject(source) && Array.isArray(source.records) ? source.records : [];
    let status = '(invalid)';
    if (isPlainObject(source) && typeof source.status === 'string' && KNOWN_STATUSES.has(source.status)) {
      status = source.status;
    } else if (isPlainObject(source) && !Object.hasOwn(source, 'status')) {
      status = '(missing)';
    }
    lines.push(`source ${name}: status=${status} records=${records.length}`);
    const fields = Object.hasOwn(CONTRACT_FIELDS, name) ? CONTRACT_FIELDS[name] : [];
    for (const field of fields) {
      let count = 0;
      for (const record of records) {
        if (carries(record, field, name)) count += 1;
      }
      lines.push(`source ${name} field ${field}: ${count}`);
    }
    const stats = keyStats(records, identityField(name));
    lines.push(`source ${name} keys: missing=${stats.missing} blank=${stats.blank} non-text=${stats.nonText} repeated=${stats.repeated}`);
  }

  if (isPlainObject(sources.daily_load)) {
    lines.push(`daily_load keys: ${Object.keys(sources.daily_load).sort().join(', ')}`);
  } else {
    lines.push('daily_load keys: (none)');
  }

  if (isPlainObject(sources.series)) {
    lines.push(`series keys: ${Object.keys(sources.series).sort().join(', ')}`);
  } else {
    lines.push('series keys: (none)');
  }

  const detailKeys = new Set();
  const incidents = isPlainObject(sources.incidents) && Array.isArray(sources.incidents.records) ? sources.incidents.records : [];
  for (const record of incidents) {
    if (isPlainObject(record) && isPlainObject(record.detail)) {
      for (const key of Object.keys(record.detail)) detailKeys.add(key);
    }
  }
  if (detailKeys.size > 0) {
    lines.push(`incident detail keys: ${[...detailKeys].sort().join(', ')}`);
  } else {
    lines.push('incident detail keys: (none)');
  }

  console.log(lines.join('\n'));
}

main();
