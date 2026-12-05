<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

## Development workflow (owner-approved)
- Small, isolated, low-risk UI fixes (visual, copy, layout, single-component behavior; no data, permission or calculation changes) may be implemented, validated and pushed directly to `main` without per-change approval.
- Changes touching the database, Supabase, migrations/SQL, authentication, contracts, payments, finance, permissions, dependencies, sensitive configuration (env vars, keys, deploy settings) or structural changes always go through a Pull Request and require the owner's approval. Never merge these yourself.
- When unsure about risk, use a Pull Request.
- Before every push, sync with the latest `origin/main` (Lovable also commits to it). Never force push or rewrite published history.
- Run only essential tests proportional to the change; avoid full suites, audits and repetitive checks.
- After each direct publication, briefly report what changed, the commit and the Vercel deploy result. A publication is not complete until Vercel confirms the production deploy.
- If a published change breaks something, report it and roll back safely (`git revert` or Vercel rollback), never by rewriting history.

## Pedagogical catalog
- Follow Lesson Plan generation rules in src/lib/AGENTS.md to preserve history.
- Keep catalog normalization/resolution pure in `catalog-options.ts`; separate historical display from active-ID selection to avoid rewriting history.
- `useCatalogOptions` reads only authenticated teacher settings via the session client; reuse its exported cache key for future saves, and never replace read/validation errors with defaults.

## Financial model
- Normalize package billing through `src/lib/billing-domain.ts`; new records use `lesson_duration_minutes` and `contract_duration_months`, while old fields are read-only legacy fallbacks.
- Never infer commercial choices for new packages or agreements; lesson minutes, fixed contract months, and installment count must come from the teacher.
- PeriodPicker reuses month/year/current ledger filters; financial calculations stay independent.
- The Finance student combobox consumes useStudentsQuery and filters RealInvoice.studentId through filterReceivables; the existing teacher-scoped cache and invoice relation prevent duplicate student sources and name-based financial matching.
- Finance/Today share `calculateReceivedCentsForMonth` and `invoiceReceiptFields`; Today uses read-only `fetchTeacherReceivedInvoices` in its dashboard cache, never the Finance sync query, to avoid generating charges.
- Today's lessons popover consumes the same `metrics.todayEvents` as the count and passes occurrence IDs to Calendar's existing `eventId` search handling; it performs no reads on open, keeping presentation separate from canonical daily discovery.

## Attendance priorities
- Custom events use owner/type-scoped `custom-calendar-events.ts` writes, never lesson APIs; success invalidates teacher-scoped Growth; capacity reads the same calendar_events intervals, preserving academic history.
- Calendar header/grid reuse one selector and both forms: grid captures date/time, header clears context; exclude event descendants to preserve details and drag-click guards.
- Today count/agenda share a teacher/date-scoped calendar_events read, ordered by start_time; always refetch on remount and keep invalidation callbacks stable to avoid loops.
- Lesson slot prefills are derived in scheduling-context.ts using the existing form duration; this keeps date/time context separate from persistence and recurring scheduling rules.
- Unapplied schema SQL lives in docs/migrations for manual production application, never managed migration tools.
- Growth capacity counts and visible time slots come from the same capacity-engine result using canonical teacher availability and date-specific bookings; this prevents conflicting availability displays.
- Class lifecycle mutations are centralized in `class-lifecycle.ts`; fail-closed history checks select delete versus idempotent archival, with no historical or financial deletes during archival.
- Archived classes retain schedule IDs but cannot project/generate new occurrences or be edited; student class history includes ended memberships and their participation dates.
- Days off are read and saved exclusively through `public.teacher_time_off`; read failures propagate and failed saves return failure, never browser-storage success, so scheduling uses persisted dates only.
- Class/group weekly schedule forms use a 1–7 quantity picker and ID-preserving `class_schedules` persistence; Calendar projection receives all saved slots with their class schedule IDs so editing does not replace retained schedule identities.
- Homework status controls in Calendar and individual/class Lesson Plans read and patch only `lesson_plans.homework_posted` by teacher and event ID, with mount/focus and successful-mutation refreshes; this avoids duplicate status and unrelated occurrence/attendance writes.
- Calendar class attendance wraps the existing lesson-plans event/student upsert and completion sync; owned-event/active-membership checks precede writes, and both panels reread occurrence records on open to avoid a second attendance model or stale cross-view state.
- Week-view drag uses a visual-only Pointer Events overlay; manual/drag moves share `useRescheduleConfirmation` and `rescheduleOccurrence`, then read back saved events. Warnings remain occurrence-scoped and confirmable; locked statuses are never bypassed.
- Today priorities use teacher-scoped reads, canonical attendance flags, existing task/CRM fields and independent failures; reason dictionaries are nested for `t()`, avoiding invalid joins and raw keys.
- Student academic period lives in students.course_start_date/course_end_date; lesson plans prefill from it and never from billing dates (student_packages, invoices) — keeps academic and financial periods separate.
- Browser storage is per-account: personal data uses `src/lib/user-storage.ts` (keys suffixed with user id, purge on logout/account switch, never `localStorage.clear()`); cached data never feeds Supabase writes — prevents cross-teacher contamination.
- Teacher profile lives only in `public.profiles` (name, avatar, locale, timezone); the frontend only reads/updates it and never creates the row or infers the name — single source of truth, created by the database on signup.
- UI text goes through `t()`; inline pt/en ternaries are forbidden and onboarding/package/class strings live in `src/lib/i18n-ui.ts` — adding a language means adding one dictionary, not editing components. Language precedence: `profiles.locale` > manual device choice > browser locale (`detectLanguage`).
- Schedule-step progressive disclosure uses component-local choice state only; persisted availability and existing time-change handlers remain authoritative, so presentation never resets saved hours or changes scheduling rules.
- Onboarding blocking validators call the shared presentation-only error reporter after marking errors; focus/scroll resolves the first visible invalid field within the active step or skip form after render, never treating optional warnings as new validation gates.

## Manual lesson scheduling
- Manual multi-student scheduling batch-inserts individual occurrences, then upserts plans per event ID; no classes/recurring schedules, preserving academic identity.
- Retain saved occurrence IDs if plan persistence fails and retry only those plans, never reinsert events; failed writes must not become local calendar success.
- One-time lesson tags use the canonical calendar occurrence's `lesson_tags` text array, following Bloom's existing entity-tag representation; built-in values are stable and translated only for display, and custom labels remain teacher-entered.
- Optional lesson-tag SQL stays in docs/migrations for manual application; untagged scheduling omits the column.
- Contract data access goes through `src/lib/student-contracts.ts` (types in `src/types/contracts.ts`), using the session client under RLS with files in the private `contracts` bucket at `teacher_id/contract_id/filename` and signed URLs — keeps contracts separate from billing packages and prevents orphaned files.
- Growth opportunities are computed only in the pure `src/lib/growth-opportunities.ts` from normalized Growth data (contracted revenue, capacity engine, recurring slots, canonical received history); each family fails closed and passes a materiality gate — keeps formulas testable and out of React.
- The Revenue Potential card uses a separate pure, read-only calculation over existing Growth MRR, canonical class-once teaching minutes and the capacity engine's actual available intervals; its period is explicit and it never changes shared hourly/opportunity formulas or creates another data source.
- Hiding financial values is visual-only via `src/lib/financial-privacy.ts` (`useFinancialPrivacy().money()` wrapping already-formatted strings, device-level localStorage key); calculations and data always use real values.
- Calendar colors resolve through `src/lib/calendar-colors.ts`: occurrence `calendar_events.color_key` → recurring slot (`student_schedules`/`class_schedules`) → existing parent rule → native fallback; NULL means inherit and sync never copies inherited colors into occurrences, so slot changes propagate.
- Diagnóstico Inicial was removed from the teacher flow: no `diagnostic_required` gate, no `get_my_teacher_diagnostic` read on login, and `/diagnostico` only redirects to `/`. Collected answers and their tables stay untouched; admins read them only through `list_teacher_diagnostics` (AdminDiagnostics). Never reintroduce a blocking pre-onboarding questionnaire without the owner.

## Auth bot protection
- Cloudflare Turnstile (Managed, `appearance: interaction-only`) protects every Supabase Auth call that accepts `captchaToken`: password sign-in, password recovery, confirmation resend and any future `signUp` (pass `withCaptcha(options, await turnstile.getToken())` from `src/lib/turnstile.ts` / `useTurnstile`, then `reset()` — tokens are single-use). Only the public `VITE_TURNSTILE_SITE_KEY` is in the frontend; the secret lives in Supabase (Bot and Abuse Protection), which validates server-side. Without the site key the integration is inert. Google OAuth, invites, `verifyOtp` and `updateUser` never take a token. Ship the frontend before enabling CAPTCHA in Supabase.

## Bloom Placement
- Placement is Pro-only and enforced in the database: every placement table policy goes through `placement_access_allowed()` (super_admin or `teacher_subscriptions.plan = 'pro'`, the existing mechanism); hiding the menu is never the authorization. Content lives in `placement_templates` (NULL teacher_id = read-only system default, visible to teachers only when `published` and edited only by copy via `source_template_id`), `placement_sections` (one per skill) and `placement_items` (CEFR level, adaptive metadata, `answer_key` for objective items only); Speaking/Writing are manual-only by constraint. Only `draft` templates accept content changes: `published`/`archived` freeze the template, sections and items for everyone (status may only move published↔archived; published cannot be deleted), raising `PLACEMENT_TEMPLATE_LOCKED`; changes mean a new version by copy, and sent tests must snapshot their template. anon has no table access: future student-link RPCs must project items without `answer_key`/`rubric` and grade in the database. SQL lives in docs/migrations (`20261121120000_placement_templates_manual.sql`).

## Subscription write gate
- Database write blocking for expired accounts lives in `docs/migrations/20261207120000_subscription_write_gate_manual.sql`: `billing_settings.enforce_write_block` (default FALSE) → `app_write_allowed()`, which classifies the caller by JWT/session role, not by `auth.uid() IS NULL`: service_role and internal calls (no API role: pg_cron, SQL Editor) are allowed; with the switch on, only `authenticated` users whose `billing_access_gate` is `ok`/`trial` write, and anon is blocked on protected tables (so anonymous SECURITY DEFINER RPCs cannot bypass it). Protected tables carry three AFTER … FOR EACH STATEMENT triggers with transition tables (`bloom_write_gate_ins/_upd/_del`) that only fire when rows actually change and roll back the whole statement, including cascades and SECURITY DEFINER RPC writes. Storage uses RESTRICTIVE write policies for `bloom_write_gate_bucket()`. Reads are never blocked; errors are SQLSTATE 42501 `ACCESS_SUBSCRIPTION_REQUIRED`. Rollback: switch to FALSE, or the `_rollback.sql` file.
- Mandatory in every new migration that creates a table in public: classify it in the same file with `select public.bloom_write_gate_protect('public.<table>');` or `insert into public.bloom_write_gate_exemptions (table_name, reason) values ('<table>', '<reason>');` (exemptions need a reason; public/anonymous writes require an explicit exemption). `tests/write-gate-classification.test.ts` fails otherwise; after applying, `bloom_write_gate_unclassified()` (shown by the `_verify.sql` query) must be empty. Extension-owned tables are ignored.

## Bloom Student (portal do aluno)
- Student accounts are Supabase Auth users created only by the server (`src/lib/student-portal/activation.server.ts`, service role) after a single-use teacher-issued code (`student_portal_issue_code`; only its sha256 is stored, link `/aluno/ativar#codigo=…`). Never add public student sign-up, shared/predictable codes or frontend-only checks.
- Students run as the dedicated Postgres role `bloom_student` (Auth `role` claim set only by the server; NOLOGIN, no attributes, assumed only by `authenticator`), never `authenticated`: it has no table/view/sequence privileges and executes only the 8 student `student_portal_*` RPCs (`bloom_student_rpcs()`), so nothing granted to teachers reaches students. Student RPCs require both JWT signals (`role = bloom_student` and `app_metadata.bloom_account = 'student'`) plus an active account on every call; never trust `user_metadata`. Any new SECURITY DEFINER function in public must revoke EXECUTE from PUBLIC in the same file or end with `select public.bloom_student_lock_functions();` (enforced by `tests/bloom-student-portal.test.ts`); `bloom_student_exposure()` must stay empty. Identity guards (`aaa_bloom_student_identity_guard`) drop profile/plan/role rows for students and activation fails closed on any footprint in public, so students never become teachers or billing accounts.
- Students read only through `student_portal_*` SECURITY DEFINER RPCs that project published fields (no answer keys before feedback release, no private notes). As a second barrier every public table carries the RESTRICTIVE `bloom_student_deny` policy and the `bloom_student_write_block` statement trigger (workspace tables: trigger only); a new public table must call `select public.bloom_student_isolate('public.<table>');` and `bloom_student_isolation_status()` must stay all `ok`.
- Teachers manage portal content in their own tables under RLS (`teacher_id = auth.uid()`); publishing copies chosen fields (lesson plan content/homework as a prefill, never notes). The module ships disabled (`student_portal_settings.enabled = false`; super_admin only) and `/portal-aluno` stays out of the menus until the owner enables it. SQL: `docs/migrations/20261208120000_bloom_student_portal_*.sql`.

## Bloom Student — ecossistema (planos, biblioteca, jogos)
- Lesson Plans reach students only through a publication layer: `student_learning_plans` (title/description over the active plan or a `lesson_plan_documents` row), per-lesson `student_lesson_publications` and `student_lesson_links` (library/activity/game per event). Never copy plan rows or notes; lesson "held" comes only from `calendar_events.status`/`lesson_plans.completed`, attendance only from `attendance_records` (missing → `not_recorded`, never absent). SQL: `docs/migrations/20261209120000_bloom_student_ecosystem_*.sql`.
- Visibility for every student RPC goes through `bloom_student_visible_events/activities/library/games/plans`; a published item linked to a visible published lesson is visible. Student-owned rows (`student_library_saves/folders/folder_items/views`, `student_game_attempts`) are written only by RPCs, exempt from the write gate with reasons, listed in `bloom_student_write_allowed_tables()`, and never readable by teachers (folders) or with the answer key (`student_game_attempts.state` has no teacher column grant).
- Bloom Games: content sets (`student_game_sets`, reusable across formats) feed games; the server builds each attempt and checks every answer (`student_portal_game_answer`), computes the score on finish and reveals answers only after completion when `show_answers`. `src/lib/student-portal/games.ts` mirrors those rules for the teacher preview and tests; keep both in sync. Publishing games/plans requires `auth.uid() = teacher_id` (future AI content must be approved by the teacher; `origin` records manual/template/library/ai). No public rankings; scores never map to CEFR.
