import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, AutomationPolicyRejected } from '../../../tenant-api-client.js'
import type { AutomationActionDto } from '../../../tenant-types.js'
import { FakeTenantApi, Tick, TenantTestHost, type FakeDialogService } from '../../../shell/tests/tenant-test-fixtures.js'
import { AutomationLevels } from '../automation-levels.js'
import { AutomationPageViewModel } from '../automation-page-view-model.js'
import { AutomationSectionService } from '../automation-section-service.js'
import { KillSwitchConfirmDialogViewModel } from '../kill-switch-confirm-dialog-view-model.js'
import { LifetimeInputViewModel } from '../lifetime-input-view-model.js'

class Fixture
{
    public static readonly Actions: AutomationActionDto[] = [
        { action: 'tenant.environment.create', method: 'POST', pattern: '/tenant-api/environments', ceiling: 'supervised', level: 'supervised' },
        { action: 'tenant.realm.grant-privileged', method: 'POST', pattern: '/tenant-api/environments/:name/admin/grants', ceiling: 'none', level: 'none' },
        { action: 'tenant.session.ws-ticket', method: 'POST', pattern: '/tenant-api/ws-ticket', ceiling: 'autonomous', level: 'autonomous' },
    ]
    public static readonly Create = 'tenant.environment.create'
    public static readonly Grant = 'tenant.realm.grant-privileged'
    public static readonly Ticket = 'tenant.session.ws-ticket'
    public static readonly DayMs = 86400000

    public readonly Api = new FakeTenantApi()
    public readonly Host: TenantTestHost
    public readonly Dialogs: FakeDialogService
    public readonly Section: AutomationSectionService

    public constructor()
    {
        this.Api.ActionsList = Fixture.Actions.map(a => ({ ...a }))
        this.Host = new TenantTestHost(this.Api)
        this.Dialogs = this.Host.UseDialogs()
        this.Section = new AutomationSectionService(this.Host.Provider)
    }

    public get Page(): AutomationPageViewModel
    {
        return this.Host.Host.Content as AutomationPageViewModel
    }

    public async Load(): Promise<AutomationPageViewModel>
    {
        this.Section.OnActivated()
        await Tick.Settle()
        assert.ok(this.Page instanceof AutomationPageViewModel)
        return this.Page
    }

    public async ConfirmDialog(): Promise<void>
    {
        await Tick.Settle()
        assert.ok(this.Dialogs.Last instanceof KillSwitchConfirmDialogViewModel)
        ;(this.Dialogs.Last as KillSwitchConfirmDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
    }
}

describe('Automation section', () =>
{
    it('is for the tenant admin only (the rail hides it from anyone else)', () =>
    {
        assert.equal(new Fixture().Section.RequiresTenantAdmin, true)
    })

    it('groups the catalogue by area and shows each ceiling read-only', async () =>
    {
        const page = await new Fixture().Load()
        assert.deepEqual(page.Groups.ToArray().map(g => g.AreaLabel), ['environment', 'realm', 'session'])
        assert.equal(page.Row(Fixture.Create)?.CeilingLineLabel, 'Ceiling: Supervised')
        assert.equal(page.Row(Fixture.Create)?.MethodPatternLabel, 'POST /tenant-api/environments')
    })

    it('offers each action only the levels at or below its ceiling, plus Default', async () =>
    {
        const page = await new Fixture().Load()
        assert.deepEqual(page.Row(Fixture.Create)?.SettingOptions.ToArray().map(o => o.Value), ['', 'supervised', 'none'])
        assert.deepEqual(page.Row(Fixture.Grant)?.SettingOptions.ToArray().map(o => o.Value), [''])
        assert.deepEqual(page.Row(Fixture.Ticket)?.SettingOptions.ToArray().map(o => o.Value), ['', 'autonomous', 'supervised', 'none'])
        assert.deepEqual(AutomationLevels.PrincipalLevelOptions('supervised').map(o => o.Value), ['supervised', 'none'])
    })

    it('Default leaves the action out of the saved document; a chosen level is saved as its * setting', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.SavedPolicy, { schema: 1, enabled: true, settings: [], ticketLifetimeMs: Fixture.DayMs, pendingLifetimeMs: 7 * Fixture.DayMs, updatedBy: null, updatedAt: null })
        const row = page.Row(Fixture.Create)!
        row.SelectedSetting = row.SettingOptions.ToArray().find(o => o.Value === 'none')
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.SavedPolicy?.settings, [{ action: Fixture.Create, principal: '*', level: 'none' }])
        assert.equal(page.Row(Fixture.Create)?.StarLevel, 'none', 'reloaded with the saved setting')
    })

    it('round-trips a per-agent override: a stored one shows, an added one is saved, a removed one is dropped', async () =>
    {
        const fx = new Fixture()
        fx.Api.PolicyDoc = { ...fx.Api.PolicyDoc, settings: [{ action: Fixture.Create, principal: 'coordinator', level: 'none' }] }
        const page = await fx.Load()
        const row = page.Row(Fixture.Create)!
        assert.deepEqual(row.Overrides.ToArray().map(o => [o.Principal, o.Level]), [['coordinator', 'none']])
        const added = row.AddOverride('', 'supervised')
        added.Principal = 'agent-two'
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.SavedPolicy?.settings, [
            { action: Fixture.Create, principal: 'coordinator', level: 'none' },
            { action: Fixture.Create, principal: 'agent-two', level: 'supervised' },
        ])
        page.Row(Fixture.Create)!.Overrides.Get(0)!.RemoveCommand.Execute()
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.SavedPolicy?.settings, [{ action: Fixture.Create, principal: 'agent-two', level: 'supervised' }])
    })

    it('shows the loaded lifetimes, validates them to the console\'s ranges, and Save follows their validity', async () =>
    {
        const page = await new Fixture().Load()
        assert.deepEqual([page.TicketLifetime.Value, page.TicketLifetime.Unit], [1, LifetimeInputViewModel.Days])
        assert.deepEqual([page.PendingLifetime.Value, page.PendingLifetime.Unit], [7, LifetimeInputViewModel.Days])
        let raised = 0
        page.SaveCommand.AddCanExecuteChangedListener(() => { raised++ })
        assert.equal(page.SaveCommand.CanExecute(), true)
        page.TicketLifetime.Value = 8
        assert.equal(page.SaveCommand.CanExecute(), false, 'a ticket longer than 7 days')
        assert.ok(raised > 0, 'the Save button is told')
        page.TicketLifetime.Value = 4
        page.TicketLifetime.Unit = LifetimeInputViewModel.Minutes
        assert.equal(page.SaveCommand.CanExecute(), false, 'a ticket shorter than 5 minutes')
        page.TicketLifetime.ValueText = 'abc'
        assert.equal(page.SaveCommand.CanExecute(), false, 'not a number')
        page.TicketLifetime.ValueText = '5'
        page.PendingLifetime.Unit = LifetimeInputViewModel.Minutes
        page.PendingLifetime.Value = 59
        assert.equal(page.SaveCommand.CanExecute(), false, 'pending shorter than 1 hour')
        page.PendingLifetime.Unit = LifetimeInputViewModel.Days
        page.PendingLifetime.Value = 31
        assert.equal(page.SaveCommand.CanExecute(), false, 'pending longer than 30 days')
        page.PendingLifetime.Value = 30
        assert.equal(page.SaveCommand.CanExecute(), true)
    })

    it('turning the kill switch off asks first, then persists at once (enabled false, nothing else changed)', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        assert.deepEqual([page.Enabled, page.ToggleLabel], [true, 'Turn off'])
        page.ToggleEnabledCommand.Execute()
        await fx.ConfirmDialog()
        // The whole document as the console's strict parser takes it: the audit fields travel as null.
        assert.deepEqual(fx.Api.SavedPolicy, { schema: 1, enabled: false, settings: [], ticketLifetimeMs: Fixture.DayMs, pendingLifetimeMs: 7 * Fixture.DayMs, updatedBy: null, updatedAt: null })
        assert.deepEqual([page.Enabled, page.EnabledLabel, page.ToggleLabel], [false, 'Off', 'Turn on'])
    })

    it('turning it back on persists at once without asking', async () =>
    {
        const fx = new Fixture()
        fx.Api.PolicyDoc = { ...fx.Api.PolicyDoc, enabled: false }
        const page = await fx.Load()
        page.ToggleEnabledCommand.Execute()
        await Tick.Settle()
        assert.equal(fx.Dialogs.Shown.length, 0)
        assert.equal(fx.Api.SavedPolicy?.enabled, true)
        assert.equal(page.Enabled, true)
    })

    it('cancelling the kill-switch confirmation keeps automation on and saves nothing', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        page.ToggleEnabledCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as KillSwitchConfirmDialogViewModel).CancelCommand.Execute()
        await Tick.Settle()
        assert.equal(page.Enabled, true)
        assert.equal(fx.Api.SavedPolicy, undefined)
    })

    it('the kill switch is separate from Save: unsaved or out-of-range edits never block it, and are not sent with it', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        const row = page.Row(Fixture.Create)!
        row.SelectedSetting = row.SettingOptions.ToArray().find(o => o.Value === 'none')
        page.TicketLifetime.Value = 8
        assert.equal(page.SaveCommand.CanExecute(), false)
        page.ToggleEnabledCommand.Execute()
        await fx.ConfirmDialog()
        assert.equal(fx.Api.SavedPolicy?.enabled, false)
        assert.equal(fx.Api.SavedPolicy?.ticketLifetimeMs, Fixture.DayMs, 'the loaded lifetime, not the form value')
        assert.deepEqual(fx.Api.SavedPolicy?.settings, [], 'the unsaved setting is not sent')
    })

    it('toggling the kill switch keeps unsaved edits on the page (it re-reads only the policy, never rebuilds the rows)', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        const row = page.Row(Fixture.Create)!
        row.SelectedSetting = row.SettingOptions.ToArray().find(o => o.Value === 'none')
        page.TicketLifetime.Value = 2
        page.ToggleEnabledCommand.Execute()
        await fx.ConfirmDialog()
        assert.equal(page.Enabled, false)
        assert.equal(page.Row(Fixture.Create), row, 'the same row')
        assert.equal(row.StarLevel, 'none', 'the unsaved setting is still there')
        assert.equal(page.TicketLifetime.Value, 2, 'the unsaved lifetime is still there')
        assert.equal(page.FooterLabel, 'Last changed by owner@example.test at 2026-12-06 10:00 UTC', 'the footer follows the saved policy')
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual([fx.Api.SavedPolicy?.enabled, fx.Api.SavedPolicy?.settings, fx.Api.SavedPolicy?.ticketLifetimeMs], [false, [{ action: Fixture.Create, principal: '*', level: 'none' }], 2 * Fixture.DayMs])
    })

    it('a saved kill switch shows its new state even when the re-read after it fails', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        fx.Api.FailNext.set('AutomationPolicy', [new ApiError(503, 'The console is unavailable.')])
        page.ToggleEnabledCommand.Execute()
        await fx.ConfirmDialog()
        assert.equal(fx.Api.SavedPolicy?.enabled, false)
        assert.equal(page.Enabled, false)
        assert.equal(page.CommandErrorText, 'The console is unavailable.')
    })

    it('a failed kill-switch save leaves the switch as it was and says why', async () =>
    {
        const fx = new Fixture()
        fx.Api.FailOn.set('SaveAutomationPolicy', new ApiError(503, 'The console is unavailable.'))
        const page = await fx.Load()
        page.ToggleEnabledCommand.Execute()
        await fx.ConfirmDialog()
        assert.equal(page.Enabled, true)
        assert.equal(page.CommandErrorText, 'The console is unavailable.')
    })

    it('lists every problem of a rejected save, and clears them on the next accepted one', async () =>
    {
        const fx = new Fixture()
        fx.Api.FailOn.set('SaveAutomationPolicy', new AutomationPolicyRejected('rejected', ['level above ceiling: x', 'unknown action: y']))
        const page = await fx.Load()
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(page.Problems.ToArray(), ['level above ceiling: x', 'unknown action: y'])
        assert.equal(page.HasProblems, true)
        assert.equal(page.ProblemsText, 'level above ceiling: x\nunknown action: y')
        fx.Api.FailOn.delete('SaveAutomationPolicy')
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.equal(page.HasProblems, false)
    })

    it('names who changed the policy and when, and nothing for a policy never changed (null)', async () =>
    {
        const fx = new Fixture()
        const page = await fx.Load()
        assert.equal(page.FooterLabel, '')
        page.SaveCommand.Execute()
        await Tick.Settle()
        assert.equal(page.FooterLabel, 'Last changed by owner@example.test at 2026-12-06 10:00 UTC', 'the signed-in admin is named by email')
        fx.Api.PolicyDoc = { ...fx.Api.PolicyDoc, updatedBy: 'someone-else' }
        await page.Refresh()
        assert.equal(page.FooterLabel, 'Last changed by someone-else at 2026-12-06 10:00 UTC', 'another admin by their account id')
    })
})
