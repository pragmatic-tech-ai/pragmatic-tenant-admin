import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AutomationCeiling, RouteCatalogue, RouteRoleActionCatalogue, type CatalogueEntry, type Route } from '@pragmatic-tech-ai/pragmatic-app-host'
import { EngineConsoleHost } from '../enrolment/engine-console-host.js'
import { TenantConsoleHost } from '../tenant-plane/index.js'
import { ConsoleCompositionFixture } from './console-composition-fixture.js'

/**
 * The console's whole route table, as production composes it (TenantAdminServer.Compose), is a complete action
 * catalogue: the tenant API, the configuration repository, the session plumbing, the desktop surface and, on a connected
 * engine, the EngineConsoleHost's enrolment and platform-intent routes, and the automation endpoint's Bucket-2 controls.
 * (The grant/revoke variants are pinned in tenant-automation-wiring.test.ts.) The automation gate asserts this at boot, so a
 * mutation added anywhere in the composition without an id and a ceiling fails here first. The full id -> ceiling list is
 * pinned: a ceiling change is a reviewed change to this file.
 */
class Fixture
{
    public static readonly EnrolId = 'tenant.hive.enrol'
    public static readonly IntentApproveId = 'tenant.intent.approve'
    public static readonly IntentRejectId = 'tenant.intent.reject'
    /** The actions only a connected engine's console has. */
    public static readonly EngineOnly: ReadonlySet<string> = new Set([Fixture.EnrolId, Fixture.IntentApproveId, Fixture.IntentRejectId])
    /** Every catalogued action of a connected engine's console, with its reviewed ceiling, in route order. */
    public static readonly Expected: ReadonlyArray<readonly [string, AutomationCeiling]> = [
        ['tenant.session.logout', AutomationCeiling.Autonomous],
        ['tenant.session.ws-ticket', AutomationCeiling.Autonomous],
        ['tenant.hive.target', AutomationCeiling.Supervised],
        ['tenant.environment.create', AutomationCeiling.Supervised],
        ['tenant.environment.start', AutomationCeiling.Supervised],
        ['tenant.environment.stop', AutomationCeiling.Supervised],
        ['tenant.environment.restart', AutomationCeiling.Supervised],
        ['tenant.environment.delete', AutomationCeiling.Supervised],
        ['tenant.environment.maker-token', AutomationCeiling.None],
        ['tenant.environment.app-reader-grant', AutomationCeiling.None],
        ['tenant.realm.create-account', AutomationCeiling.None],
        ['tenant.realm.disable-account', AutomationCeiling.Supervised],
        ['tenant.realm.grant', AutomationCeiling.None],
        ['tenant.realm.revoke', AutomationCeiling.None],
        ['tenant.realm.issue-token', AutomationCeiling.None],
        ['tenant.realm.revoke-token', AutomationCeiling.Supervised],
        ['tenant.realm.set-security-model', AutomationCeiling.Supervised],
        ['tenant.realm.set-config', AutomationCeiling.Supervised],
        ['tenant.graphs.create', AutomationCeiling.Supervised],
        ['tenant.graphs.delete', AutomationCeiling.Supervised],
        ['tenant.graphs.promote', AutomationCeiling.Supervised],
        ['tenant.settings.set-email-domains', AutomationCeiling.Supervised],
        ['tenant.settings.verify-email-domain', AutomationCeiling.Supervised],
        ['tenant.configuration.save', AutomationCeiling.Supervised],
        ['tenant.configuration.apply', AutomationCeiling.Supervised],
        ['tenant.configuration.put-secret', AutomationCeiling.None],
        ['tenant.desktop.sign-in-begin', AutomationCeiling.None],
        ['tenant.desktop.sign-in-complete', AutomationCeiling.None],
        ['tenant.desktop.sign-out', AutomationCeiling.None],
        ['tenant.automation.policy-set', AutomationCeiling.None],
        ['tenant.automation.approval-approve', AutomationCeiling.None],
        ['tenant.automation.approval-refuse', AutomationCeiling.None],
        [Fixture.EnrolId, AutomationCeiling.None],
        [Fixture.IntentApproveId, AutomationCeiling.None],
        [Fixture.IntentRejectId, AutomationCeiling.None],
    ]
    public static readonly EnrolPath = '/tenant-api/hive/enrol'
    public static readonly ApprovePath = '/tenant-api/intents/:id/approve'
    public static readonly RejectPath = '/tenant-api/intents/:id/reject'
    public static readonly DesktopCatchAll = '/desktop/*'
    public static readonly Post = 'POST'

    /** The composed host's table and its catalogue, for a connected engine (`connected`) or any other console. */
    public static async Composed(connected: boolean): Promise<{ host: TenantConsoleHost; routes: readonly Route[]; catalogue: readonly CatalogueEntry[] }>
    {
        const fixture = new ConsoleCompositionFixture()
        try
        {
            const composition = await fixture.Compose(fixture.Env(connected))
            const routes = composition.host.Routes().All()
            await composition.host.Close()
            return { host: composition.host, routes, catalogue: RouteCatalogue.Of(routes) }
        }
        finally
        {
            fixture.Dispose()
        }
    }

    public static Pairs(catalogue: readonly CatalogueEntry[]): Array<readonly [string, AutomationCeiling]>
    {
        return catalogue.map(entry => [entry.ActionId, entry.Ceiling] as const)
    }
}

test('a connected engine composes the EngineConsoleHost, and its whole table is a complete catalogue', async () =>
{
    const { host, routes } = await Fixture.Composed(true)
    assert.ok(host instanceof EngineConsoleHost, 'the connected engine composes the EngineConsoleHost')
    assert.doesNotThrow(() => RouteCatalogue.AssertComplete(routes))
    assert.doesNotThrow(() => RouteRoleActionCatalogue.AssertComplete(routes))
})

test('the composed catalogue pins every action id and its ceiling', async () =>
{
    const { catalogue } = await Fixture.Composed(true)
    assert.deepEqual(Fixture.Pairs(catalogue.filter(entry => !entry.Variant)), Fixture.Expected)
})

test('enrolling the hive and resolving a platform intent are None: a service principal can never do either', async () =>
{
    const { catalogue } = await Fixture.Composed(true)
    const of = (pattern: string): CatalogueEntry | undefined => catalogue.find(entry => entry.Method === Fixture.Post && entry.Pattern === pattern)
    assert.deepEqual([of(Fixture.EnrolPath)?.ActionId, of(Fixture.EnrolPath)?.Ceiling], [Fixture.EnrolId, AutomationCeiling.None])
    assert.deepEqual([of(Fixture.ApprovePath)?.ActionId, of(Fixture.ApprovePath)?.Ceiling], [Fixture.IntentApproveId, AutomationCeiling.None])
    assert.deepEqual([of(Fixture.RejectPath)?.ActionId, of(Fixture.RejectPath)?.Ceiling], [Fixture.IntentRejectId, AutomationCeiling.None])
})

test('the desktop catch-all only answers 404/405, so it is a read, outside the catalogue', async () =>
{
    const { routes } = await Fixture.Composed(true)
    const catchAll = routes.filter(route => route.Definition.Pattern === Fixture.DesktopCatchAll)
    assert.ok(catchAll.length > 0)
    assert.ok(catchAll.every(route => route.Definition.Reads === true || !RouteCatalogue.Governs(route)))
})

test('any other console (no connected engine) is a complete catalogue too, without the engine routes', async () =>
{
    const { host, routes, catalogue } = await Fixture.Composed(false)
    assert.ok(!(host instanceof EngineConsoleHost))
    assert.doesNotThrow(() => RouteCatalogue.AssertComplete(routes))
    assert.doesNotThrow(() => RouteRoleActionCatalogue.AssertComplete(routes))
    assert.deepEqual(Fixture.Pairs(catalogue.filter(entry => !entry.Variant)), Fixture.Expected.filter(([id]) => !Fixture.EngineOnly.has(id)))
})
