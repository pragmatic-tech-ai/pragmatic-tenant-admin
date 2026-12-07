# pragmatic-tenant-admin architecture

The console's composition and its in-hive seams live here, and so does the tenant plane it composes (`TenantPlaneComposer`,
`TenantConsoleHost`, the tenant API endpoint, sessions, environments, configuration, records, the seed): it is vendored
in `src/tenant-plane/` (C5.3 folded the former `@pragmatic-tech-ai/pragmatic-tenant-plane` package into this repository;
`src/tenant-plane/index.ts` re-exports its modules, and its tests live in `src/tenant-plane/**/tests`).

| File | Role |
|---|---|
| `src/bin/pragmatic-tenant-admind.ts` | The entry: `TenantAdminCommand.Run(argv)` (`src/tenant-admin-command.ts`): no argument serves the console, `bootstrap` runs the engine chart's bootstrap hook. |
| `src/engine-mode.ts`, `src/engine-composition.ts` | `EngineMode` (`connected`, `standalone`) and `EngineEnv`, the engine chart's settings (C3.2; a pushed console sets none); `EngineComposition`: the release images and the hive Postgres environments run on, the Owner's seeding. |
| `src/tenant-api/engine-rollout-client.ts` | `EngineRolloutClient`: no agent channel. Standalone: the rollout routes answer 404 (`engine-standalone`); connected before enrolment: 503 (`hive-not-enrolled`). No agent-channel client is built. |
| `src/enrolment/` | "Connect this hive" (C3.3, level connected): `EngineConsoleHost` (the console host plus `EnrolmentRoutes`: `GET /tenant-api/hive/enrolment`, `POST /tenant-api/hive/enrol` for the tenant role `admin`), `HiveEnrolmentClient` (the hive agent's internal API on 7210 with the console's projected service-account token, audience `pragmatic-hive-agent`), `EngineConsoleAddress` (the chart's `console.host` and `console.address`). The console never holds the hive key. |
| `src/intents/` | The platform's intents (C3.4, level connected): `PlatformIntentRoutes` (`GET /tenant-api/intents`, `POST /tenant-api/intents/:id/approve` and `/reject` for the tenant role `admin`; the approver is the session's realm subject, tenant realm and subject, never an email) over `HiveIntentsClient` (the agent's `IntentInternalLink` routes through `AgentApiTransport`, shared with `HiveEnrolmentClient`); `EnvironmentIntentEndpoint` (the console's own internal listener on 7211, `POST /internal/environment-intents` and `GET /internal/environments` (`ConsoleEnvironments`: its hive's environments, readiness and version, for the agent's report), only the agent's service account `PRAGMATIC_ENGINE_AGENT_SERVICE_ACCOUNT` by `AgentCallerCheck`'s TokenReview for audience `pragmatic-tenant-admin`), `EnvironmentIntentApplier` (create, update, delete and repair of an environment through the console's environment service, idempotent per intent id in `records_intent_environments`; versions must be the engine's `PRAGMATIC_ENGINE_VERSION`), `ConsoleCertificateRenewal` (the ingress-certificate rotation: re-mints the engine's self-signed certificate, an operator's is refused). The portal's `sections/approvals/` (`ApprovalsViewModel`, `IntentSentences`, the header badge of `ApprovalsSectionService`). |
| `src/bootstrap/` | The engine chart's bootstrap hook: `EngineSecretSet` (names and keys of every engine Secret, all `helm.sh/resource-policy: keep`), `EngineBootstrap` (creates the realm sign-in service's namespace, mints each absent Secret in the cluster, never replaces one, refreshes the copies), `OpenSslTlsMinter` (name-constrained CA + server certificate), `BootstrapCli` (names only, never values), `InitialOwnerSeeder` (the realm and its Owner from `pragmatic-owner-initial`, retried until the sign-in service answers). |
| `src/ingress-tls-copies.ts` | `IngressTlsCopies`: a chart-installed engine keeps the copies of its TLS Secret (the sign-in service's namespace, every environment's) equal to the source, every 10 minutes, so a renewed certificate reaches every Ingress. |
| `src/environments/hive-postgres-provisioner.ts` | `HivePostgresProvisioner`: an environment's role and database `env_<name>` on the hive's one Postgres, idempotent and retried, the password sent only as its SCRAM verifier (`ScramVerifier`) in a bind parameter with logging off; `Drop` on deletion. |
| `src/bin/pragmatic-tenant-admin-import.ts` | `TenantAdminImportBin`: imports a pre-A5 data root into the console database (`--force` to repeat). |
| `src/tenant-admin-server.ts` | `TenantAdminServer`: reads the environment, opens the database, composes the tenant plane (delivery, stores, services, host, health monitor, advert sender) and serves it with the tenant portal. |
| `src/tenant-admin-database.ts` | `TenantAdminDatabase`, `TenantAdminRegistry`: the console's own Postgres, one `records_<name>` table per registry. |
| `src/tenant-admin-import.ts` | `TenantAdminImport`: the pre-A5 data root files into the database (once; the files stay as the backup). |
| `src/console-delivery.ts` | `ConsoleDelivery`: the platform-delivered seed (tenant and hive) and verified images. |
| `src/console-owner-reset-follower.ts` | `ConsoleOwnerResetFollower`: ends an owner's sessions when the platform resets the owner. |
| `src/injected-idp-service.ts` | `InjectedIdpService`: connects to the IdP the operator provisioned (`PRAGMATIC_IDP_*`, Secret files); never launches one. |
| `src/unconfigured-idp-service.ts` | `UnconfiguredIdpService`: no IdP was injected (outside a provisioned pod). |
| `src/in-cluster-environment-reach.ts` | `InClusterEnvironmentReach`: reaches an environment by cluster DNS and its Owner secret through the API kubectl. |
| `src/tenant-api/seeded-tenant-directory.ts` | `SeededTenantDirectory`: a read-only directory of exactly the seeded tenant and its hives. |
| `src/tenant-api/http-rollout-client.ts` | `HttpRolloutClient`: adoptable versions, rollout status and adoption over the hive's agent channel. |
| `src/tenant-api/unconfigured-rollout-client.ts` | `UnconfiguredRolloutClient`: no rollout link yet; fails closed (503). |
| `src/configuration/console-configuration.ts` | `ConsoleConfiguration`: composes the configuration service (catalogue, label targets, watched applier, secret writer). |
| `src/configuration/release-descriptor-catalogue.ts` | `ReleaseDescriptorCatalogue`: descriptors from the mounted release set, then the signed adopted releases. |
| `src/configuration/label-configuration-targets.ts`, `configuration-readers.ts` | `LabelConfigurationTargets`: a component's Deployments by label, with the descriptor digest their image carries and whether that version reads its configuration at start (`ConfigurationReaders`, the first version of each component that does). |
| `src/configuration/kube-configuration-applier.ts`, `rollout-watch.ts` | The watched apply: ConfigMap and hash, wait for the roll, revert when it never readies. |
| `src/configuration/console-self-apply.ts`, `console-start-fallback.ts` | The console configuring itself: what ran before kept until the new console's Deployment has been ready for a while (then applied), put back by a start it refuses, a listener that does not bind, or no readiness by the deadline. |
| `src/configuration/configuration-preparer.ts` | At start, each applied configuration re-validated against the descriptors of the release the console runs: prepared beside the running one (`configuration.json.sha256-<hex>`, adopted as a version) or refused naming the settings; the status on the ConfigMap is what the platform installer waits for. Prepared again after every apply and revert, and every 10 minutes (`preparation-schedule.ts`), so an entry for a descriptor a target no longer runs goes once the platform rolled it. |
| `src/configuration/component-secret-writer.ts` | `ComponentSecretWriter`: secret values into `pragmatic-secrets-<component>` of one target. |
| `src/tenant-admin-component.ts` | `TenantAdminComponent`: the component descriptor (version = `package.json` version). |
| `src/release-components.ts` | `Components`: the descriptor source the image build reads (`pragmatic-component-descriptors --components dist/release-components.js`). |
| `tenant-portal/` | The tenant portal SPA (Mural, `pragmatic-app-shell`), built to `tenant-portal/dist`, the console's static root. |
| `closure.json` | What the image copies; `pragmatic-closure-check` keeps it, the Dockerfile and the code in step. |

Tests:

- `src/tests` (`npm test`): composition, import, the injected IdP, environment reach, the seeded directory, the tenant
  API routes the console mounts, configuration, the descriptor golden and its readers. Its support files are copies made
  at the split (`component-golden.ts`, `component-sources.ts` from pragmatic-server's component tests;
  `res-recorder.ts`, `tenant-test-sessions.ts`, with their twins in `src/tenant-plane/tests`).
- `tests/*.test.ts` (`npm test`): the release module's descriptor equals the pinned digest, one installed copy of TODL, todl-runtime and Mural, and the entry's closure carries none of the dev-box
  drivers.
- `tests/live/hive-postgres.sh` (hive-laptop WSL, `hive.cmd run --wsl <clone> -- bash tests/live/hive-postgres.sh`): the live
  provisioner tests (a throwaway pragmatic-postgres; the kill-between-role-and-database retry) and the openssl minter.
- `tests/image.test.sh <image>` (CI, after the bake): the runtime files are in the image and the entry stops on missing
  configuration, never on a missing module.
- `tenant-portal/src/**/tests` (`npm test` in `tenant-portal`): the portal's view models and services;
  `tenant-portal/tests` holds the Playwright spec (`npm run test:e2e`, against `fake-tenant-control-plane.ts`).

## Automation (agentic identities, Lane C3b)

The console runs app-host's automation model (C1) for service principals of **its own tenant's realm** (service
accounts the tenant's admin creates there, B1):

- **The bearer** (`src/tenant-plane/tenant-auth/tenant-service-bearer.ts`, `TenantServiceBearer`): an
  `authorization: Bearer` realm service access token, verified against the console tenant's realm only
  (`ConsoleTenantId`, resolved as the desktop bearer resolves it; never the realm a token's `iss` names): the issuer
  exactly, the realm's keys, audience `pragmatic-tenant-admin`, `typ` `at+jwt`, 60 s skew, `exp` ahead, a lifetime of at
  most 60 minutes, no `sid` / `azp: plexus` requirement, the verified `pragmatic_principal` `service` and `sub`
  `service:<azp>`. Only a bearer that claims to be a service token is verified at all (a person's desktop bearer never
  reads the realm); a realm that cannot be reached answers 503. The session it answers is transient: Subject
  `agent:<azp>`, marked a service principal, the console's tenant, kind `automation`, and **only the token's**
  `roles` / `app_roles`, no email (the audit names it `agent:<azp>`).
- **Never bridged** (`TenantSessionGate`, `TenantSessionRules`): an automation session gets the tenant, incarnation
  (`iat` >= the tenant record's `createdAt`) and host checks, but never `TenantRoleClaims.Bridged`, so neither the owner
  derivation nor its fail-open to owner (a tenant with no recorded owner) gives it a role (2026-11-25 design Q14). A
  person's session carrying the service mark is refused, and a request presenting a service token that is refused gets
  no session at all (never the cookie beside it).
- **The gate** (`TenantConsoleHostOptions.Automation`): `TenantAdminServer` always builds one
  `new AutomationGate(database.AutomationPolicies(), database.Approvals(), undefined, { Console, Links, Notifier })`
  (C1's SQL stores in the console database; the same instance whichever host, `TenantConsoleHost` or
  `EngineConsoleHost`, serves it; the options are Lane F's, below) and the host passes it to `AppHost` (which asserts
  the whole table a complete catalogue at construction, so an uncatalogued mutation refuses to boot). It decides every
  service principal's governed request: run, refuse-and-point (403 `automation_forbidden`, `reason` `ceiling` | `setting` | `disabled`), queue (202 with an approval) or redeem
  (`Pragmatic-Approval: <id>`, once; 409 `approval_conflict` otherwise). Human sessions never reach it.
- **The endpoint**: C1's `AutomationEndpoint` at `/tenant-api/automation` (`actions`, `policy`, `approvals[/:id]`,
  `approvals/:id/approve|refuse`), console `tenant`, resolver the tenant role `admin`. Its mutations
  (`tenant.automation.policy-set`, `approval-approve`, `approval-refuse`) are `None`: no service principal edits its own
  leash or resolves its own approval, whatever its roles.
- **The catalogue** (the whole composed table is pinned by `src/tests/composed-action-catalogue.test.ts`):
  `tenant.realm.grant` / `revoke` keep the `None` fallback, with variants keyed on the body's `role`
  (`EnvironmentGrantRoles`, the env server's exact role names): `grant-ordinary` / `revoke-ordinary` (Editor, Viewer,
  Maker) `Supervised`, `grant-privileged` / `revoke-privileged` (Owner, Admin) `None`; anything else is the fallback.
  A connected engine's `tenant.hive.enrol` and `tenant.intent.approve` / `reject` are `None`; the session plumbing
  (`tenant.session.logout`, `ws-ticket`) `Autonomous`; the desktop sign-in / sign-out `None`. `tenant.realm.set-config`
  marks `providerSettings` Sensitive (an approval's preview shows `[sensitive]`).
- **Handlers read the pre-read body**: the gate buffers a service principal's body to digest it, so the tenant API's
  handlers read through the `RequestContext` (its pre-read body, else the stream).
- **The portal** (tenant admin only; `TenantSectionService.RequiresTenantAdmin`, applied at boot by
  `TenantNavigationService.ApplyRoleVisibility`): **Agent approvals** (`tenant-portal/src/sections/agent-approvals/`,
  the queue with approve / refuse rows, a read-only detail, the one page that polls) and **Automation**
  (`tenant-portal/src/sections/automation/`, the kill switch persisted at once, settings <= ceiling, per-agent
  overrides, lifetimes). The existing **Approvals** section stays the platform's intents for this hive.

## Approval email, approval link and badge (agentic identities, Lane F2)

- **The link**: with a console host (`PRAGMATIC_TENANT_ADMIN_CONSOLE_HOST`) the gate gets
  `AutomationLinks('https://<console host>')` (`TenantAdminServer.ApprovalLinksOf`, the advert's `consoleUrl`), so the
  202 and every approval view carry `link` = `https://<console host>/?approval=<id>`. The link carries no authority:
  opening it needs the tenant admin's own sign-in, and approving is the existing approve route under that identity.
  Without a console host (outside a hive) there is no link (with email on, the startup line says the mails carry none).
- **Sign-in keeps it**: the OIDC sign-in admits `ReturnPaths: ['/']` (`TenantConsoleHost.ReturnPaths`, app-host's
  `ReturnPathPolicy`): a signed-out `/?approval=<id>` begins with `return=/?approval=<id>` (the portal's shell sends
  it), the path rides the flow state (never the authorize URL), and the callback lands back there; anything not a plain
  own-origin path lands on `/`.
- **The portal opens it**: `TenantBoot` hands the page query and path to the shell's boot; a tenant admin's deep link
  opens that agent approval's detail (`AgentApprovalsSectionService.OpenApprovalById`,
  `AgentApprovalDetailPageViewModel.ById`); an unknown id goes back to the list with a "not found" notice. Anyone else
  is ignored (no detail, no call to the automation surface). Either way the consumed `?approval=` is dropped from the
  address bar (`IPageHistory`), so a reload does not reopen it.
- **The badge**: the header's "N agent approvals" (tenant admin only; distinct from the platform's "N changes to
  approve") counts `GET /tenant-api/automation/approvals?status=pending`, every 30 s on the poll scheduler while the
  browser page is visible (`PageVisibilityService`), and at once after an approve or refuse; its click brings Agent
  approvals forward.
- **Email** (`src/tenant-admin-approval-mail.ts`, `TenantAdminApprovalMail`, read by `ReadConfig`): the descriptor's
  `approvalEmail` option, optional as a group:

  | Setting | Variable | Meaning |
  |---|---|---|
  | `smtpHost` | `PRAGMATIC_TENANT_ADMIN_SMTP_HOST` | the SMTP relay's host |
  | `smtpPort` | `PRAGMATIC_TENANT_ADMIN_SMTP_PORT` | its port (1-65535) |
  | `smtpTls` | `PRAGMATIC_TENANT_ADMIN_SMTP_TLS` | `implicit` or `starttls` (no plaintext) |
  | `smtpUser` | `PRAGMATIC_TENANT_ADMIN_SMTP_USER` | the AUTH user |
  | `smtpPassword` (secret) | `PRAGMATIC_TENANT_ADMIN_SMTP_PASSWORD_FILE` | the AUTH password, written to a file by the start step |
  | `smtpFrom` | `PRAGMATIC_TENANT_ADMIN_SMTP_FROM` | the from address |
  | `smtpCa` (secret, optional) | `PRAGMATIC_TENANT_ADMIN_SMTP_CA_FILE` | PEM of a private relay's CA (held as a secret so it arrives as a file) |
  | `notifyTo` | `PRAGMATIC_TENANT_ADMIN_APPROVAL_NOTIFY_TO` | the recipients: an explicit list, comma or whitespace separated, never derived from roles |

  None set: approval email is off and the console logs `approval email: off (no SMTP settings)` once; the badge and the
  Agent approvals page are the signal. Some but not all (the CA aside): the start is refused naming the missing
  settings (a self-applied configuration is put back). All set: pragmatic-mail's `SmtpSettings` and `RecipientList`
  (their refusals are start errors; none carries the password) and an `ApprovalMailNotifier` titled
  `Pragmatic tenant console (<tenant id>)` over `SmtpMailSender`. A new approval mails the recipients
  `Approval needed: <action>` with the agent, the times and the link, never the preview, method, path or body; an
  identical re-send mails nothing.
- **Email is best effort**: app-host sends after the 202 is written, never on its path; a failed send (an unreachable
  or refusing relay) is one `ApprovalNotifyError` line through the console's problem log (no password, no recipients),
  with no retry or outbox. The badge and the page stay the durable signal.
