import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    AutomationCeiling, AutomationGate, InMemoryApprovalRepository, InMemoryAutomationPolicyRepository, RouteCatalogue, SqlApprovalRepository,
    SqlAutomationPolicyRepository, type ActionProbe, type Route,
} from '@pragmatic-tech-ai/pragmatic-app-host'
import { PgSession } from '@pragmatic-tech-ai/pragmatic-realm-adapters'
import { SqlTestSessions } from '@pragmatic-tech-ai/pragmatic-realm-adapters/testing'
import { EnvironmentGrantRoles, TenantConsoleHost } from '../tenant-plane/index.js'
import { TenantAdminDatabase } from '../tenant-admin-database.js'
import { ConsoleCompositionFixture } from './console-composition-fixture.js'

/** The automation wiring of the composed console: the stores, the gate, the endpoint, the grant/revoke variants, redaction. */
class Wiring
{
    public static readonly AutomationPrefix = '/tenant-api/automation'
    public static readonly GrantsPattern = '/tenant-api/environments/:name/admin/grants'
    public static readonly ConfigPattern = '/tenant-api/environments/:name/admin/config'
    public static readonly GrantId = 'tenant.realm.grant'
    public static readonly RevokeId = 'tenant.realm.revoke'
    public static readonly GrantOrdinaryId = 'tenant.realm.grant-ordinary'
    public static readonly GrantPrivilegedId = 'tenant.realm.grant-privileged'
    public static readonly RevokeOrdinaryId = 'tenant.realm.revoke-ordinary'
    public static readonly RevokePrivilegedId = 'tenant.realm.revoke-privileged'
    public static readonly SetConfigId = 'tenant.realm.set-config'
    public static readonly ProviderSecret = 'idp-client-secret-value'
    public static readonly Post = 'POST'
    public static readonly Delete = 'DELETE'
    public static readonly Put = 'PUT'
    public static readonly Queued = 'queued'

    /** The composed console's routes (a connected engine: the whole table, the gate wired as production wires it). */
    public static async Routes(): Promise<{ host: TenantConsoleHost; routes: readonly Route[] }>
    {
        const fixture = new ConsoleCompositionFixture()
        try
        {
            const composition = await fixture.Compose(fixture.Env(true))
            const routes = composition.host.Routes().All()
            await composition.host.Close()
            return { host: composition.host, routes }
        }
        finally
        {
            fixture.Dispose()
        }
    }

    public static Route(routes: readonly Route[], method: string, pattern: string): Route
    {
        const route = routes.find(r => r.Definition.Method === method && r.Definition.Pattern === pattern)
        assert.ok(route !== undefined, method + ' ' + pattern)
        return route
    }

    public static Probe(body: Record<string, unknown> | undefined): ActionProbe
    {
        return { Params: new Map([['name', 'prod']]), Body: body }
    }
}

describe('the tenant console automation stores', () =>
{
    it('open over the console database, and opening them again is idempotent (migrations run once)', async () =>
    {
        const db = TenantAdminDatabase.Over(new PgSession(SqlTestSessions.MemPool()))
        const policies = await db.AutomationPolicies()
        const approvals = await db.Approvals()
        assert.ok(policies instanceof SqlAutomationPolicyRepository)
        assert.ok(approvals instanceof SqlApprovalRepository)
        assert.equal((await policies.Load()).Enabled, true, 'an empty policy: automation on, every action at its ceiling')
        assert.ok(await db.AutomationPolicies() instanceof SqlAutomationPolicyRepository)
        assert.ok(await db.Approvals() instanceof SqlApprovalRepository)
        assert.deepEqual(await (await db.Approvals()).List(undefined, new Date(), 10), [])
    })
})

describe('the composed console wires the automation gate and its endpoint', () =>
{
    it('the host carries the gate, and the table lists the Bucket-2 automation controls, all None, and stays complete', async () =>
    {
        const { host, routes } = await Wiring.Routes()
        assert.ok(host.Automation instanceof AutomationGate, 'the gate is always wired')
        assert.doesNotThrow(() => RouteCatalogue.AssertComplete(routes))
        const catalogue = RouteCatalogue.Of(routes)
        const ceilingOf = (id: string): AutomationCeiling | undefined => catalogue.find(e => e.ActionId === id)?.Ceiling
        assert.equal(ceilingOf('tenant.automation.policy-set'), AutomationCeiling.None)
        assert.equal(ceilingOf('tenant.automation.approval-approve'), AutomationCeiling.None)
        assert.equal(ceilingOf('tenant.automation.approval-refuse'), AutomationCeiling.None)
        assert.ok(routes.some(r => r.Definition.Pattern === Wiring.AutomationPrefix + '/policy'), 'the endpoint is under /tenant-api/automation')
        assert.ok(!routes.some(r => r.Definition.Pattern.startsWith('/api/automation')))
    })

    it('a host built without a gate (unit tests) has no automation routes', async () =>
    {
        const { host } = await Wiring.Routes()
        const bare = new TenantConsoleHost({ ...host.Options, Automation: undefined })
        assert.ok(!bare.Routes().All().some(r => r.Definition.Pattern.startsWith(Wiring.AutomationPrefix)))
    })
})

describe('tenant.realm.grant / revoke: role-discriminated variants', () =>
{
    it('the catalogue lists both fallbacks (None) and the four variants', async () =>
    {
        const { routes } = await Wiring.Routes()
        const pairs = RouteCatalogue.Of(routes).filter(e => e.Pattern === Wiring.GrantsPattern).map(e => [e.Method, e.ActionId, e.Ceiling, e.Variant])
        assert.deepEqual(pairs, [
            [Wiring.Post, Wiring.GrantId, AutomationCeiling.None, false],
            [Wiring.Post, Wiring.GrantOrdinaryId, AutomationCeiling.Supervised, true],
            [Wiring.Post, Wiring.GrantPrivilegedId, AutomationCeiling.None, true],
            [Wiring.Delete, Wiring.RevokeId, AutomationCeiling.None, false],
            [Wiring.Delete, Wiring.RevokeOrdinaryId, AutomationCeiling.Supervised, true],
            [Wiring.Delete, Wiring.RevokePrivilegedId, AutomationCeiling.None, true],
        ])
    })

    for (const [method, fallback, ordinary, privileged] of [
        [Wiring.Post, Wiring.GrantId, Wiring.GrantOrdinaryId, Wiring.GrantPrivilegedId],
        [Wiring.Delete, Wiring.RevokeId, Wiring.RevokeOrdinaryId, Wiring.RevokePrivilegedId],
    ] as const)
    {
        it(`${method} resolves every role class: ordinary (Supervised), privileged (None), anything else the None fallback`, async () =>
        {
            const { routes } = await Wiring.Routes()
            const route = Wiring.Route(routes, method, Wiring.GrantsPattern)
            const resolve = (body: Record<string, unknown> | undefined): [string | undefined, AutomationCeiling | undefined] =>
            {
                const r = RouteCatalogue.Resolve(route, Wiring.Probe(body))
                return [r.ActionId, r.Ceiling]
            }
            for (const role of ['Editor', 'Viewer', 'Maker'])
            {
                assert.deepEqual(resolve({ subject: 'p', role }), [ordinary, AutomationCeiling.Supervised], role)
            }
            for (const role of ['Owner', 'Admin'])
            {
                assert.deepEqual(resolve({ subject: 'p', role }), [privileged, AutomationCeiling.None], role)
            }
            for (const role of ['Developer', 'editor', 'VIEWER', 'owner', 'Root', '', ' Editor', 42, null, ['Editor'], { name: 'Editor' }])
            {
                assert.deepEqual(resolve({ subject: 'p', role }), [fallback, AutomationCeiling.None], JSON.stringify(role))
            }
            assert.deepEqual(resolve({ subject: 'p' }), [fallback, AutomationCeiling.None], 'no role')
            assert.deepEqual(resolve(undefined), [fallback, AutomationCeiling.None], 'no / non-object body')
        })
    }

    it('the vocabulary is the env server\'s exact role names; ordinary is an explicit allow-list', () =>
    {
        assert.deepEqual([...EnvironmentGrantRoles.Ordinary].sort(), ['Editor', 'Maker', 'Viewer'])
        assert.deepEqual([...EnvironmentGrantRoles.Privileged].sort(), ['Admin', 'Owner'])
        assert.equal(EnvironmentGrantRoles.IsOrdinary('Developer'), false, 'an engine-internal role is never ordinary')
        assert.equal(EnvironmentGrantRoles.IsOrdinary(undefined), false)
        assert.equal(EnvironmentGrantRoles.IsPrivileged('Owner'), true)
    })
})

describe('Sensitive bodies never reach an approval preview', () =>
{
    it('set-config marks providerSettings, so its queued approval shows [sensitive], never the IdP client secret', async () =>
    {
        const { routes } = await Wiring.Routes()
        const route = Wiring.Route(routes, Wiring.Put, Wiring.ConfigPattern)
        assert.deepEqual(route.Definition.Sensitive, ['providerSettings'])
        const gate = new AutomationGate(new InMemoryAutomationPolicyRepository(), new InMemoryApprovalRepository())
        const body = Buffer.from(JSON.stringify({ packId: 'oidc', delegationDepth: 'AuthnDirectory', providerSettings: { clientId: 'c', clientSecret: Wiring.ProviderSecret } }))
        const decision = await gate.Decide({ Route: route, Params: new Map([['name', 'prod']]), Method: Wiring.Put, Path: '/tenant-api/environments/prod/admin/config', Query: new URLSearchParams(), Body: body, Principal: 'coordinator', ApprovalId: undefined })
        assert.equal(String(decision.Kind), Wiring.Queued)
        const preview = 'Approval' in decision ? decision.Approval.Preview : ''
        assert.match(preview, /\[sensitive\]/)
        assert.doesNotMatch(preview, new RegExp(Wiring.ProviderSecret))
        assert.match(preview, /AuthnDirectory/, 'the rest of the body stays reviewable')
    })

    it('every other Supervised route carries no Sensitive mark (each judged; see the route comments)', async () =>
    {
        const { routes } = await Wiring.Routes()
        const marked = routes.filter(r => (r.Definition.Sensitive ?? []).length > 0).map(r => r.Definition.ActionId)
        assert.deepEqual(marked, [Wiring.SetConfigId])
    })
})
