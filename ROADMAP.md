# ULTRON Roadmap

> **Status:** M1 built on branch `claude/m1-foundation` (see its PR for what was tested); M2–M6 not started. Each milestone begins only after the owner approves it.
>
> M1 gaps carried forward: Playwright end-to-end tests and a service worker for an offline shell are not in M1 yet; they are the first items of M2.

Milestones are ordered so that every one ships something usable and builds on the previous one. Module paths refer to the layout in [ARCHITECTURE.md](ARCHITECTURE.md#3-modules).

---

## M1 — Foundation

**Goal:** a signed-in, responsive app where the owner can chat with ULTRON by text, with streaming replies, settings, an audit log and the tool-registry skeleton in place.

**Files and modules**
- `package.json`, `tsconfig.json`, `next.config.*`, Tailwind config, ESLint/Prettier config
- `src/app/` — layout, Assistant page, Settings page, `/api/chat`, auth routes
- `src/components/` — app shell, orb (all six states), chat view, message input
- `src/server/config/`, `auth/`, `db/`, `brain/`, `providers/` (interface + Gemini adapter), `tools/` (registry, risk levels, confirmation gate), `audit/`
- `public/manifest.webmanifest`, service worker
- `.github/workflows/ci.yml`

**Dependencies (justified at install time)**
Next.js, React, TypeScript, Tailwind CSS; Google Gen AI SDK; Auth.js; Neon serverless Postgres driver + Drizzle ORM/drizzle-kit; Zod for validation; Vitest + Testing Library; Playwright for end-to-end tests. Hosting: Vercel.

**Implementation requirements**
- Google sign-in; only `ALLOWED_GOOGLE_ACCOUNT` can sign in. All API routes reject unauthenticated or non-allowlisted requests.
- Env config validated at start-up; clear error listing missing variables.
- `ModelProvider` interface with `generate`, `stream`, `embed`; Gemini adapter; active provider and model id from settings/config.
- Streaming chat persisted to `conversations`/`messages`.
- Tool registry with risk levels and confirmation gate, plus one harmless `read` tool (e.g. current date/time) to prove the loop end to end.
- Append-only audit log for sign-in, chat turns and tool calls.
- Responsive shell 360 px → desktop; PWA installable.
- CI: install, type-check, lint, unit tests, build.

**Testing requirements**
- Unit: config validation, allowlist check, provider adapter mapping (with a fake SDK), tool registry risk policy, audit writer.
- Integration: `/api/chat` streams with a fake provider; unauthenticated request → 401; non-allowlisted account → rejected.
- E2E (Playwright): sign-in stub → send message → streamed reply appears; mobile and desktop viewports.
- Lint rule: client code cannot import `src/server/**`.

**Acceptance criteria**
- A non-allowlisted Google account cannot reach any page or API.
- A text message gets a streamed reply from Gemini; switching provider config needs no code change outside `providers/`.
- No secret appears in the client bundle (checked in CI by scanning the build output for key names/values).
- Orb renders all six states; layout has no horizontal scroll at 360 px.
- CI is green on the default branch.

---

## M2 — Voice

**Goal:** push-to-talk voice conversation with spoken replies.

**Files and modules:** `src/server/voice/`, `/api/voice/*`, mic capture and playback components, orb state wiring.

**Dependencies:** ElevenLabs API (HTTP/WebSocket; SDK only if it reduces code meaningfully).

**Implementation requirements**
- Record in the browser, transcribe on the server, run the turn, stream TTS audio back.
- Orb moves through `listening → thinking → speaking → idle`; `error` on failure with a readable message.
- Interrupt: tapping while speaking stops playback.
- Graceful fallback to text when mic permission is denied or ElevenLabs is unavailable.
- Voice id from config/settings.

**Testing requirements:** unit tests for the voice client with recorded fixtures; integration test of the voice route with a fake STT/TTS; manual test matrix on desktop Chrome, Safari iOS, Chrome Android.

**Acceptance criteria**
- Spoken question → spoken answer, first audio within a target latency agreed at M2 start (measured, recorded).
- Denying the mic leaves text chat fully working.
- No ElevenLabs key reaches the browser.

---

## M3 — Memory

**Goal:** ULTRON remembers what matters and the owner stays in control of it.

**Files and modules:** `src/server/memory/`, `memories` table + `pgvector` migration, Memory page, brain prompt assembly.

**Dependencies:** `pgvector` extension; embedding via the provider interface.

**Implementation requirements**
- Explicit "remember…" saves immediately; inferred memories enter the review queue as `pending`.
- Seven categories as defined in the architecture.
- Retrieval by similarity + category/recency within a token budget.
- Memory page: approve/reject queue, list, search, edit, delete.
- "What do you know about me?" answers from stored memories.

**Testing requirements:** unit tests for retrieval ranking and budget; integration test that pending memories are never injected into prompts; E2E for approve → used in next reply, delete → no longer used.

**Acceptance criteria**
- An explicit save is used in the next conversation.
- An inferred memory is not used until approved.
- Deleting a memory removes it from storage and from future prompts.

---

## M4 — Calendar and Today

**Goal:** ULTRON knows the owner's schedule and can manage it with approval.

**Files and modules:** `src/server/integrations/google-calendar/`, calendar tools, `src/server/jobs/`, Today page, OAuth token storage.

**Dependencies:** Google Calendar API; hosting cron.

**Implementation requirements**
- Connect Calendar with minimal scopes; tokens encrypted with `TOKEN_ENCRYPTION_KEY`.
- `read` tools: list events, find free time. `write` tools: create/move event — confirmation shows title, time, attendees exactly.
- Deleting events and inviting attendees are `sensitive`.
- Today page: agenda and a daily briefing prepared by a scheduled job.
- Event text is treated as data (prompt-injection guard).

**Testing requirements:** adapter tests with recorded API fixtures; confirmation-gate tests (write never runs without approval); injection test: an event description containing instructions does not trigger a tool.

**Acceptance criteria**
- "What's on tomorrow?" is answered correctly.
- "Book 30 minutes with X on Friday" shows a precise confirmation and only then creates the event.
- Tokens in the database are ciphertext.

---

## M5 — YouTube and Reports

**Goal:** search and summarise YouTube content and produce reports.

**Files and modules:** `src/server/integrations/youtube/`, YouTube tools, report generation in the brain, Reports view.

**Dependencies:** YouTube Data API (`YOUTUBE_API_KEY`); transcript source decided at M5 start (official captions API needs OAuth; availability varies).

**Implementation requirements**
- `read` tools: search videos, get metadata, get transcript where available.
- Summaries and structured reports saved and viewable later.
- Video titles, descriptions and transcripts treated as untrusted data.
- Quota-aware: cache results, surface quota errors clearly.

**Testing requirements:** adapter tests with fixtures; quota-exceeded handling; injection test with a malicious description.

**Acceptance criteria**
- "Summarise this video" with a link returns a summary, or a clear reason it can't (no transcript).
- Reports persist and can be reopened.

---

## M6 — Production hardening

**Goal:** reliable, observable, secure daily use.

**Scope**
- Rate limiting and cost guards on model and voice calls; monthly spend visibility.
- Error tracking and structured logs without personal data or secrets.
- Backups and a tested restore for Postgres.
- Security review: headers/CSP, dependency audit, secret scanning in CI, OAuth scope review.
- Accessibility pass (keyboard, screen reader labels, reduced motion for the orb).
- Performance budget for first load on mobile.
- Data export and full account deletion.

**Acceptance criteria**
- Restore from backup tested and documented.
- CI blocks on secret detection and high-severity vulnerabilities.
- Lighthouse/axe checks meet agreed thresholds on mobile.
