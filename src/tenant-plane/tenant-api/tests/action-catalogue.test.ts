import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AutomationCeiling, RoleRef, RouteCatalogue, RouteRoleActionCatalogue, RouteTable } from '@pragmatic-tech-ai/pragmatic-app-host'
import type { CatalogueEntry } from '@pragmatic-tech-ai/pragmatic-app-host'
import { TenantRoles } from '../../tenant-auth/tenant-roles.js'
import { TenantApiEndpoint } from '../tenant-api-endpoint.js'
import { TenantConfigurationEndpoint } from '../tenant-configuration-endpoint.js'

/**
 * The tenant console's mutating routes — the main tenant API and the configuration repository — form a complete action
 * catalogue. Both endpoints register onto one live table, which is asserted over, so a tenant mutation added later with
 * no id/ceiling breaks the build. The endpoints are built with their optional graph and email-domain surfaces present
 * so every route is enumerated.
 */
class Fixture
{
    private static readonly GrantId = 'tenant.realm.grant'
    private static readonly CreateAccountId = 'tenant.realm.create-account'
    private static readonly PutSecretId = 'tenant.configuration.put-secret'
    private static readonly HiveTargetId = 'tenant.hive.target'

    public static get Grant(): string { return Fixture.GrantId }
    public static get CreateAccount(): string { return Fixture.CreateAccountId }
    public static get PutSecret(): string { return Fixture.PutSecretId }
    public static get HiveTarget(): string { return Fixture.HiveTargetId }

    public static Catalogue(): readonly CatalogueEntry[]
    {
        return RouteCatalogue.Of(Fixture.Table().All())
    }

    public static Table(): RouteTable
    {
        const table = new RouteTable()
        new TenantApiEndpoint({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never).Register(table)
        new TenantConfigurationEndpoint({} as never).Register(table)
        return table
    }
}

test('the tenant console route table is a complete action catalogue', () =>
{
    assert.doesNotThrow(() => RouteCatalogue.AssertComplete(Fixture.Table().All()))
})

test('the credential and Owner/operator-grant routes carry the None ceiling (the wall)', () =>
{
    const catalogue = Fixture.Catalogue()
    const ceilingOf = (actionId: string): AutomationCeiling | undefined => catalogue.find(entry => entry.ActionId === actionId)?.Ceiling
    assert.equal(ceilingOf(Fixture.Grant), AutomationCeiling.None)
    assert.equal(ceilingOf(Fixture.CreateAccount), AutomationCeiling.None)
    assert.equal(ceilingOf(Fixture.PutSecret), AutomationCeiling.None)
})

test('every catalogued action is reachable by an enumerated role', () =>
{
    assert.doesNotThrow(() => RouteRoleActionCatalogue.AssertComplete(Fixture.Table().All()))
})

test('the projection attributes a dual-gated action to both its tenant role and its application role', () =>
{
    const sets = RouteRoleActionCatalogue.Of(Fixture.Table().All()).All()
    const actionsOf = (role: RoleRef): readonly string[] => sets.find(set => set.Role.Equals(role))?.Actions ?? []
    assert.ok(actionsOf(RoleRef.TenantRole(TenantRoles.Admin)).includes(Fixture.HiveTarget))
    assert.ok(actionsOf(RoleRef.ApplicationRole(TenantRoles.EnvironmentAdmin)).includes(Fixture.HiveTarget))
})
