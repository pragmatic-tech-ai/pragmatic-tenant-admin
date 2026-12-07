# pragmatic-tenant-admin

The tenant admin console (`pragmatic-tenant-admind`, image `ghcr.io/pragmatic-tech-ai/pragmatic-tenant-admin`): the
console that ships into a client hive. It serves the tenant portal (`tenant-portal/`), the tenant API over its own
Postgres database, and orchestrates its own hive's environments through the Kubernetes API with the pod's service
account. Its sign-in goes to the tenant's realm sign-in service (pragmatic-tenant-idp), which the platform provisioned.

Split out of pragmatic-server (seed commit `chore: seed from pragmatic-server@2a2e8138`); image name, port, environment
variables, wire paths and component descriptor are unchanged. The compiled entry moved from
`dist-tenant-admin/admin/control-plane/bin/` to `dist/bin/` (the image's `ENTRYPOINT`); a Kubernetes manifest that
still sets the old path as the container command fails to start this image. The console's tenant plane (tenant API and sign-in,
environments, configuration, records, the environment seed and its data) is vendored in `src/tenant-plane/`: C5.3
folded the former transitional package `@pragmatic-tech-ai/pragmatic-tenant-plane` back into this repository, which no
longer depends on it.

## Configuration

The console reads `PRAGMATIC_TENANT_ADMIN_*` (port, bind, data root, database URL file, portal folder, external
scheme/port, ingress TLS, rollout link, ...), the platform's `PRAGMATIC_IDP_*` injection and the delivered seed; the
component descriptor (`src/tenant-admin-component.ts`, golden in `src/tests/fixtures`) lists every setting with its
source and description. At start the mounted `pragmatic-config-pragmatic-tenant-admin` is laid over those variables
(`ComponentStartConfiguration`); one it cannot start with exits 78, after putting back what the console ran before when
it was the console's own apply (`src/configuration/console-start-fallback.ts`).

Approval email (agentic identities, Lane F) is the descriptor's optional `approvalEmail` group
(`PRAGMATIC_TENANT_ADMIN_SMTP_HOST` / `_PORT` / `_TLS` / `_USER` / `_PASSWORD_FILE` / `_FROM`, optional `_SMTP_CA_FILE`,
and the recipients `PRAGMATIC_TENANT_ADMIN_APPROVAL_NOTIFY_TO`): none set is off, a partial group refuses the start, and
email is best effort (the portal's "N agent approvals" badge and Agent approvals page stay the signal). Each approval
carries the link `https://<console host>/?approval=<id>`, which survives sign-in and opens that approval for a tenant
admin. See ARCHITECTURE.md, "Approval email, approval link and badge".

The console configures every hive component it finds by label (`src/configuration/`): descriptors from the mounted set
of the release it runs (`PRAGMATIC_TENANT_ADMIN_DESCRIPTORS_DIR`, default `/etc/pragmatic/descriptors`) and, with release
keys mounted (`PRAGMATIC_TENANT_ADMIN_RELEASE_KEYS_DIR`), from the adopted releases `PRAGMATIC_TENANT_ADMIN_RELEASES` in
the release registry; applies are watched (120 s) and reverted when the new pods never become ready; secret values go
into the component's own Secret on the chosen target.

## Development

Packages come from GitHub Packages (`@pragmatic-tech-ai` scope; `.npmrc` and `tenant-portal/.npmrc` read the token from
`NODE_AUTH_TOKEN`).

    npm ci
    npm run build
    npm test
    npm run typecheck
    npx pragmatic-closure-check
    cd tenant-portal && npm ci && npm test && npm run typecheck && npm run build

The image is built from `Dockerfile` with `docker-bake.hcl` in two steps (the header of either file shows the commands).
CI and the image release (tag `v<version>`, equal to `package.json`'s version) run pragmatic-shared's reusable container
workflows. The build files are rendered by `pragmatic-container-template` (`@pragmatic-tech-ai/pragmatic-release-toolkit`):

    npx pragmatic-container-template render --app pragmatic-tenant-admin --entry src/bin/pragmatic-tenant-admind.ts --ui tenant-portal --out .
