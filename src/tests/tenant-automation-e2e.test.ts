import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AuditEntry } from '@pragmatic-tech-ai/pragmatic-app-host'
import type { IMailSender, MailMessage } from '@pragmatic-tech-ai/pragmatic-mail'
import { FakeOidcIdp, TlsTestRealm, type TlsTestRealmRoute } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc/testing'
import { TenantAdminEnv, TenantRoles, TenantServiceBearer, TenantSessionClaims, type TenantRecord } from '../tenant-plane/index.js'
import type { TenantAdminComposition } from '../tenant-admin-server.js'
import { ConsoleCompositionFixture } from './console-composition-fixture.js'

interface Reply
{
    status: number
    body: Record<string, unknown>
}

/**
 * The console tenant's realm (pragmatic-identity-source-oidc's TlsTestRealm on its private CA, signed by a FakeOidcIdp),
 * reached through the injected IdP connection exactly as production reaches it; it mints the tokens its client
 * credentials grant would issue a service account (B1), and a person's desktop token for Plexus.
 */
class TenantRealm
{
    public static readonly RealmsSegment = '/realms/'
    public static readonly DiscoverySuffix = '/.well-known/openid-configuration'
    public static readonly JwksPath = '/jwks'
    public static readonly AdminTokenFileName = 'idp-admin-token'
    public static readonly AdminToken = 'admin-token'
    public static readonly Audience = 'pragmatic-tenant-admin'
    public static readonly AccessTokenType = 'at+jwt'
    public static readonly PrincipalClaim = 'pragmatic_principal'
    public static readonly Service = 'service'
    public static readonly ServicePrefix = 'service:'
    private server: TlsTestRealm | undefined
    private idp: FakeOidcIdp | undefined

    public get Issuer(): string
    {
        return (this.server?.Origin ?? '') + TenantRealm.RealmsSegment + ConsoleCompositionFixture.TenantId
    }

    /** Starts the realm; answers the PRAGMATIC_IDP_* settings that point the console's injected IdP at it. */
    public async Start(dir: string): Promise<NodeJS.ProcessEnv>
    {
        const R = TenantRealm
        const routes = new Map<string, TlsTestRealmRoute>()
        const server = await TlsTestRealm.Start(routes)
        this.server = server
        const idp = await FakeOidcIdp.Create(this.Issuer)
        this.idp = idp
        routes.set(R.RealmsSegment + ConsoleCompositionFixture.TenantId + R.DiscoverySuffix, () => ({ issuer: this.Issuer, jwks_uri: server.Origin + R.JwksPath }))
        routes.set(R.JwksPath, () => idp.Jwks())
        const tokenFile = join(dir, R.AdminTokenFileName)
        writeFileSync(tokenFile, R.AdminToken)
        return {
            [TenantAdminEnv.IdpBrowserBaseUrl]: server.Origin,
            [TenantAdminEnv.IdpBaseUrl]: server.Origin,
            [TenantAdminEnv.IdpCaFile]: TlsTestRealm.CaFile,
            [TenantAdminEnv.IdpAdminTokenFile]: tokenFile,
        }
    }

    /** A service account's access token: `roles` are the tenant roles its realm role mappings resolve to. */
    public async Service(clientId: string, roles: readonly string[]): Promise<string>
    {
        const R = TenantRealm
        assert.ok(this.idp !== undefined)
        return await this.idp.MintIdToken({ sub: R.ServicePrefix + clientId, aud: R.Audience, azp: clientId, client_id: clientId, jti: clientId + '-' + String(Date.now()), [R.PrincipalClaim]: R.Service, roles: [...roles] }, { typ: R.AccessTokenType, expSecondsFromNow: 300 })
    }

    /** A person's desktop access token for Plexus (an admin, by the realm's roles). */
    public async Desktop(): Promise<string>
    {
        const R = TenantRealm
        assert.ok(this.idp !== undefined)
        return await this.idp.MintIdToken({ sub: ConsoleCompositionFixture.OwnerPrincipalId, aud: R.Audience, azp: 'plexus', client_id: 'plexus', sid: 'fam-1', email: ConsoleCompositionFixture.OwnerEmail, roles: [TenantRoles.Admin] }, { typ: R.AccessTokenType })
    }

    public async Stop(): Promise<void>
    {
        await this.server?.Stop()
    }
}

/**
 * The whole console, composed as production composes it (TenantAdminServer.Compose over pg-mem, the gate always wired,
 * the service bearer of the console tenant's realm) and listening on a loopback port; requests carry the tenant's host,
 * as a browser or the coordinator's pragmatic-act would.
 */
class Console
{
    public static readonly Loopback = '127.0.0.1'
    public static readonly ClientId = 'coordinator'
    public static readonly Agent = 'agent:coordinator'
    public static readonly Unmapped = 'unmapped'
    public static readonly ApprovalHeader = 'pragmatic-approval'
    public static readonly CookieName = 'pts_session='
    public static readonly EnvironmentsPath = '/tenant-api/environments'
    public static readonly EmailDomainsPath = '/tenant-api/settings/email-domains'
    public static readonly GrantsPath = '/tenant-api/environments/prod/admin/grants'
    public static readonly TokensPath = '/tenant-api/environments/prod/admin/tokens'
    public static readonly SecretPath = '/tenant-api/configuration/components/pragmatic-tenant-admin/secrets/s1'
    public static readonly EnrolPath = '/tenant-api/hive/enrol'
    public static readonly IntentApprovePath = '/tenant-api/intents/i1/approve'
    public static readonly PolicyPath = '/tenant-api/automation/policy'
    public static readonly ApprovalsPath = '/tenant-api/automation/approvals/'
    public static readonly ApprovalsListPath = '/tenant-api/automation/approvals'
    public static readonly ApproveSuffix = '/approve'
    public static readonly RefuseSuffix = '/refuse'
    public static readonly ProfilePath = '/tenant-api/profile'
    public static readonly EnvironmentCreateAction = 'tenant.environment.create'
    public static readonly EmailDomainsAction = 'tenant.settings.set-email-domains'
    public static readonly GrantOrdinaryAction = 'tenant.realm.grant-ordinary'
    public static readonly GrantPrivilegedAction = 'tenant.realm.grant-privileged'
    public static readonly GrantAction = 'tenant.realm.grant'
    public static readonly NewDomain = 'acme-corp.test'
    public static readonly AutomationForbidden = 'automation_forbidden'

    public readonly Realm = new TenantRealm()
    public readonly Fixture = new ConsoleCompositionFixture()
    /** What the composition logged. */
    public readonly Lines: string[] = []
    public Composition!: TenantAdminComposition
    private port = 0

    /** `env` adds settings (the approval email group); `mail` replaces the SMTP sender (an in-process sink). */
    public static async Start(tenant: TenantRecord = ConsoleCompositionFixture.Tenant(), env: (root: string) => NodeJS.ProcessEnv = () => ({}), mail?: IMailSender): Promise<Console>
    {
        const c = new Console()
        const idpEnv = await c.Realm.Start(c.Fixture.Root)
        c.Composition = await c.Fixture.Compose(c.Fixture.Env(true, { ...idpEnv, ...env(c.Fixture.Root) }), tenant, mail, line => c.Lines.push(line))
        await c.Composition.host.Listen(0, Console.Loopback)
        c.port = c.Composition.host.Address().port
        return c
    }

    public async Stop(): Promise<void>
    {
        await this.Composition.host.Close()
        await this.Realm.Stop()
        this.Fixture.Dispose()
    }

    /** The coordinator's bearer: realm role mappings to the tenant role admin, unless `roles` says otherwise. */
    public async Bearer(roles: readonly string[] = [TenantRoles.Admin], clientId: string = Console.ClientId): Promise<Record<string, string>>
    {
        return { authorization: 'Bearer ' + await this.Realm.Service(clientId, roles) }
    }

    /** The tenant owner's console cookie (a human admin by the bridge). */
    public async Cookie(): Promise<Record<string, string>>
    {
        const F = ConsoleCompositionFixture
        const issued = await this.Composition.plane.sessions.Store.Issue(F.OwnerPrincipalId, TenantSessionClaims.Of(F.TenantId, F.OwnerEmail))
        return { cookie: Console.CookieName + issued.Token }
    }

    public Send(method: string, path: string, headers: Record<string, string> = {}, json?: unknown): Promise<Reply>
    {
        const payload = json === undefined ? undefined : Buffer.from(JSON.stringify(json), 'utf8')
        const all: Record<string, string> = { host: ConsoleCompositionFixture.TenantHost, ...headers }
        if (payload !== undefined)
        {
            all['content-type'] = 'application/json'
            all['content-length'] = String(payload.length)
        }
        return new Promise((resolve, reject) =>
        {
            const req = request({ host: Console.Loopback, port: this.port, path, method, headers: all }, res =>
            {
                const chunks: Buffer[] = []
                res.on('data', (chunk: Buffer) => chunks.push(chunk))
                res.on('end', () =>
                {
                    const text = Buffer.concat(chunks).toString('utf8')
                    resolve({ status: res.statusCode ?? 0, body: text.length === 0 ? {} : JSON.parse(text) as Record<string, unknown> })
                })
                res.on('error', reject)
            })
            req.on('error', reject)
            if (payload !== undefined)
            {
                req.write(payload)
            }
            req.end()
        })
    }

    public async Policy(cookie: Record<string, string>): Promise<Record<string, unknown>>
    {
        const reply = await this.Send('GET', Console.PolicyPath, cookie)
        assert.equal(reply.status, 200)
        return reply.body
    }

    public async PutPolicy(cookie: Record<string, string>, policy: Record<string, unknown>): Promise<void>
    {
        const reply = await this.Send('PUT', Console.PolicyPath, cookie, policy)
        assert.equal(reply.status, 200, JSON.stringify(reply.body))
    }

    /** The console's audit, oldest first. */
    public async Audit(): Promise<readonly AuditEntry[]>
    {
        return [...await (await this.Composition.database.Audit()).Recent(200)].reverse()
    }

    public static ApprovalOf(reply: Reply): { id: string; status: string; action: string }
    {
        return reply.body.approval as { id: string; status: string; action: string }
    }
}

describe('tenant console automation (a service principal of the tenant realm, end to end)', () =>
{
    let c: Console
    const K = Console

    beforeEach(async () => { c = await Console.Start() })
    afterEach(async () => await c.Stop())

    it('the composed console always wires the gate and the console tenant realm\'s service bearer', () =>
    {
        assert.ok(c.Composition.host.Routes().All().some(route => route.Definition.Pattern === K.PolicyPath), 'the endpoint is mounted (only with a gate)')
        assert.ok(c.Composition.plane.gate.Services instanceof TenantServiceBearer)
    })

    it('scenario 1 — Supervised round trip: 202, idempotent re-send, the admin approves, the redeem executes once (its effect lands), a replay is 409 used; the audit reads agent -> admin email -> agent', async () =>
    {
        // The executed round trip runs on a Supervised action this composition can carry out on its own (the console's
        // email domains, in its database); environment create provisions against the realm and the cluster when it runs.
        const body = { domains: ['acme.test', K.NewDomain] }
        const queued = await c.Send('PUT', K.EmailDomainsPath, await c.Bearer(), body)
        assert.equal(queued.status, 202, JSON.stringify(queued.body))
        const approval = Console.ApprovalOf(queued)
        assert.deepEqual([approval.status, approval.action], ['pending', K.EmailDomainsAction])
        const again = await c.Send('PUT', K.EmailDomainsPath, await c.Bearer(), body)
        assert.equal(again.status, 202)
        assert.equal(Console.ApprovalOf(again).id, approval.id, 'an identical re-send is the same approval')

        const cookie = await c.Cookie()
        assert.ok(!JSON.stringify((await c.Send('GET', K.EmailDomainsPath, cookie)).body).includes(K.NewDomain), 'nothing ran while pending')
        const listed = await c.Send('GET', K.ApprovalsListPath + '?status=pending', cookie)
        assert.equal(listed.status, 200)
        assert.deepEqual((listed.body.approvals as Array<{ id: string }>).map(a => a.id), [approval.id])
        const approved = await c.Send('POST', K.ApprovalsPath + approval.id + K.ApproveSuffix, cookie)
        assert.equal(approved.status, 200, JSON.stringify(approved.body))
        assert.equal(approved.body.resolvedBy, ConsoleCompositionFixture.OwnerPrincipalId)

        const polled = await c.Send('GET', K.ApprovalsPath + approval.id, await c.Bearer())
        assert.equal(polled.body.status, 'approved', 'the agent polls its own approval')
        const redeemed = await c.Send('PUT', K.EmailDomainsPath, { ...await c.Bearer(), [K.ApprovalHeader]: approval.id }, body)
        assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body))
        assert.ok(JSON.stringify((await c.Send('GET', K.EmailDomainsPath, cookie)).body).includes(K.NewDomain), 'the approved action took effect')
        const replay = await c.Send('PUT', K.EmailDomainsPath, { ...await c.Bearer(), [K.ApprovalHeader]: approval.id }, body)
        assert.equal(replay.status, 409)
        assert.deepEqual([replay.body.error, replay.body.reason], ['approval_conflict', 'used'])

        const log = await c.Audit()
        const queuedEntries = log.filter(e => e.Target === K.EmailDomainsPath && e.Status === 202)
        const approveEntry = log.find(e => e.Target === K.ApprovalsPath + approval.id + K.ApproveSuffix)
        const executed = log.filter(e => e.Target === K.EmailDomainsPath && e.Status === 200)
        assert.equal(queuedEntries[0]?.Actor, K.Agent, 'queued as the agent (no email: the Subject)')
        assert.match(queuedEntries[0]?.Note ?? '', new RegExp('approval ' + approval.id + ' queued'))
        assert.equal(approveEntry?.Actor, ConsoleCompositionFixture.OwnerEmail, 'resolved as the admin (email)')
        assert.match(approveEntry?.Note ?? '', new RegExp('approval ' + approval.id + ' approved'))
        assert.equal(executed.length, 1, 'executed exactly once')
        assert.equal(executed[0]?.Actor, K.Agent, 'executed as the agent')
        assert.match(executed[0]?.Note ?? '', new RegExp('approved by ' + ConsoleCompositionFixture.OwnerPrincipalId + ', approval ' + approval.id))
        for (const entry of log)
        {
            assert.doesNotMatch(entry.Note ?? '', new RegExp(K.NewDomain + '|Bearer|eyJ'), 'no body or token in a note: ' + (entry.Note ?? ''))
        }
    })

    it('scenario 1b — POST /tenant-api/environments queues as tenant.environment.create (202), an identical re-send is the same approval, and nothing runs while it waits', async () =>
    {
        const body = { name: 'dev1', template: 'dev-blank', type: 'development' }
        const queued = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)
        assert.equal(queued.status, 202, JSON.stringify(queued.body))
        const approval = Console.ApprovalOf(queued)
        assert.deepEqual([approval.status, approval.action], ['pending', K.EnvironmentCreateAction])
        assert.equal(Console.ApprovalOf(await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)).id, approval.id)
        const listed = await c.Send('GET', K.EnvironmentsPath, await c.Cookie())
        assert.deepEqual(listed.body, [], 'no environment was created')
        const view = await c.Send('GET', K.ApprovalsPath + approval.id, await c.Cookie())
        assert.match(String(view.body.preview), /dev-blank/, 'the admin reviews the request it would run')
    })

    it('scenario 1c — a re-send with another body under the approval id is 409 digest and runs nothing; a refused approval never runs', async () =>
    {
        const body = { name: 'dev2', template: 'dev-blank', type: 'development' }
        const queued = Console.ApprovalOf(await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body))
        const cookie = await c.Cookie()
        assert.equal((await c.Send('POST', K.ApprovalsPath + queued.id + K.ApproveSuffix, cookie)).status, 200)
        const swapped = await c.Send('POST', K.EnvironmentsPath, { ...await c.Bearer(), [K.ApprovalHeader]: queued.id }, { ...body, name: 'other' })
        assert.equal(swapped.status, 409)
        assert.equal(swapped.body.reason, 'digest')

        const refusedBody = { name: 'dev3', template: 'dev-blank', type: 'development' }
        const second = Console.ApprovalOf(await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), refusedBody))
        assert.equal((await c.Send('POST', K.ApprovalsPath + second.id + K.RefuseSuffix, cookie, { reason: '' })).status, 400, 'a refusal needs a reason')
        const refused = await c.Send('POST', K.ApprovalsPath + second.id + K.RefuseSuffix, cookie, { reason: 'not now' })
        assert.equal(refused.status, 200)
        assert.equal(refused.body.status, 'refused')
        const redeem = await c.Send('POST', K.EnvironmentsPath, { ...await c.Bearer(), [K.ApprovalHeader]: second.id }, refusedBody)
        assert.equal(redeem.status, 409)
        assert.equal(redeem.body.reason, 'not_approved')
    })

    it('scenario 2 — grant: Viewer queues as grant-ordinary and runs after approval; Owner is refused as grant-privileged (ceiling); an unknown role refuses as the fallback', async () =>
    {
        const viewer = { subject: 'p2', role: 'Viewer' }
        const queued = await c.Send('POST', K.GrantsPath, await c.Bearer(), viewer)
        assert.equal(queued.status, 202, JSON.stringify(queued.body))
        const approval = Console.ApprovalOf(queued)
        assert.equal(approval.action, K.GrantOrdinaryAction)
        assert.equal((await c.Send('POST', K.ApprovalsPath + approval.id + K.ApproveSuffix, await c.Cookie())).status, 200)
        const redeemed = await c.Send('POST', K.GrantsPath, { ...await c.Bearer(), [K.ApprovalHeader]: approval.id }, viewer)
        // The approved grant ran: its handler answers this console has no environment `prod` (the identity admin is the
        // environment's; there is none in this composition), past the gate, under the approval.
        assert.equal(redeemed.status, 404, JSON.stringify(redeemed.body))
        const log = await c.Audit()
        assert.match(log.find(e => e.Target === K.GrantsPath && e.Status === redeemed.status)?.Note ?? '', new RegExp('approval ' + approval.id))

        const owner = await c.Send('POST', K.GrantsPath, await c.Bearer(), { subject: 'p2', role: 'Owner' })
        assert.equal(owner.status, 403)
        assert.deepEqual([owner.body.error, owner.body.action, owner.body.reason], [K.AutomationForbidden, K.GrantPrivilegedAction, 'ceiling'])

        for (const role of ['Superuser', 'Developer', 'viewer'])
        {
            const unknown = await c.Send('POST', K.GrantsPath, await c.Bearer(), { subject: 'p2', role })
            assert.equal(unknown.status, 403)
            assert.deepEqual([unknown.body.error, unknown.body.action, unknown.body.reason], [K.AutomationForbidden, K.GrantAction, 'ceiling'], role)
        }
    })

    it('scenario 3 — the None set: enrol, intent approve, put-secret and issue-token each refuse 403 automation_forbidden', async () =>
    {
        const bearer = await c.Bearer()
        for (const [method, path, body] of [
            ['POST', K.EnrolPath, { Code: 'X', Level: 'connected' }],
            ['POST', K.IntentApprovePath, { IntentDigest: 'd' }],
            ['PUT', K.SecretPath, { value: 'v', environment: 'prod' }],
            ['POST', K.TokensPath, { name: 't', scopes: [] }],
        ] as const)
        {
            const reply = await c.Send(method, path, bearer, body)
            assert.equal(reply.status, 403, path)
            assert.deepEqual([reply.body.error, reply.body.reason], [K.AutomationForbidden, 'ceiling'], path)
        }
    })

    it('scenario 4 — the leash: the service principal (holding admin) gets 403 on its own policy PUT, approve and refuse', async () =>
    {
        const bearer = await c.Bearer()
        const pending = Console.ApprovalOf(await c.Send('POST', K.EnvironmentsPath, bearer, { name: 'dev4', template: 'dev-blank', type: 'development' }))
        const put = await c.Send('PUT', K.PolicyPath, bearer, { schema: 1, enabled: true, settings: [] })
        const approve = await c.Send('POST', K.ApprovalsPath + pending.id + K.ApproveSuffix, bearer)
        const refuse = await c.Send('POST', K.ApprovalsPath + pending.id + K.RefuseSuffix, bearer, { reason: 'no' })
        for (const reply of [put, approve, refuse])
        {
            assert.equal(reply.status, 403)
            assert.equal(reply.body.error, K.AutomationForbidden)
        }
        const still = await c.Send('GET', K.ApprovalsPath + pending.id, bearer)
        assert.equal(still.body.status, 'pending', 'its own approval is untouched')
    })

    it('scenario 5 — the kill switch refuses (403 disabled) and back on restores; a per-principal None setting refuses (403 setting)', async () =>
    {
        const cookie = await c.Cookie()
        const body = { name: 'dev5', template: 'dev-blank', type: 'development' }
        const policy = await c.Policy(cookie)
        await c.PutPolicy(cookie, { ...policy, enabled: false })
        const disabled = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)
        assert.equal(disabled.status, 403)
        assert.equal(disabled.body.reason, 'disabled')
        await c.PutPolicy(cookie, { ...policy, enabled: true })
        assert.equal((await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)).status, 202)

        await c.PutPolicy(cookie, { ...policy, settings: [{ action: K.EnvironmentCreateAction, principal: K.ClientId, level: 'none' }] })
        const lowered = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), { ...body, name: 'dev6' })
        assert.equal(lowered.status, 403)
        assert.equal(lowered.body.reason, 'setting')
        const above = await c.Send('PUT', K.PolicyPath, cookie, { ...policy, settings: [{ action: K.EnvironmentCreateAction, principal: '*', level: 'autonomous' }] })
        assert.equal(above.status, 400, 'a setting above the ceiling is refused')
        assert.equal(above.body.error, 'invalid_policy')
    })

    it('scenario 5b — the policy document the portal sends (every field, the audit fields null) is accepted; one without them is refused', async () =>
    {
        const cookie = await c.Cookie()
        const document = { schema: 1, enabled: false, settings: [{ action: K.EnvironmentCreateAction, principal: '*', level: 'none' }], ticketLifetimeMs: 86400000, pendingLifetimeMs: 604800000, updatedBy: null, updatedAt: null }
        const saved = await c.Send('PUT', K.PolicyPath, cookie, document)
        assert.equal(saved.status, 200, JSON.stringify(saved.body))
        assert.equal(saved.body.enabled, false)
        assert.equal(saved.body.updatedBy, ConsoleCompositionFixture.OwnerPrincipalId)
        const { updatedBy: _by, updatedAt: _at, ...bare } = document
        const refused = await c.Send('PUT', K.PolicyPath, cookie, bare)
        assert.equal(refused.status, 400)
        assert.equal(refused.body.error, 'invalid_policy')
    })

    it('scenario 6 — role isolation: a desktop person token as the bearer is 401 on the tenant API', async () =>
    {
        const reply = await c.Send('POST', K.EnvironmentsPath, { authorization: 'Bearer ' + await c.Realm.Desktop() }, { name: 'dev7', template: 'dev-blank', type: 'development' })
        assert.equal(reply.status, 401)
        assert.equal((await c.Send('GET', K.ProfilePath, { authorization: 'Bearer ' + await c.Realm.Desktop() })).status, 401)
    })

    it('scenario 7 — humans unchanged: the admin\'s cookie on a Supervised route runs at once (no 202)', async () =>
    {
        const reply = await c.Send('PUT', K.EmailDomainsPath, await c.Cookie(), { domains: ['acme.test', K.NewDomain] })
        assert.equal(reply.status, 200, JSON.stringify(reply.body))
    })
})

describe('tenant console automation on a tenant with NO recorded owner', () =>
{
    let c: Console
    const K = Console

    beforeEach(async () => { c = await Console.Start(ConsoleCompositionFixture.Tenant(false)) })
    afterEach(async () => await c.Stop())

    it('scenario 6 — a service principal with no role mapping holds no admin (no bridge fail-open): 403 on an admin route and on the environments route', async () =>
    {
        const bearer = await c.Bearer([], K.Unmapped)
        const domains = await c.Send('PUT', K.EmailDomainsPath, bearer, { domains: ['acme.test'] })
        assert.equal(domains.status, 403)
        assert.notEqual(domains.body.error, K.AutomationForbidden, 'refused by role (no admin), before the gate')
        const env = await c.Send('POST', K.EnvironmentsPath, bearer, { name: 'dev8', template: 'dev-blank', type: 'development' })
        assert.equal(env.status, 403, 'no bridged environment-admin either')
        const profile = await c.Send('GET', K.ProfilePath, bearer)
        assert.equal(profile.status, 200, 'it is still a signed-in session of the tenant (reads)')
        // The person on the same unowned tenant still fails open to owner, exactly as before.
        const human = await c.Send('PUT', K.EmailDomainsPath, await c.Cookie(), { domains: ['acme.test'] })
        assert.equal(human.status, 200, JSON.stringify(human.body))
    })
})

/** The approval email group, every setting set, its password file written under `root`. */
class MailSettings
{
    public static readonly Password = 'smtp-pw-SENTINEL-9b1c'
    public static readonly PasswordFileName = 'smtp-password'
    public static readonly Recipients = ['owner@acme.test', 'ops@acme.test']
    public static readonly LinkBase = 'https://' + ConsoleCompositionFixture.ConsoleHost + '/?approval='
    public static readonly SettleMs = 2000
    public static readonly QuietMs = 250
    public static readonly StepMs = 10

    public static Env(root: string, port: number = 587): NodeJS.ProcessEnv
    {
        const file = join(root, MailSettings.PasswordFileName)
        writeFileSync(file, MailSettings.Password)
        return {
            [TenantAdminEnv.SmtpHost]: '127.0.0.1',
            [TenantAdminEnv.SmtpPort]: String(port),
            [TenantAdminEnv.SmtpTls]: 'starttls',
            [TenantAdminEnv.SmtpUser]: 'mailer',
            [TenantAdminEnv.SmtpPasswordFile]: file,
            [TenantAdminEnv.SmtpFrom]: 'Pragmatic <noreply@acme.test>',
            [TenantAdminEnv.ApprovalNotifyTo]: MailSettings.Recipients.join(', '),
        }
    }

    /** A loopback port nothing listens on (bound, then closed). */
    public static async ClosedPort(): Promise<number>
    {
        const server = createServer()
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const port = (server.address() as AddressInfo).port
        await new Promise<void>(resolve => server.close(() => resolve()))
        return port
    }

    /** Waits until `done` holds (or the settle window ends). */
    public static async Until(done: () => boolean, ms: number = MailSettings.SettleMs): Promise<void>
    {
        const end = Date.now() + ms
        while (!done() && Date.now() < end)
        {
            await new Promise(resolve => setTimeout(resolve, MailSettings.StepMs))
        }
    }
}

/** A relay that never answers: every send stays pending forever (a hung SMTP server). */
class HungSender implements IMailSender
{
    public Calls = 0

    public Send(): Promise<void>
    {
        this.Calls++
        return new Promise<void>(() => undefined)
    }
}

/** An in-process SMTP sink: records every mail the console would send. */
class MailSink implements IMailSender
{
    public readonly Sent: MailMessage[] = []

    public Send(message: MailMessage): Promise<void>
    {
        this.Sent.push(message)
        return Promise.resolve()
    }
}

describe('tenant console approval link and approval email (Lane F2)', () =>
{
    let c: Console | undefined
    const K = Console

    afterEach(async () =>
    {
        await c?.Stop()
        c = undefined
    })

    it('the 202 and the approval view carry the console link https://<consoleHost>/?approval=<id>', async () =>
    {
        c = await Console.Start()
        const queued = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), { name: 'dev9', template: 'dev-blank', type: 'development' })
        assert.equal(queued.status, 202, JSON.stringify(queued.body))
        const approval = queued.body.approval as { id: string; link?: string }
        assert.equal(approval.link, MailSettings.LinkBase + approval.id)
        const view = await c.Send('GET', K.ApprovalsPath + approval.id, await c.Cookie())
        assert.equal(view.body.link, MailSettings.LinkBase + approval.id)
    })

    it('with the SMTP group set, a queued approval mails the configured recipients once; an identical re-send mails nothing', async () =>
    {
        const sink = new MailSink()
        c = await Console.Start(ConsoleCompositionFixture.Tenant(), root => MailSettings.Env(root), sink)
        const body = { name: 'dev10', template: 'dev-blank', type: 'development' }
        const queued = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)
        assert.equal(queued.status, 202)
        await MailSettings.Until(() => sink.Sent.length > 0)
        assert.equal(sink.Sent.length, 1)
        assert.deepEqual(sink.Sent[0].To, MailSettings.Recipients)
        const again = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), body)
        assert.equal(Console.ApprovalOf(again).id, Console.ApprovalOf(queued).id)
        await MailSettings.Until(() => sink.Sent.length > 1, MailSettings.QuietMs)
        assert.equal(sink.Sent.length, 1, 'the re-send found the pending approval: no second mail')
    })

    it('without the SMTP group, nothing is mailed and the composition logs approval email off once', async () =>
    {
        const sink = new MailSink()
        c = await Console.Start(ConsoleCompositionFixture.Tenant(), () => ({}), sink)
        assert.deepEqual(c.Lines.filter(line => line.startsWith('approval email: ')), ['approval email: off (no SMTP settings)'])
        assert.equal((await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), { name: 'dev11', template: 'dev-blank', type: 'development' })).status, 202)
        await MailSettings.Until(() => sink.Sent.length > 0, MailSettings.QuietMs)
        assert.equal(sink.Sent.length, 0)
    })

    it('the mail round trip: exactly one mail to the configured recipients, "Approval needed: <action>", the link, and nothing of the request', async () =>
    {
        const sink = new MailSink()
        c = await Console.Start(ConsoleCompositionFixture.Tenant(), root => MailSettings.Env(root), sink)
        const sentinel = 'dev-sentinel-7f3a'
        const queued = await c.Send('POST', K.EnvironmentsPath, await c.Bearer(), { name: sentinel, template: 'dev-blank', type: 'development' })
        assert.equal(queued.status, 202)
        const approval = queued.body.approval as { id: string; link: string }
        await MailSettings.Until(() => sink.Sent.length > 0)
        await MailSettings.Until(() => sink.Sent.length > 1, MailSettings.QuietMs)
        assert.equal(sink.Sent.length, 1)
        const mail = sink.Sent[0]
        assert.deepEqual(mail.To, MailSettings.Recipients)
        assert.equal(mail.Subject, 'Approval needed: tenant.environment.create')
        assert.ok(mail.Text.includes('Open: ' + MailSettings.LinkBase + approval.id), mail.Text)
        assert.equal(approval.link, MailSettings.LinkBase + approval.id)
        assert.match(mail.Text, /Pragmatic tenant console \(acme\)/)
        assert.match(mail.Text, /coordinator/, 'the agent')
        for (const absent of [sentinel, 'dev-blank', 'development', 'preview', 'POST', '/api/', K.EnvironmentsPath, MailSettings.Password])
        {
            assert.ok(!mail.Text.includes(absent) && !mail.Subject.includes(absent), 'the mail carries no ' + absent)
        }
    })

    it('a relay that never answers: the 202 is not held for the mail (it arrives at once while the send hangs)', async () =>
    {
        const hung = new HungSender()
        c = await Console.Start(ConsoleCompositionFixture.Tenant(), root => MailSettings.Env(root), hung)
        const bearer = await c.Bearer()
        const started = Date.now()
        const queued = await c.Send('POST', K.EnvironmentsPath, bearer, { name: 'dev13', template: 'dev-blank', type: 'development' })
        const elapsed = Date.now() - started
        assert.equal(queued.status, 202)
        assert.ok(elapsed < 1000, 'the 202 came in ' + String(elapsed) + ' ms')
        await MailSettings.Until(() => hung.Calls > 0)
        assert.equal(hung.Calls, 1, 'the send was started, and is still hanging')
    })

    it('SMTP configured but unreachable: the 202 is still prompt; one log line names the failure, never the password', async () =>
    {
        const closed = await MailSettings.ClosedPort()
        const logged: string[] = []
        const original = console.error
        console.error = (...items: unknown[]): void => { logged.push(items.map(i => i instanceof Error ? i.name + ': ' + i.message : String(i)).join(' ')) }
        try
        {
            c = await Console.Start(ConsoleCompositionFixture.Tenant(), root => MailSettings.Env(root, closed))
            const bearer = await c.Bearer()
            const started = Date.now()
            const queued = await c.Send('POST', K.EnvironmentsPath, bearer, { name: 'dev12', template: 'dev-blank', type: 'development' })
            const elapsed = Date.now() - started
            assert.equal(queued.status, 202)
            assert.ok(elapsed < 1000, 'the 202 came in ' + String(elapsed) + ' ms')
            await MailSettings.Until(() => logged.some(line => line.includes('ApprovalNotifyError')), 15000)
            const failures = logged.filter(line => line.includes('ApprovalNotifyError'))
            assert.equal(failures.length, 1, logged.join(' | '))
            assert.ok(failures[0].includes(Console.ApprovalOf(queued).id), 'it names the approval')
            for (const line of logged)
            {
                assert.ok(!line.includes(MailSettings.Password), 'no password in: ' + line)
            }
        }
        finally
        {
            console.error = original
        }
    })
})
