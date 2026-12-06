import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ServiceProvider, type Visual } from '@pragmatic-tech-ai/mural/runtime'
import type { EditorShell } from '@pragmatic-tech-ai/mural/framework/shell/editor-shell.js'
import { NavigationService, type NavigationDestination } from '@pragmatic-tech-ai/mural/framework/shell/services/navigation-service.js'
import { app } from '../../app.mu.js'
import { TenantNavigationService } from '../tenant-navigation-service.js'
import { TenantSessionService } from '../tenant-session-service.js'
import { FakeTenantApi, TenantTestHost } from './tenant-test-fixtures.js'

// The compiled app's rail (this file's own process: the rail it changes is no other test's).
class Rail
{
    public static get Navigation(): TenantNavigationService
    {
        const navigation = ((app.Resources.Root as Visual) as EditorShell).Services.get(NavigationService.Key)
        assert.ok(navigation instanceof TenantNavigationService)
        return navigation
    }

    public static get Labels(): string[]
    {
        return Rail.Navigation.Items.ToArray().map(item => (item as NavigationDestination).Label)
    }
}

describe('the tenant-admin-only rail sections (Agent approvals, Automation)', () =>
{
    it('stay for a tenant admin, then are removed for anyone else (an environment admin); the platform Approvals stays', () =>
    {
        const all = ['Overview', 'Environments', 'Users & Access', 'Releases', 'Settings', 'Configuration', 'Connection status', 'Approvals', 'Agent approvals', 'Automation']
        Rail.Navigation.ApplyRoleVisibility(true)
        assert.deepEqual(Rail.Labels, all)
        Rail.Navigation.ApplyRoleVisibility(false)
        assert.deepEqual(Rail.Labels, all.filter(label => label !== 'Agent approvals' && label !== 'Automation'))
        Rail.Navigation.ApplyRoleVisibility(false)
        assert.equal(Rail.Labels.length, all.length - 2, 'idempotent')
    })
})

describe('TenantSessionService.IsTenantAdmin', () =>
{
    it('reads the tenant role admin from the session\'s roles claim', () =>
    {
        const admin = new TenantTestHost(new FakeTenantApi())
        assert.equal(admin.Session.IsTenantAdmin, true)
        const environmentAdmin = new TenantSessionService(new ServiceProvider())
        environmentAdmin.Initialize(new FakeTenantApi().AsClient(), TenantTestHost.SessionFor(TenantTestHost.Email, []), admin.Reloader)
        assert.equal(environmentAdmin.IsTenantAdmin, false)
        assert.equal(new TenantSessionService(new ServiceProvider()).IsTenantAdmin, false, 'not signed in')
    })
})
