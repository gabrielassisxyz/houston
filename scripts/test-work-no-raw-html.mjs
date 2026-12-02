// Pure check: no file of the work screens renders raw HTML. Every value that
// comes from the snapshot or the collector reaches the page as text, so no
// file under app/work/ or components/work/ may use dangerouslySetInnerHTML, nor
// write HTML through the DOM (innerHTML, outerHTML, insertAdjacentHTML). Other
// files are out of scope: components/icons.tsx uses dangerouslySetInnerHTML for
// its own static markup and is not a work screen.
// Run with: node scripts/test-work-no-raw-html.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORK_DIRS = ["app/work", "components/work"];
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const RAW_HTML = [
  { name: "dangerouslySetInnerHTML", pattern: /dangerouslySetInnerHTML/ },
  { name: "innerHTML", pattern: /\.innerHTML\b/ },
  { name: "outerHTML", pattern: /\.outerHTML\b/ },
  { name: "insertAdjacentHTML", pattern: /insertAdjacentHTML/ },
];

function listSources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSources(full));
    else if (SOURCE.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every use of raw HTML in a source text, as "line: name". */
export function rawHtmlUses(text) {
  const uses = [];
  text.split("\n").forEach((line, index) => {
    for (const { name, pattern } of RAW_HTML) {
      if (pattern.test(line)) uses.push(`${index + 1}: ${name}`);
    }
  });
  return uses;
}

// The check itself must see each form, or a clean result means nothing.
assert.deepEqual(rawHtmlUses('<div dangerouslySetInnerHTML={{ __html: x }} />'), ["1: dangerouslySetInnerHTML"]);
assert.deepEqual(rawHtmlUses("ok\nel.innerHTML = value;"), ["2: innerHTML"]);
assert.deepEqual(rawHtmlUses("el.outerHTML = value;"), ["1: outerHTML"]);
assert.deepEqual(rawHtmlUses('el.insertAdjacentHTML("beforeend", value);'), ["1: insertAdjacentHTML"]);
assert.deepEqual(rawHtmlUses("<span>{record.title}</span>"), []);

const files = WORK_DIRS.flatMap((dir) => listSources(path.join(ROOT, dir))).map((file) => path.relative(ROOT, file));
// A walk that found nothing would pass vacuously; the list screen and its page must be in it.
for (const expected of ["app/work/incidents/page.tsx", "app/work/page.tsx", "components/work/incidents-screen.tsx"]) {
  assert.ok(files.includes(expected), `the check covers ${expected}, saw ${JSON.stringify(files)}`);
}

const offenders = [];
for (const file of files) {
  for (const use of rawHtmlUses(fs.readFileSync(path.join(ROOT, file), "utf8"))) {
    offenders.push(`${file}:${use}`);
  }
}
assert.deepEqual(offenders, [], `work screens must render snapshot values as text, found raw HTML in ${offenders.join(", ")}`);

console.log(`PASS work-no-raw-html: ${files.length} files under ${WORK_DIRS.join(" and ")} render no raw HTML`);
