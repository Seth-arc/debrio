# Debrio

## Agenda execution and individual work

A ready version can prepare a lobby without starting a session. The host previews
and confirms Start, can pause/resume the activity timer, preview/confirm the next
activity, and explicitly end. Only individual activities without prior-answer
inputs can run in this slice. Each admitted participant can save and submit private
individual answers. Non-media group coordination is available alongside those
tasks; group answers, linked answers, live overrides and media are not enabled.

Execution is stored separately from admission. The selected ready version and
four-hour deadline cannot change. Activity timer expiry only prompts. The database
serializes starts against three live/paused sessions per workspace and a separate
finite global budget. Prepared lobbies and effectively ended sessions do not count.
Existing admission-only sessions remain usable and cannot enter execution without
a ready-version binding. A new ready version requires a new prepared session.

Hosting starts are disabled by default: the migration does not create capacity or
eligibility grants. Integration/browser fixtures provision synthetic grants only
in the disposable local database. Before hosted use, the operator must verify
hosting eligibility, aggregate headroom, account allowances and scheduling, then
provision finite, expiring `execution_capacity` and workspace
`execution_eligibility` rows through privileged administration. Users cannot write
these tables. No production capacity or provider qualification is claimed.

`POST /api/execution/expire` materializes up to 100 due session ends per call. It
requires `Authorization: Bearer <EXECUTION_DISPATCH_SECRET>` (at least 32 random
characters), server-only `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_URL`. Missing
configuration returns 503; missing/invalid dispatch authorization returns 401.
The accepted hosted dispatch path is Supabase Cron/pg_net to this bounded handler,
with the dispatch secret in Vault. Configure and verify its cadence/allowance
before enabling hosted starts; no schedule is installed by this change. Repeated
calls are safe. Alert on scheduler failure or backlog and keep new hosted starts
closed while headroom is unverified.

Every access/command still enforces the original deadline if the dispatcher is
down. Delayed cleanup stores the effective deadline as the end, preserving the
90-day review clock. The worker does not submit answers or call media providers.
Current-task polling uses authorized server reads; client clocks do not authorize
actions. A lost command response retains its operation ID for safe retry.

The additive migration preserves old session IDs, admission states and credentials.
Old admission clients cannot close a bound execution through the legacy end RPC;
they must reload and use its versioned execution controls. Before deployment,
drain incompatible old clients as required by the release workflow. App rollback
does not reverse the migration or erase execution state; keep hosted starts
disabled and retain the expiry dispatcher/access boundary until a compatible
application is restored.

### Durable individual work

The participant's stable session identity owns work. The author and authorized
MFA host can read it; peers cannot. **Save draft** acknowledges a committed
revision. Typing during saving remains unsaved until its own save succeeds.
Conflicts retain local text and show the latest server draft for explicit
reconciliation. Unsent text exists only in the open page; there is no offline cache.

**Submit answers** freezes the selected saved revision as an immutable attempt.
All declared fields are required for complete work (short: 500 Unicode code points;
long: 5,000). A participant can explicitly submit nonempty incomplete work for
review; a host can accept that exact version with a reason. Corrections create
linked attempts. After activity advance, a host can reopen a named participant's
earlier activity, with a reason. This does not rewind execution or extend its
deadline. Pause permits current work; end closes every write window. Authorized
read-only history remains within the original 90-day retention window.

`POST /api/work` uses bounded (256 KiB), same-host JSON requests and server-side
HttpOnly credentials. Current authority is checked before reads and receipt replay.
The database commits each mutation and its operation receipt together. Lost
responses retain the original operation for retry; old receipts do not replace
newer state. No answer content is written to diagnostic logs or shared execution
snapshots. Existing admission-only sessions collect no work.

Apply the titled `20261121010000`, `20261121011000`, `20261121012000` and `20261121013000`
migrations in order. Follow-ups preserve applied identities while tightening
post-lock time checks and current host Auth session authority.
For application rollback, retain these additive tables/functions and their access
controls; do not reverse migrations or delete acknowledged work. The earlier
instructions-only client cannot edit evidence, and compatible current clients can
recover it when restored. Never force-refresh an active dirty editor to upgrade it.
Physical retention cleanup/deletion operations and hosted readiness remain separate
release gates. Manual screen-reader proof for these controls is still unverified.

Next.js application with host sign-in (email + password plus an authenticator app) and a personal workspace, backed by Supabase, plus an opt-in synthetic LiveKit media probe. Hosts can reset a forgotten password (email link plus authenticator) and change their password or email after a fresh authenticator code; email changes need confirmation from both addresses. Owners can create a session and share its join link: guests ask to join with just a name and wait in a lobby, and the host admits, denies or removes them, closes the lobby, replaces the link or ends the session. Guests need no account; their private credential stays in an HttpOnly cookie and the database stores only its hash. A guest who changes or loses a device asks again as a returning person (also while the lobby is closed, or within 90 days after the session ends); the host verifies them and restores their existing place, and the old device is told its place moved. Joining while signed in shows the account to the host as evidence but grants nothing. Owners can build reusable workshop agendas: objectives and ordered activities with instructions, individual or group scope, planned minutes, labelled answer fields and links to an earlier activity's answer. "Mark ready to run" freezes a validated version (the database enforces both the agenda's structure and its readiness); later edits start a new draft, and workshops can be duplicated. Individual, unlinked agendas support execution and durable work as described above. Media authorization is not implemented yet. Operator MFA recovery requires explicit configuration and hosted safety proof.

### Non-media session groups

The MFA host can create up to eight stable session groups, manually allocate
admitted people or suggest balanced random groups, then inspect and confirm the
exact plan. Unassigned people and empty groups are allowed. New admissions are
Unassigned; verified device recovery preserves the original membership; removal
clears membership atomically even through older admission clients. Live or paused
membership changes require a reason. Ordinary activity advance carries grouping
forward without changing individual work or the session deadline.

Participants see only their own current group and its current members' display
names. Assignment grants no peer answers, individual submission status, resources
or media permissions. Group-scoped agendas still require separate group-work
support and remain blocked, as do linked inputs. Group drafts/recorders, rehearsal,
generic live overrides and media integration are separate work.

`POST /api/groups` shares the bounded same-host request boundary with individual
work. Confirmation checks the preview's roster, assignment and execution revisions
under the session lock. A stale plan requires explicit reconciliation; a lost reply
keeps its operation and exact mapping for retry. The mapping, immutable history and
receipt commit together. End closes new changes; retained authorized reads and
receipt replay expire at the original effective-end 90-day boundary.

Apply `20261121190000_add_session_group_assignment.sql` and
`20261121193000_recheck_group_roster_authority.sql` in order. Keep the additive
tables and current-authority triggers during app rollback; the previous individual
client can still save work, and a compatible client recovers group state later.
No new service, dependency, offline cache or hosted capacity grant is introduced.
Manual screen-reader verification remains unverified.

## Run locally

Use Node **24.22.1**, npm **11.19.1**, Git and Docker Desktop (Linux containers) / Docker Engine with Compose v2. Use a trusted local development machine. No cloud account or secret is needed. On Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution policy blocks their `.ps1` shims.

```sh
npm ci --include=dev
npm run db:start
node scripts/local-supabase.ts > .env.development.local
npm run dev
```

`db:start` runs the disposable local Supabase stack (database, Auth, REST API and a mail catcher) and applies `supabase/migrations`. The last-but-one line writes the local Auth URL and public key for `npm run dev`; it contains no hosted value. Open http://127.0.0.1:3000 and create an account; confirmation emails appear in the local mail catcher at http://127.0.0.1:39324. Use any authenticator app (TOTP) for the second step. Without `SUPABASE_URL`/`SUPABASE_ANON_KEY`, the sign-in pages say sign-in isn't available. Stop with Ctrl+C. Leave `NODE_ENV` unset so Next.js selects development/production for each command (PowerShell: `Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue`). `.env.example` lists optional non-secret configuration; copying it to `.env.local` is optional. `GET /api/health` returns `{"status":"ok"}` with `Cache-Control: no-store`. This is application liveness, not database/provider readiness. Other HTTP write methods return 405.

## Verify

```sh
npm run check
npm run test:guards
npm test
npm run db:start
npm run db:reset
npm run test:db
npm run test:integration
npm run build
npx playwright install chromium
npm run test:browser
npm run db:stop
npm run security:dependencies
```

`check` runs formatting, ESLint (including security rules), strict TypeScript and focused unit tests. `test:guards` temporarily breaks the health response, requires the unit test to fail, and restores the exact source in `finally`; run it in an idle checkout, not during editing. The following `npm test` verifies recovery. Browser tests start and stop the production server on loopback port 3100 themselves; they check keyboard navigation, accessibility, layout, console/network errors, health, rejected writes, the full sign-up → authenticator → workspace → sign-out → sign-in journey, password reset that ends other devices' sessions, two-address email change, guest admission across separate host and guest browsers, guest recovery onto a new device, and the workshop agenda editor. Sign-in browser tests and `test:integration` need `npm run db:start` first. `test:integration` exercises real Auth tokens against the database policies: no MFA, other owners, forged owners/tokens and signed-out sessions are denied. CI installs Chromium's Linux system dependencies too.

`db:start` runs the disposable local stack from `compose.yaml`: Supabase PostgreSQL, Auth (GoTrue), PostgREST, a loopback-only gateway at `127.0.0.1:39321` and Mailpit at `127.0.0.1:39324`, using the Supabase CLI v3.2.0 image versions pinned by digest. Every port binds to `127.0.0.1`; ports sit below Windows' dynamic range, which can reserve the usual 543xx ports. The passwords and JWT secret in `compose.yaml` and `scripts/local-supabase.ts` belong only to this disposable stack, never to a hosted project. `db:start` then runs `scripts/db-migrate.mjs`, which applies each `supabase/migrations/<timestamp>_<title>.sql` once (each needs a `-- Title:` first line) and records it in `supabase_migrations.schema_migrations`. `db:reset` **erases all local data** and rebuilds. `db:stop` stops this project's containers and removes its disposable data. Don't run two checkouts' stacks simultaneously: both use Compose project `debrio-foundation` and the same ports. Hosted project versions/configuration must be verified before hosted migrations.

To reset generated application state, stop the app and run `npm run clean`, then `npm ci --include=dev` and `npm run build`. To exercise production manually:

```sh
npm run build
npm run start
```

Open the same local URL and stop with Ctrl+C. Local hooks format staged files, typecheck and test. CI is authoritative: **Application checks** and **Security checks** must pass. Secret scanning checks the tracked snapshot with Gitleaks 8.30.1. Use `npm run sbom` to print a CycloneDX dependency/license inventory; save evidence in ignored `.artifacts/`. No fonts, images or media assets are bundled; the page uses system fonts.

## Vercel settings

- Framework preset: **Next.js**; root directory: **.**
- Node.js: **24.x**; install: `npm ci --include=dev`; build: `npm run build`.
- Output directory: leave the framework default override **off**. Do not set `out`.
- Environment variables: `SUPABASE_URL` and `SUPABASE_ANON_KEY` (server-only; never `NEXT_PUBLIC_*`) enable sign-in. Without them the app runs and sign-in pages say sign-in is unavailable. Optional: `NEXT_TELEMETRY_DISABLED=1`. Hosted Auth settings (email confirmation, 12-character minimum password, TOTP MFA, redirect allow-list, SMTP and rate limits) must match before use; none are configured by this repository.
- Keep the media probe disabled on Vercel; its routes return 404 there. `NEXT_PUBLIC_*` values are browser-visible and must never contain administrative secrets.

These are configuration instructions, not a deployment receipt. Hosted providers, capacity, billing and media remain unverified.

## Operator MFA recovery

The account recovery tool at `/operator/mfa-recovery` is disabled until a
verified platform operator's Supabase Auth user ID is set as the server-only
`OPERATOR_AUTH_USER_ID` and `SUPABASE_SERVICE_ROLE_KEY` is available. Do not
put either value in `NEXT_PUBLIC_*`. The operator must have a current AAL2
session and enter a TOTP code within ten minutes of each recovery. The tool
cannot reset the operator's own factors.

The human operator first receives the owner's request from their verified
email and corroborates identity out of band. They look up the exact Auth user
ID, check the account and workspace summary, re-enter that ID, then enter the request email and an
opaque private case reference, then attest to those checks. The server records
an operation before deleting verified factors. It confirms that factors and
prior Auth sessions are gone before showing completion. If the outcome is
uncertain, look up the owner again to recover the operation ID and reconcile
that same intent; do not start another reset. A factor enrolled after the
original intent requires manual review and is never deleted by that retry.
Each claim removes at most two original factors; an owner with more factors
needs repeated reconciliation of the same operation until factor and session
checks confirm completion.
After a confirmed reset, tell the owner through their verified contact
channel to sign in with their existing password and enroll a new
authenticator, then mark the notice sent. No password, factor seed or raw
verification evidence belongs in the tool.

The disposable local Auth version downgrades sessions after admin factor
deletion rather than deleting them. A service-only migration function removes
the owner's remaining `auth.sessions` rows; old tokens then fail Debrio's
session-backed RLS. Confirm this behavior and the required administrative
permissions against the intended hosted project before enabling the tool.
The existing authenticated execution dispatcher purges completed recovery
audit metadata 90 days after completion. Pending and uncertain operations
remain visible and locked until reconciled; unresolved cases need operator
review before any retention closure. Verify the hosted schedule before activation.
Rollback removes `OPERATOR_AUTH_USER_ID` to block new resets while retaining
the audit record; deleted factors cannot be restored.

Dependency review uses an expiring exception only for withdrawn advisory [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf), still present in the npm feed on 18 November 2026. The maintainer must remove/review it by 18 December 2026. ESLint 9.39.5 is pinned because the current Next.js React/accessibility lint plugins do not yet accept ESLint 10; upgrade when their peer ranges support it. No vulnerable runtime package is exempted.

## P1-01 synthetic media probe

This is a local feasibility fixture, not production-ready conferencing. It uses official `livekit-client` 2.24.1 and `livekit-server-sdk` 2.20.0 (Apache-2.0), and a digest-pinned LiveKit server 1.13.11 (Apache-2.0). The accepted hosted candidate remains LiveKit Cloud; Cloud allowance, hosted behavior and two-physical-device audio proof are pending. No new infrastructure spending is authorized.

After installing dependencies and Chromium as above:

```sh
npm run build
npm run test:media
# Or run the interactive synthetic probe:
npm run probe:local
```

Only run one media probe at a time, including across checkouts. The runner starts a disposable SFU on loopback ports 7880/7881 and the app on port 3101, creates five rooms with two synthetic assignments each plus an isolated negative-test session, and ends after ten minutes or Ctrl+C. No Cloud endpoint or credentials are used. Open `http://127.0.0.1:3101/probe/media`; copy an invitation from ignored `.artifacts/media-probe/invitations.json` into its password field and select its exact session/room. Check devices, explicitly join, and leave to stop capture. Camera is optional. Permission denial has a retry path after changing browser device settings.

The server checks invitation hashes and fixed assignments before issuing scoped microphone/camera tokens. Administrative credentials stay on the server. Invitations expire with the run. `test:media` uses independent Chromium contexts and synthetic browser media against the real local SFU, including cross-room/session and initial-expiry negatives. Those tests do not prove headset intelligibility, real-device echo, Bluetooth, relay networks, Cloud limits or active authorization revocation.

**Blocking limitation:** [LiveKit token expiry](https://docs.livekit.io/frontends/reference/tokens-grants/) applies to initial joins; it does not terminate active media or subsequent reconnects. The suite explicitly demonstrates the active-expiry limitation. The owner subsequently retired the blanket 15-second media cutoff in revised D3. Explicit removal, stale-token fencing and truthful cleanup still need provider proof. Passing this suite is not a completed P1-01/media gate or permission to deploy the probe.

The D3 investigation also simulates an unavailable management API while two browser clients retain their media connection. Raw receiver audio bytes continue beyond 15 seconds; a subsequent successful `RemoveParticipant` stops that local sample. Measurements are written to ignored `.artifacts/media-probe/d3-investigation.json`. This demonstrates why a polling worker that depends on the same API is insufficient. LiveKit's [public response about management failures](https://community.livekit.io/t/technical-clarification-livekit-cloud-build-media-cutoff-and-token-revocation/2471) describes no supported independent active-session cutoff. This historical test is retained as an observation, not a requirement to reintroduce the retired deadline. It does not select a replacement provider.

The following historical experiment investigated the former D3 timing rule. [Agora AccessToken2](https://docs.agora.io/en/realtime-media/rtc/build/authenticate-users/deploy-token-server) was investigated because it documents active channel-privilege expiry and [in-call renewal](https://api-ref.agora.io/en/video-sdk/web/4.x/interfaces/iagorartcclient.html#renewtoken). The opt-in experiment below does not select a replacement provider. A measured sample is not a worst-case guarantee or complete D3 proof. Neither a new provider nor custom media-server hosting is selected.

Normal cleanup deletes only this run's room names, verifies their absence, stops the local SFU, removes invitations and writes `.artifacts/media-probe/receipt.json`. If the runner is forcibly killed, stop its app process and run `docker compose -f compose.media-probe.yaml down`; confirm no task container remains before removing the stale `.artifacts/media-probe/run.lock` and invitation/assignment files. This fixture has no volumes or retained media. CI also stops the SFU in an unconditional cleanup step. Synthetic videos and private evidence remain local and ignored.

## Agora expiry qualification (local operator only)

This separate CLI uses pinned `agora-rtc-sdk-ng` 4.24.10 (MIT) and `agora-token` 2.0.7 (ISC), both development dependencies. It uses the official token package's pinned AccessToken2 implementation to omit video/data privileges entirely. It serves no production route and is refused on CI/Vercel. The App Certificate remains in Node; only a short-lived, exact-channel/identity token reaches each browser. The synthetic issuer is not production admission or revocation logic.

Use an isolated certificate-authenticated Agora Free project with remaining allowance, Co-host token authentication enabled, and Cloud Recording, Real-Time Speech-to-Text and Media Push disabled. Verify the account's no-spend boundary before **each** run. Put `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` in an ignored `.env.local` file; never use `NEXT_PUBLIC_` for the certificate. After `npm ci --include=dev` and installing Chromium, from this checkout in PowerShell:

```powershell
$env:AGORA_PROBE_CONFIRMED='1'
try {
  npm.cmd run probe:agora -- 'C:\path\to\ignored\.env.local' --check
  # Only after the check succeeds and the provider allowance/settings are confirmed:
  npm.cmd run probe:agora -- 'C:\path\to\ignored\.env.local'
} finally {
  Remove-Item Env:AGORA_PROBE_CONFIRMED
}
```

`--check` validates configuration without provider calls. A hosted run tests incorrect room/identity and expired joins, then two independent Chromium clients exchange generated oscillator audio. No physical microphone/camera is opened and nothing plays through speakers. After audio warmup, both clients receive identical teardown guards for the entire comparison. The pinned SDK's client leave/reset, gateway leave/reset, signal close, WebSocket close and selected local transport/track operations are resisted. Missing private SDK hooks fail setup. **WebSocket sends, heartbeats and renewal traffic remain allowed.**

The matched control renews ten-second privileges every five seconds for 25 seconds. It requires both audio directions to grow across every sampled one-second window, active signalling and no SDK disconnect. Without changing the guards, renewal is then withheld from one client while the other continues. Both raw RTP receivers are sampled through twenty seconds from last authorization. Continued outbound RTP and retained inbound statistics are required; missing statistics or a failed control are inconclusive. No removal request is made. Receipts distinguish the control/expiry sample results from the overall `verdict`: a measured deadline violation is `Fail`; passing samples without authoritative server/timing evidence remain `Unverified`. Growth confined to the sampling interval crossing fifteen seconds, missing samples or counter resets is `Unverified`; failure requires growth between observations begun wholly after the deadline.

This corrects the earlier experiment's confound: blocking all WebSocket sends also blocks signalling and cannot support a matched renewing control. Selected private hooks still do not constitute an independent hostile protocol implementation. [Agora's token guide](https://docs.agora.io/en/realtime-media/rtc/build/authenticate-users/deploy-token-server#buildtokenwithuidandprivilege) describes removal after join-privilege expiry, while the [Web SDK reference](https://api-ref.agora.io/en/video-sdk/web/4.x/interfaces/iagorartcclient.html#renewtoken) describes SDK disconnection without renewal. The reviewed pages do not specify a maximum enforcement delay, clock/grace allowance or guarantee against a non-cooperative client. Provider confirmation remains required before treating this as a supported 15-second bound.

The run has at most two concurrent clients and a ten-minute browser-process watchdog; normal execution takes roughly a minute. Ctrl+C stops the owned browser. Normal cleanup leaves channels, closes contexts, kills the owned browser process and stops the loopback server. It writes a secret-free receipt and silent synthetic browser video under ignored `.artifacts/P1-01/agora-<run>/`. Read the receipt's cleanup fields and reconcile actual usage/remaining participants in the Agora dashboard. The receipt's participant-minute upper bound is an estimate, not a billing receipt or proof that the provider has removed all resources. If forcibly killed, stop only the run's browser before removing `.artifacts/P1-01/agora-run.lock`. Never run probes concurrently across checkouts.

Hosted experiments are manual and never run in CI; CI tests the issuer and runner gates offline. A passing sample does not prove worst-case timing/clock skew, all hostile clients, failover, explicit revocation and replay fencing, receive-only publish denial, five-room Agora isolation, other media paths or two-device audible continuity. Explicit revocation/replay fencing, room isolation and real-device proof remain qualification gates; P1-01 is incomplete. The former autonomous-cutoff timing requirement is retired. No production deployment or provider migration is implied.

## P1-02 local monitoring prototype

The owner authorized this synthetic prototype while the media prerequisite remains incomplete. Reuse the installation above, then run:

```sh
npm run build
npm run test:monitor
# Interactive local fixture, stopped with Ctrl+C:
npm run probe:monitor
```

Open `http://127.0.0.1:3101/probe/monitor`. The runner writes private invitations to `.artifacts/media-probe/monitor-invitations.json`. Use separate browser contexts for the facilitator, operator and synthetic participants. Match the invitation's session and assigned room. Join participants first, then exercise Listen, Speak, Join, Return to main, Scan and Stop. Speak continues until Stop/switch; it is an explicit toggle, not push-to-talk. Enable audio if the browser blocks playback. Manual capture requires explicitly permitted test devices/audio; the automated tests use Chromium's fake audio and a generated, looping grayscale Y4M camera fixture only. No downloaded media is used.

The issuer requires rendered named notice acknowledgements before issuing a facilitator room token. Publishers start with default-deny subscription permissions and allow the current monitor only acknowledged microphone tracks for Listen/Speak, plus camera for Join. LiveKit enforces these publisher allowlists against modified subscribers. Late publishers remain protected until their own notice acknowledgement; new tracks need an allowlist update. A compromised publisher can share its own media, and this cannot force a compromised screen to display a notice. The original P1-01 grant endpoint is disabled during monitoring runs.

Stop closes local capture/playback and asks the server to remove the active route. A new route waits for confirmed absence of the old participant. Route-changing commands carry a monotonic expected revision; delayed commands and old-tab cleanup cannot replace or close a newer route. The operator can inject a control failure or revoke facilitator authority. Control loss automatically attempts cleanup and shows an uncertain notice. Failed cleanup stays visible and blocks transfers until Retry Stop succeeds. Ordinary participants may continue during a control outage; the facilitator stops monitoring. Device/network loss requires explicit rejoin and does not automatically restart the microphone.

Synthetic saved text uses expected revisions and a flushed, atomically replaced local JSON file, independently of media state. Refresh/reconnect reloads acknowledged work. Save-in-progress is visible; newer edits remain unsaved when an earlier acknowledgement arrives. This is a single-process, disposable fixture, not production persistence. Starting another run resets it; preserve needed synthetic evidence first. There are no schema/data migrations. The runner limits execution to ten minutes, deletes owned rooms and invitation files, stops the local SFU and records cleanup in `.artifacts/media-probe/receipt.json`. It retains only synthetic work/events in `monitor-state.json`. Do not run two media probes simultaneously.

The route and API are disabled by default and on Vercel. CI runs the local synthetic suite without provider secrets. **Cached self-hosted tokens can rejoin after removal**, and a test preserves that limitation. Hosted and physical-device results must be recorded separately; this probe is not production acceptance. Videos stay local. To remove this prototype, revert its scoped commits; no production data migration is involved.

### Bounded LiveKit Cloud and Android qualification

Use a test-only LiveKit Cloud project with sufficient unused allowance and no running/automatically dispatched agents. The runner does not request recording, egress or transcription. It accepts only an exact `wss://<project>.livekit.cloud` URL and refuses CI/Vercel. Put the three `LIVEKIT_*` credentials in an ignored file. No account plan or production configuration is changed.

```powershell
node scripts/run-media-probe.mjs --monitor --cloud 'C:\path\to\.env.local' --check
$env:LIVEKIT_PROBE_CONFIRMED='1'
node scripts/run-media-probe.mjs --monitor --cloud 'C:\path\to\.env.local' --test
Remove-Item Env:LIVEKIT_PROBE_CONFIRMED
```

The ten-minute bound is six owned rooms with at most three clients each (180 participant-minutes maximum); actual automated use is much smaller. Reconcile billing separately. Initial tokens last 30 seconds. Cloud removal uses an explicit cutoff 30 seconds ahead, within LiveKit's documented 60-second clock tolerance, and always runs for absent identities too. The tests attempt original/refreshed-token re-entry within their validity, verify refreshed expiry fits the ten-minute revocation window, and use a raw client that ignores the application's Stop controls. Observed timings are samples, not worst-case guarantees.

Every issued room/identity is flushed to `.artifacts/media-probe/issued.jsonl` before its token is returned. Normal cleanup stops owned clients, revokes every ledger identity, deletes only owned rooms and writes a receipt. If interrupted forcibly or cleanup fails, preserve that ledger and receipt, stop only the owned processes, and reconcile/revoke those identities before another run. Room absence alone does not prove token revocation. Never delete the ledger to bypass the startup guard.

For a supervised Android check on another network, obtain the official Cloudflare `cloudflared` executable, verify its release SHA-256 and retain provenance locally. Run the interactive fixture with `--phone 'C:\path\to\cloudflared.exe'` instead of `--test`. The temporary Quick Tunnel reaches a restricted loopback proxy; only the monitoring page, static assets and bounded same-origin monitor requests pass. Read the temporary HTTPS URL from `.artifacts/media-probe/phone.json` and use it on both devices. Private invitations remain in `monitor-invitations.json`; they never belong in URLs or public evidence. Ctrl+C or the ten-minute deadline closes the tunnel and cleans up media resources. No physical audio is recorded.

Join the phone as a breakout participant and the computer as facilitator. With headphones, check Listen (phone heard, computer not transmitted), Speak (both directions), Stop (audio stops), switching rooms, microphone denial/recovery and reconnect with saved synthetic text. Record device/browser versions and what each person actually heard. Automated browsers cannot supply these physical observations.
