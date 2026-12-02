# Snapshot format v1

The work-data file a local collector writes on the work machine and Houston reads.
Houston owns this contract. The collector's exporter adapts to it. Version 1 grows
without breaking a file that exists today. This document states every source, block
and field field by field, with its kind and the screen that reads it. The presence
check `scripts/check-snapshot-contract.mjs` prints which of these a given file
carries, as names and counts only.

The reader today is
`lib/snapshot-format.ts`. It reads nine sources and ignores every other top-level
key. The chain of the bead drawer reads the same nine through `lib/chain.ts` and is
in use today, so a rule that drops records does not land before the real file is
known to pass it.

Fixtures are synthetic. Numbers look like `INC00000001`, `STRY00000001` and
`CHG00000001`. Repositories look like `org/repo-a`. Links use `example.com`.
Services look like `service-a`.

## Time kinds

Each time field has one of three kinds, stated field by field below.

- Instant: ISO 8601 with an offset, for example `2026-11-19T09:11:00-03:00`.
  Anything else makes the field absent. Envelope times `last_attempt_at` and
  `last_success_at` and top-level `generated_at` are instants. Compared as instants,
  not as text, so two offsets of one moment agree.
- Calendar date: `YYYY-MM-DD`, read in `America/Sao_Paulo`. Anything else makes
  the field absent or drops the record, as stated where it appears.
- Display text: shown as it comes, never parsed. Dates the collector already
  formats for display stay text. The hub never parses them for logic except where
  this document says it computes a duration from two instants.

## Nulls and wrong types

An optional field whose value is `null` is read as absent. The collector is Python
and writes `null` for a value it does not have. Without this rule each such record
would be dropped.

An optional field with a value of the wrong type, or outside its list of values, is
read as absent too, and the record is kept. Only a field today's reader already
requires can drop a record. Without this rule the first pull request whose author
is not one of the four values would be dropped, the pipeline source would turn
partial, and the bead drawer's chain, which reads those records today, would lose
them.

One level down the same holds: a malformed note, task, attachment or pair of an
incident's detail drops that entry and keeps the incident.

## Identity

This rule is for the nine sources the reader knows, whose records have a `key`.

- A record's `key` is required, non-blank and unique inside its source. Keys are
  opaque. The hub only ever puts them in a URL after `encodeURIComponent`.
- A blank or repeated key drops that record and makes the source incomplete, as
  any dropped record does today.
- The real file as read on 2026-12-01 has no missing, blank, not-text or repeated
  key in any of its thirteen sources, so the identity rule drops nothing from it.

An observability record is identified by its `service`, not by a `key`. A day of
the daily load is identified by its `date`. Their rules are with those sources.
A series keeps the first record of a repeated service and drops the rest, which
makes the source incomplete.

## Top level

Kinds: object for `sources` and `comparison`, instant for `generated_at`, integer for
`schema_version`. Every other top-level key is ignored by today's reader.

- `schema_version`: number, required, always `1`. Read by the snapshot summary and
  detail routes and by the snapshot hook. A file without it is unreadable.
- `generated_at`: instant, which today's reader ignores with every other top-level
  key, absent from the real file
  today. Written by the exporter as the instant the file was written. Read by the
  snapshot summary and detail routes and by the status and comparison modules.
  The comparison block's `snapshot_at` must be the same instant, compared as
  instants.
- `sources`: object, required. Its keys are source names. Unknown sources are
  ignored today. Read by every work screen through the snapshot hook.
- `comparison`: object, optional. Shape is under Comparison below. Read by the
  snapshot summary and detail routes and by the status and comparison modules.
  Missing or ignored when it disagrees with `generated_at`.
- Anything else, for example the prototype's morning summary, is ignored today
  and stays allowed.

The check prints the top-level keys it finds, sorted, so the work-side run sees
what W1 and W3 add without pasting a value.

## Source envelope

Every source is an envelope plus records. Kinds: `label` text, `provider` text or
null, `status` closed text, `complete` boolean, `last_attempt_at` instant or null,
`last_success_at` instant or null, `error` text or null, `records` list,
`source_url` text. The series adds `interval_minutes` and `end_at` below.

- `label`: text. The display name of the source. Read by the status line of each
  work screen and by the snapshot summary route.
- `provider`: text or null. Who collected it. Read by the snapshot summary route.
- `status`: one of `not_collected`, `ok`, `partial`, `error`, `auth_expired`.
  Read by every work screen's status line, by the snapshot hook states, and by the
  chain, which answers found, absent or unconfirmed from it.
- `complete`: boolean. False where the file says false or a record was dropped.
  Read with `status` by the same screens.
- `last_attempt_at`: instant or null. Read by the status line and by the snapshot
  detail route.
- `last_success_at`: instant or null. Read by the status line and by the freshness
  of the chain. A source that kept old records after a failure shows historical
  freshness only when every record it holds was read.
- `error`: text or null. Read by the status line and by the snapshot detail route.
- `records`: list. Each entry is validated on its own, so one bad record never
  fails the envelope. Read by the screen of its source below.
- `source_url`: text. The link of the status line, kept by the reader as the text
  it is. The reader is pure and has no settings. The route vets the link, with the
  builder that already vets a ticket link in `lib/outbound-links.ts`. Read by the
  status line of each work screen.

A file without a source gives not collected for that source. A malformed envelope
gives an error envelope with the reason invalid envelope. An `ok` source that is
not wholly read has the effective status partial.

## Ticket sources

Seven sources share the ticket shape, searched in this fixed order by the chain:
`incidents`, `changes`, `work_tracker_stories`, `work_tracker_bugs`,
`work_tracker_tasks`, `work_tracker_subtasks`, `ritms`. Kinds below are per
record. Today's reader requires `key`, `number`, `title`, `state` and `link`, all
text, and for tracker records an optional `sprint` text. Every other ticket field
is optional. A record without a required field is dropped. The chain compares
`number` as text, trimmed and without regard to case.

Common ticket fields, all display text unless said:

- `key`: text, required, non-blank, unique in its source. Read by the chain for
  identity, never displayed.
- `number`: text, required. Examples are `INC00000001` and `STRY00000001`. Read by
  the Incidentes list, by Aprovações and CHGs, by the Work tracker, and by the
  chain, which matches a bead's reference against it.
- `title`: text, required. Read by the same three lists and by the chain.
- `state`: text, required. Read by the same three lists and by the chain.
- `link`: text, required. Vetted as a ticket link. Read by the same three lists
  and by the chain.
- `type`: text, optional. The incident's type with the closed values of the
  contract. Read by the Incidentes list.
- `service`: text, optional. What the dashboard shows as the incident's service.
  Read by the Incidentes list and by incident detail.
- `priority`: text, optional. Read by the Incidentes list, by Aprovações and CHGs,
  and by the Work tracker.
- `assignee`: text, optional. Read by the same three lists.
- `opened_at`: display text, optional. Read by the same three lists.
- `updated_at`: display text, optional. Read by the same three lists and by
  incident detail.
- `record_type`: text, on approvals only, required today. Names the ticket class,
  for example a change request. Read by Aprovações and by the chain.

Per family:

- `incidents`: the common fields plus `type`, `service`, `priority`, `assignee`,
  `opened_at`, `updated_at`, and `detail` below. Read by the Incidentes list, by
  incident detail, and by the chain.
- `changes`: the common fields plus `type`, `service`, `priority`, `assignee`,
  `opened_at`, `updated_at`, and `window_start` and `window_end`, both display
  text for the change window. Read by Aprovações and CHGs and by the chain.
- `work_tracker_stories`, `work_tracker_bugs`, `work_tracker_tasks`,
  `work_tracker_subtasks`: the common fields plus `sprint` text optional, plus
  `priority` text, plus `quality` text shown as the string it is. Read by the Work
  tracker and by the chain. A story keeps its `sprint`, for example `sprint-a`.
- `ritms`: the common fields plus `catalog_item` text, the item's display name,
  not its id. Read by the Work tracker and by the chain.

A run's `created_at` stays the required text it is today. The chain compares it as
text. The pipeline logic parses it for ages and windows, and does the same with a
pull request's `created_at`, which is optional.

## Approvals

`approvals` records are not ticket records in the reader. Today's required fields
are `key`, `number`, `title`, `state`, `link` and `record_type`, all text. The
contract adds `reference`, `priority`, `assignee`, `opened_at` and `updated_at`,
all display text, the columns of the approvals table. Read by Aprovações and by
the chain, which returns them with every answer and never makes one the primary
record of the ticket it refers to.

## Pipeline

`pipeline` records are heterogeneous. Each has `kind` text and `key` text. Kinds
are `run`, `pr` and `issue`. Read by Esteira and by the chain's pipeline part.

- Run, kind `run`: `id` positive integer, `repo` text for example `org/repo-a`,
  `created_at` required text, `status` text, `conclusion` text or null, `head`
  text or null, `changes` optional list of display strings, `existing_prs`
  optional list of positive integers. The contract adds `annotations_complete`
  boolean, `gates` and `scheduled_for` each a list of display strings, and
  `known_warning` boolean. The known-warning flag's field name is omitted here
  because it carries an internal name. Read by Esteira. `changes` names change
  numbers, `existing_prs` names pull request numbers.
- Pull request, kind `pr`: `number` positive integer, `repo` text, `base` text,
  `head` text, `anomalies` list of text. The contract adds `author` text, one of
  `human`, `bot`, `dependabot` or `unknown`, a classification and never a login,
  and `created_at` instant. Read by Esteira.
- Budget issue, kind `issue` with `part` `budget`: `limit` positive integer. The
  contract adds `used` non-negative integer beside it, when the collector knows
  it. It has no repository and no run id. Read by Esteira.
- Repository issue, any other `part`: `repo` text, `error` text, `run_id` positive
  integer or null optional. Read by Esteira as the error of that part. A
  repository issue that lost its repository is refused rather than read as the
  budget issue.

## Incident detail

`detail` under an incident, every field optional. Read by incident detail. Kinds:
`description` text, pair lists list, `notes` list, `tasks` list, `attachments`
list, `transcript` text.

- `description`: text. Read by incident detail.
- `attributes`, `classification` and `opening`: each an ordered list of
  `{label: text, value: text, sub: text optional}`. Ready to display as ordered
  label and value pairs. Read by incident detail.
- `notes`: list of `{author: text, kind: text, hidden: boolean, at: instant,
  body: text}` with `kind` one of `work`, `system` or `opening`. `hidden` is the
  exporter saying which notes the prototype hides, the system and opening notes.
  Read by incident detail.
- `tasks`: list of `{key: text, number: text, title: text, state: text,
  group: text optional, assignee: text optional, updated_at: display text
  optional, link: text optional}`, the columns the detail draws. Read by incident
  detail.
- `attachments`: list of `{name: text, meta: text, link: text optional}`. `meta`
  is display text the exporter composes with size, type, who sent it and when.
  Read by incident detail.
- `transcript`: optional text, not an object. What the exporter chose to publish,
  already serialised. The reader keeps at most 65536 UTF-8 bytes of it, the suffix
  included, cuts on a code-point boundary, appends the suffix marker and sets
  `transcriptTruncated` when it cuts. Read by incident detail.

Bounds, enforced by the reader. A text field of the detail keeps at most 16384
UTF-8 bytes, cut as the transcript is. A pair list keeps 100 entries, `notes`
500, `tasks` and `attachments` 200 each. A list over its bound is cut, and the
detail carries `truncated`, the names of the lists that were cut. The detail
screen says Lista truncada under each. Kinds: bounds are numbers, `truncated` a
list of text, `transcriptTruncated` a boolean.

The check prints the names found one level inside one incident's `detail`, so the
work-side run sees what the exporter adds there.

## Daily load

`daily_load` is a source envelope like every other, so the status rules apply,
beside the envelope fields it carries five keys below, and its `records` is not
used. Read by Carga diária. Kinds: `summary` object, `days` list of objects,
`dispatch` and `alarms` lists of pairs, `dispatch_expected` boolean.

- `summary`: object with `date` calendar date, `day_status` closed text with the
  five values of the daily table (`ok`, `late`, `not_run`, `failed`,
  `not_expected`), computed by the collector and never recomputed by the hub,
  `started_at` instant optional, `finished_at`
  instant optional, `state` display text optional for the job's own state,
  `failures` non-negative integer optional, `failures_since` calendar date
  optional. Read by Carga diária as the headline and the verdict. A summary with
  an unknown `day_status` or an unreadable `date` makes the source incomplete and
  the verdict a dash.
- `days`: up to five objects, each with `date` calendar date, `started_at`
  instant optional, `finished_at` instant optional, `state` display text optional
  as a column of the loads table. Read by Carga diária. A day whose `date` is
  unreadable or repeated is dropped and makes the source incomplete.
- `dispatch` and `alarms`: ordered `{label: text, value: text}` pair lists ready
  to display. Read by Carga diária.
- `dispatch_expected`: boolean. Read by Carga diária.

A duration is computed by the hub, and only from two valid instants whose end is
not before its start. The check prints the names found one level inside
`daily_load`.

## Observability

Three sources, each a list with one record per `service` text. Read by
Observabilidade. A record with no `service`, or with a field of the wrong type,
is dropped and makes its source incomplete. A number that is absent shows a dash.

- `observability_logs`: `{service: text, errors_last_hour: non-negative integer,
  errors_d1: non-negative integer, errors_d7: non-negative integer}`.
- `observability_apm`: `{service: text, status: one of ok and no_data,
  latency_p95_ms: non-negative number optional, error_rate: fraction from 0 to 1
  optional}`.
- `observability_monitors`: `{service: text, monitors: list of {id: positive
  integer, state: text}}`. The three named states get their treatments and any
  other state is shown as it comes, in regular weight. It is not a closed list
  because the hub has not seen the real values.

## Series

The optional `series` source. A source envelope like every other, plus
`interval_minutes` positive integer and `end_at` instant. One record per service.
Read by Observabilidade as 24-hour lines.

Each record is `{service: text, metrics: object}` with up to four metrics:

- `log_errors`, `requests` and `errors_5xx`: rates per hour over their bucket.
  Ten errors in a half-hour bucket are written as 20.
- `latency_p95_ms`: milliseconds.

A negative value drops its metric; an `end_at` that is not an instant drops the series.

Each metric is a list of at most 48 numbers or nulls, oldest first, the last one
ending at `end_at`. A null is a bucket with no reading. A metric that is absent
is not collected. The current value is the last non-null. The peak is the
largest. The night band is 00:00 to 06:00 in `America/Sao_Paulo`. The hour marks
under a line come from `end_at`.

A source that is absent is not collected. A complete one with no record is a
confirmed empty series. A service repeated keeps its first record, and a metric
that is not such a list is dropped. Either makes the source incomplete. A partial
series still draws the services it has. `interval_minutes` times the longest list
is at most 1440, one day. A series that breaks this is dropped whole. A window
that ends inside the night band holds two stretches of it, the end of last night
and the start of this one, and both are shaded.

The check prints the names found one level inside `series`.

## Comparison

The optional `comparison` block. Kinds: `snapshot_at` instant, `reference` closed
text or null, `reference_at` instant, `sources` object. Read by the snapshot
summary and detail routes and by the status and comparison modules.

```json
{
  "snapshot_at": "2026-11-19T09:11:00-03:00",
  "reference": "yesterday",
  "reference_at": "2026-11-18T09:10:00-03:00",
  "sources": {
    "incidents": {
      "available": true,
      "records": {
        "00000000000000000000000000000001": { "kind": "new", "changed": [], "chronic": false }
      },
      "left": [ { "key": "00000000000000000000000000000010", "label": "INC00000010" } ]
    }
  }
}
```

- `reference`: closed text or null, one of `yesterday`, `previous` or `null`.
- `available`: boolean. A source missing from `sources`, or with `available`
  false, has no comparison.
- `records`: object mapping each record key to its comparison entry. An entry
  whose key is not in the source's records is ignored.
- `left`: list of `{key: text, label: text}`.
- `kind`: closed text, one of `new`, `changed` or `same`.
- `changed`: list of closed text, in order, any of `state`, `priority`, `group`
  or `assignee`.
- `chronic`: boolean.
- The block's `snapshot_at` must be the same instant as the file's
  `generated_at`, compared as instants and not as text, so two offsets of one
  moment agree. If it is not, the whole block is ignored.

## Rendering

Every value that comes from the file is rendered as text. No work screen uses
embedded HTML, and every link out goes through `lib/outbound-links.ts`. The check
for it covers the work screens' files only.

## From today's file to the contract

The contract keeps its names and the exporter adapts. The real file as read on
2026-12-01 names several things otherwise. This table lists every difference that
reading found. The names on the left are the real file's.

| Today's file | The contract |
| --- | --- |
| top-level `diff` | `comparison`, in the shape above |
| no `generated_at` | `generated_at`, the instant the file was written |
| the sources `monitoring_logs`, `monitoring_apm`, `monitoring_monitors` | `observability_logs`, `observability_apm`, `observability_monitors` |
| in those three, the service is the record's `key` | `service`; the `key` may stay |
| `errors_per_hour` | `errors_last_hour` |
| incidents and approvals: `assigned_to` | `assignee` |
| incidents: `incident_type` | `type` |
| incidents: `details` | `detail`, in the shape above |
| incidents: no `service` | `service`; today's category if that is it |
| changes: `scheduled_start`, `scheduled_end` | `window_start`, `window_end` |
| stories: `story_quality` | `quality` |
| request items: `catalog_item_id` | `catalog_item`, the item's display name, not its id |
| pipeline runs: the known-warning flag, whose field name is omitted here | `known_warning` |
| pipeline: the budget issue has `limit` only | `used` beside it, when the collector knows it |
| `daily_load`: a list of one summary record and five day records | the object above: `summary`, `days`, `dispatch`, `alarms`, `dispatch_expected` |
| the summary's `sfn_failures` and `sfn_window_start` | `failures`, their count, and `failures_since` |
| the summary's `rules` and `alarms` | `dispatch` and `alarms`, ordered `{label, value}` pairs ready to display |
| the summary's `glue_trigger_count` and `scheduler_schedule_count` | two more pairs of `dispatch` |
| the summary's `load_expected` | not in the contract: `day_status` already says `not_expected` |
| a day's `duration_seconds` | not in the contract: the hub computes it from the two instants |
| a day's `state` | the day's `state`, unchanged |

Unchanged: `key`, `number`, `title`, `state`, `link`, `sprint`, `record_type`,
`reference`, `priority`, `opened_at`, `updated_at`, `status`, `latency_p95_ms`,
`error_rate`, `errors_d1`, `errors_d7`, `monitors`, the nine source names the
reader knows, `daily_load`, and the pipeline fields the contract already names. A
field the contract does not name may stay; the reader ignores it.

Not seen in that reading, because no record had them or the queries do not look
inside: the fields of changes and of subtasks; `gates` and `scheduled_for` on a
run; what is inside the old diff, details, rules, alarms and monitors. The agent
on the work machine reads the collector's code for those.

A `null` in an optional field is fine: the reader takes it as absent.
