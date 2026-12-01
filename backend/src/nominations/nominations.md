# nominations

Nomination lifecycle with SN/OT correlative numbering, email compose/dispatch, and nomination-scoped sub-resources. Status is **derived** (see `packages/schemas` `deriveNominationStatus`), not a manual state machine:

- `NOMINATED` — the default, on create
- `IN_PORT` — the prearrival message was sent **and** now is past `layDaysFirst`
- `FULL_AWAY` — the final SOF was sent **and** now is past `layDaysLast`
- `CANCELLED` — a persisted manual override (requires a reason) that wins over the above

Only `NOMINATED`/`CANCELLED` are ever stored in the `status` column; `IN_PORT`/`FULL_AWAY` are computed at read time from the sent PREARRIVAL/SOF dispatches + laydays. Live-system trial messages whose subject begins with `***PRUEBA***` stay in dispatch history but do not count as lifecycle facts. The only manual `/transition` is to `CANCELLED`.

## Scope

- **Roles:** OPS, ADM, FLT (no hard delete — cancel via transition)
- **Key entities:** `nominations`, `nomination_status_history` (append-only), `nomination_clients` (free-text client roster), `sales` (FKs to master-data `clients`/`services`), `sof_timesheets`/`sof_entries`
- **External deps:** EmailService (SMTP), PEDR module (auto-created when the nomination is created), master-data (ports, branches, ship-particulars, clients, services)
- **Spec:** [docs/SCOPE.md#03-nominations](../../../docs/SCOPE.md)

## Sub-resources (`/nominations/:id/...`)

| Path                                                                          | Verbs                 | Notes                                                                                                                                               |
| ----------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/clients`                                                                    | GET/POST/PATCH/DELETE | free-text roster rows (Type/Name/Voy/Ref/Broker), sortOrder                                                                                         |
| `/sales`                                                                      | GET/POST/PATCH/DELETE | Sale rows: `clientId`+`serviceId` (master-data FKs), `price` Decimal(12,2), `date`, `notes`. Bad FK → 400; row scoped to nomination → 404 otherwise |
| `/eta`                                                                        | GET/PUT               | ETA record                                                                                                                                          |
| `/sof`                                                                        | GET/PUT               | SOF timesheet                                                                                                                                       |
| `/messages`, `/compose/:actionType`, `/send-email`, `/parcels`, `/transition` | —                     | messaging + state machine                                                                                                                           |

Design decisions (Sales, 2026-07-15):

- Sales are **editable on FULL_AWAY/CANCELLED nominations** — billing typically happens after operations complete.
- Sales are **not** part of the nomination `DETAIL_INCLUDE`; the Sales modal fetches them on open.
- `price` is a plain amount — currency deliberately out of scope (see `.claude/docs/open-questions.md`).

## Unified clients (September 2026)

The instruction client, charterer and vessel operator all reference Client. Roster rows accept either `clientId` or `ownerId`; changing the row's role retains its company link. Any Client entity type can fill any role. Names remain editable snapshots.

`GET /nominations/:id/client-email-context` returns the distinct Client IDs from the instruction client, charterer, vessel operator and roster. Email pickers surface those clients' four assigned groups alongside the global group directory and resolve current members when applied.

`GET /nominations/:id/nomination-instructions.docx` uses the instruction Client's `instructions` and four groups, including group names and members. Internal notes are excluded. Company/contact communication details populate the billing section of the retained Word template. Long content flows onto additional numbered pages.

## Major changes — repro log

### 2026-07-20 — SN/OT nomination kind + OT product gating

Context: a nomination is now either **SN** (unchanged — any product) or **OT** (only accepts
products marked with the OT cargo category). `kind` (`NominationKind` = `SN` | `OT`) is a first-class
column, chosen on create and immutable after; it drives the reference prefix (`SN-`/`OT-`, shared
counter — see `formatSnOt`) and, for OT, restricts parcels. Products are the `Cargo` catalog, which
gains a `category` (`CargoCategory` = `SN` | `OT`, default `SN`). Both columns default to `SN`, so
existing rows keep today's behavior. Parcels store the product as free text, so OT enforcement lives
in `NominationsService.assertParcelsMatchKind` (resolve name → OT cargo, 400 on a non-OT product);
it runs on create and on any parcels update.

Repro:

1. `npm run build -w @portlog/schemas` (new `NominationKindSchema`, `kind`/`snOt` on read schemas, `CargoCategorySchema`)
2. `cd backend && npx prisma migrate deploy` (applies `20260721001157_add_nomination_kind_and_cargo_category`: adds the two enums + `nominations.kind`/`cargoes.category`, both `DEFAULT 'SN'`)
3. `npm run seed` (marks `Combustible` and `Aceite Vegetal` as OT for dev), then `npm run dev`

Verify:

- `npm run test -w @portlog/backend -- nominations.service` / `-- cargoes.service` and `npm run test -w @portlog/schemas` pass.
- Mark products SN/OT in Master Data → Cargoes.
- Create an **SN** nomination → any product accepted (unchanged). Create an **OT** nomination → the
  parcels product picker only suggests OT products; `POST /api/nominations` with `kind:'OT'` and a
  non-OT product → 400; with an OT product → 201 and `snOt` renders `OT-YY/NNNN`.
- `kind` is read-only on the detail form; the header/list show the `snOt` reference.

Rollback: revert the feature commit and drop the `kind`/`category` columns + `NominationKind`/`CargoCategory` enums (OT rows collapse to unrestricted SN; numbering is shared so no disambiguation needed).

### 2026-07-20 — Simplify status to a derived lifecycle

Context: replace the 5-state manual state machine (DRAFT/CONFIRMED/IN_PROGRESS/COMPLETED/CANCELLED + advance buttons) with a derived 3-state lifecycle (NOMINATED → IN_PORT → FULL_AWAY) plus CANCELLED as a manual override. Status is computed from message sends + laydays; PEDR is now auto-created on nomination create (there is no manual Start step); the only manual `/transition` is cancellation.

Repro:

1. `npm run build -w @portlog/schemas` (new `deriveNominationStatus`/`NominationStatusFacts` exports; `NominationStatus` enum is now `NOMINATED`/`IN_PORT`/`FULL_AWAY`/`CANCELLED`)
2. `cd backend && npx prisma migrate deploy` (applies `20260720231141_simplify_nomination_status`: recreates the enum, remaps existing rows to NOMINATED/CANCELLED, drops+re-adds the `nomination_status_history_cancel_reason_chk` CHECK constraint around the type swap)
3. `npm run dev`

Verify:

- `npm run test -w @portlog/backend -- nominations.service` and `npm run test -w @portlog/schemas` pass.
- `POST /api/nominations` → response `status: 'NOMINATED'`, and `GET /pedr/by-nomination/:id` → 200 (PEDR auto-created).
- `POST /api/nominations/:id/transition {toStatus:'IN_PORT'}` → 400 (derived, not manual); `{toStatus:'CANCELLED'}` without a reason → 400; with a reason → 201 `status: 'CANCELLED'`.
- After sending a PREARRIVAL email with `layDaysFirst` in the past, `GET /api/nominations/:id` → `status: 'IN_PORT'`; after a SOF email with `layDaysLast` in the past → `FULL_AWAY`.

Rollback: revert the feature commit and write a down-migration that restores the 5-value enum (existing NOMINATED rows cannot be disambiguated back to DRAFT/CONFIRMED/IN_PROGRESS/COMPLETED — they would all map to NOMINATED).

### 2026-07-15 — Sales sub-resource (Sales feature)

Context: record billable services per nomination — plan `.claude/plans/02-sales-feature.md`.

Repro:

1. `cd backend && npx prisma migrate dev` (applies `20260715180517_add_services_and_sales`; note: this migration also repairs the missing `crew` table history — a drifted local dev DB needs `npx prisma migrate reset --force` + `npx prisma db seed` first)
2. `npm run build -w @portlog/schemas` (new `SaleCreateSchema`/`SaleReadSchema` exports)
3. `npm run dev`

Verify: `npm run test -w @portlog/backend -- nominations.service` passes; `GET /api/nominations/:id/sales` returns `[]` for a fresh nomination; POST with a non-existent `serviceId` (valid cuid shape) returns 400.

Rollback: revert the feature commit; migration `20260715180517_add_services_and_sales` would need a manual down-migration (drops `sales`, `services`, `crew`).

## Feedback decisions — 27 October 2026 (local, pending deployment)

Terminal-addressed ETA/NOR uses the selected operating port plus its configured To contacts and the established shipper To source. Nomination default To addresses supplement Cc; existing Cc and configured terminal Cc contacts are retained. Port distribution addresses are no longer appended to ETA Cc. Deduplication is case-insensitive across To, Cc and Bcc, with To then Cc precedence; terminal send-time normalization also prevents branch defaults from reintroducing a duplicate.

Instruction client defaults to Charterers for new nominations when no explicit instruction client was supplied. A distinct right-side override remains authoritative. Changing Charterers follows the source only while the instruction client is blank or matches the former Charterer; historical records are not bulk rewritten. Document generation can use Charterers when an older nomination has no instruction client.

SOF email, preview and newly generated PDF use saved SofTimesheet entries and the same canonical composed sections. The old PEDR event ledger and archived PDFs are retained, but are not the source of the nomination timesheet output. All four support switches apply to both interim and final reports, including parcel offered/requested figures, letters and remarks. Empty display rows are omitted without deleting stored support data; literal entered text such as “none” is retained. Calculated time summaries require the new includeOperationalSummary opt-in inside remarksData, and are omitted from interim reports.

SOF_INTERIM is an additive dispatch enum value requiring migration 20261027183000_interim_sof_dispatch. Existing SOF remains final, retaining departure-status and ETA-alert semantics; SOF_INTERIM is excluded from those final-SOF facts. Send preparation saves the current editor first and blocks incomplete activity dates/times. Support dialogs close only after a successful save.

Captain storage audit: Nomination.master and SofTimesheet.captain are name strings. ContactNamePicker stores the selected name, not the Contact ID. NominationClient links company/owner directories and has no captain email field. Master-facing defaults currently use ShipParticular.emails, with existing owner/operator and branch copying. No nomination-specific captain contact/email or new routing policy was introduced in this change.

## Approved captain and routing defaults — 27 October 2026 (local, pending deployment)

Nomination.masterContactId optionally links an existing Contact; selecting it stores that Contact name as master. Manual captain-name editing clears the contact link. No existing names are matched to directory contacts or backfilled. Captain emails are resolved from the selected contact; an empty/missing contact email list falls back to vessel inboxes. ETA_REQUEST and ETA_REPLY leave To empty when both sources are empty, rather than guessing the nomination client as a captain recipient. PREARRIVAL retains its existing client-To/captain-copy structure, using the selected contact as that captain copy when available. SOF captain text remains a document display field, distinct from nomination email routing.

firstMessageGroupId/secondMessageGroupId/thirdMessageGroupId are nullable nomination-owned assignment overrides. Null restores the existing nomination roster/client-group rule; override selection changes no Client or other Nomination. Group membership remains live shared EmailGroup data, not an immutable recipient snapshot. Existing voyage/reference fields are retained. Instructions and action group choices use these same overrides.

alwaysCopyGroupId is an explicit per-nomination group, appended to actual CC in new operational message composition and both send routes, including captain-facing messages and final/interim SOF. Branch CC rules remain active. To/CC/BCC are normalized across fields with To then CC precedence; actual archives record the envelope sent. Re-send/replay continues to use the original archived envelope, preserving prior replay requirements. No shared client CC group is silently promoted to an always-copy rule.

Reply to Master provides explicit captain/vessel and assigned 1st/2nd/3rd group choices. A choice changes To, does not send, and retains other CC recipients while removing duplicates against To. One Send initiates one dispatch. A compose refetch does not overwrite the operator's draft choices; saving nomination configuration discards cached compose defaults before next preparation.

Migration 20261027230000_nomination_routing_defaults adds five nullable FKs/indexes only. No existing record is assigned automatically. Referenced Contacts/EmailGroups use deletion restriction so removing a directory record cannot silently alter routing. Clear the link before deleting a referenced directory record. The migration was rehearsed on an isolated restored copy; all pre-existing column/row hashes, sequences and ledger rows were unchanged.

## Clarified recording requirements — 28 October 2026 (local)

Supersedes the earlier PREARRIVAL client-To/captain-copy description: pre-arrival is captain-To (selected contact, then vessel inboxes, otherwise empty). Branch/always-copy and explicit nomination copies remain. Historical dispatch replay is unchanged.

Saved-document endpoints are provided by NominationFilesController/Service. Terminal materials are filed against the exact Port record used as operating terminal, retired without deletion and excluded from staged-upload cleanup. Recap lists only sent ETA/NOR records on the current nomination, with archived attachments and optional saved-message PDF preparation. The archive is read only; PDF preparation creates a new staged attachment. Browser print remains a user-directed Save as PDF workflow.

## November 30 operational follow-ups

Anchor and Alongside drafts include the vessel/flag, Last/Next/Operational Port, nominated operations and quantities, laydays, and chronological SOF log with comments. Interim SOF sends its canonical body and explicit user-selected attachments without generating or attaching an automatic PDF. Final SOF keeps its PDF. The existing post-send print/archive action remains independent of transport attachments.

Cargo Update and SOF share voyage-level ETC, ETD From Berth and ETD estimates on SofTimesheet. Values are port-local wall-clock strings; they do not rewrite actual SOF event timestamps. Explicit null clears an estimate. Both editors submit the last read estimatesVersion; stale writes return 409 and roll back. Cargo saves additionally compare the nomination updatedAt so other nomination edits cannot be silently overwritten. Cargo selection is stored per parcel and controls the message only, retaining all nominated cargoes. OPS may edit operational cargo figures/selection, while nominated product, quantity, unit and operation remain protected. Cargo messages use the approved three English maritime clauses and round quantities/rates to whole numbers for display without changing stored precision.

Saved SOF events take precedence over legacy email/laydays status inference. Ordered recognized events set At Port (IN_PORT), Berthed (BERTHED) and Full Away (FULL_AWAY); both exact Sailed Full Away and Sailed Full Ahead names are accepted. Anchored catalogue variants and All Fast at are supported. Unknown/generic departures do not imply sailing. Future events wait until their timestamp; equal timestamps use saved display order. Edits/deletions recompute on read, cancellation stays terminal, and status filtering derives matches before pagination. Calls without a saved timesheet retain legacy inference; no historical event or stored status is rewritten.

### Confidential group report delivery

Operational Update, Cargo Update, Interim/Final SOF, terminal ETA, ETA recap and NOR use the nomination's assigned message groups as checkboxes. Reply to Master retains its captain audience and offers an explicit switch to nomination groups. Acknowledgement, Prearrival and ETA Request retain their existing recipient controls. Multiple assignments of the same group share one checkbox with all assignment labels; the list is not limited to three groups.

`GET /nominations/:id/group-email-options` supplies assigned groups, institutional CCs, last confirmed group sends and opaque report/routing versions. `POST .../group-email-preview` prepares independent envelopes and per-audience plain-text bodies without writing dispatches. `POST .../group-email-send` sends exactly one email per idempotent request: one selected group in separate mode or the explicit selected union in combined mode. Recipient addresses are derived on the server; client-supplied To/CC/BCC fields are rejected. Existing branch and role guards cover all three routes. Uploaded files must be the sender's staged uploads or belong to the nomination branch.

Shared remarks apply to every selected group. An exclusive group remark replaces that shared note, including when intentionally empty. The shared report body remains visible to every group and is labelled accordingly. Combining groups with different effective remarks is rejected before any reservation or SMTP call. Group recipients and institutional copies are shown in the review; membership/copy changes invalidate the routing version and require another review.

Duplicate detection uses the saved operational report version and group identity. Changing a subject, clock stamp or remark does not clear the warning. Saved source updates create a new report version. Historical dispatches have no inferred group classification. Only a recorded successful group send supplies Last sent; no inbox receipt is claimed. The UI displays agency time in America/Caracas and requires explicit confirmation of the latest matching dispatch IDs for an intentional repeat.

Each send reserves an EmailDispatch under a short PostgreSQL advisory transaction lock, released before network I/O. PREPARING and UNCERTAIN group deliveries block another attempt until reconciled. A failure before SMTP starts is FAILED and may be retried safely; after SMTP starts, an ambiguous outcome is UNCERTAIN. Existing durable Idempotency-Key handling recovers a lost response without invoking SMTP again. Separate-mode requests run sequentially; a failure stops the batch, retaining confirmed receipts and excluding completed groups from the remaining selection. Reconciliation of uncertain SMTP outcomes requires provider/dispatch evidence, never automatically clearing a claim.

The migration adds nullable group metadata and an empty group ID array to existing dispatches; it does not classify or alter historical envelopes. Interim SOF retains its no-automatic-PDF policy. Final SOF renders its audience-specific body in its PDF and retains one revision number for the same saved report across its audiences. Group receipts remain printable individually after delivery. This workflow does not configure production SMTP or activate outgoing delivery.

## November 30 — Fleet Manager cancellation and estimate placement

The explicit FLT access role can cancel voyages alongside ADM; OPS remains denied through UI and direct HTTP requests. Cancellation still requires a reason and uses the existing audit/status-history transaction. Current database roles take precedence over stale JWT claims. Operational job titles do not grant access.

Anchor/Alongside and the shared Interim/Final SOF template render populated ETC, ETD From Berth and ETD after the real log entries. Estimates remain saved voyage-level fields, never newly created actual SOF events; existing events and historical messages are unchanged. Cargo Update retains its existing estimate-only presentation.
