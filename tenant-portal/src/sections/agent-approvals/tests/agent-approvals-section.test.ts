import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../../../tenant-api-client.js'
import type { AgentApprovalDto } from '../../../tenant-types.js'
import { PageState } from '../../../shell/tenant-page-view-model.js'
import type { IDisposable } from '@pragmatic-tech-ai/todl-runtime'
import { FakeTenantApi, Tick, TenantTestHost, TestRail, type FakeDialogService, type ManualPollScheduler } from '../../../shell/tests/tenant-test-fixtures.js'
import { PageVisibilityService, type IPageVisibility } from '../../../shell/page-visibility.js'
import { AgentApprovalDetailPageViewModel } from '../agent-approval-detail-page-view-model.js'
import { AgentApprovalsPageViewModel } from '../agent-approvals-page-view-model.js'
import { AgentApprovalsSectionService } from '../agent-approvals-section-service.js'
import { ApproveAgentApprovalDialogViewModel } from '../approve-agent-approval-dialog-view-model.js'
import { RefuseAgentApprovalDialogViewModel } from '../refuse-agent-approval-dialog-view-model.js'

class Fixture
{
    public readonly Api = new FakeTenantApi()
    public readonly Host: TenantTestHost
    public readonly Dialogs: FakeDialogService
    public readonly Polls: ManualPollScheduler
    public readonly Section: AgentApprovalsSectionService

    public constructor(approvals: AgentApprovalDto[] = [])
    {
        this.Api.ApprovalsList = approvals
        this.Host = new TenantTestHost(this.Api)
        this.Dialogs = this.Host.UseDialogs()
        this.Polls = this.Host.UsePolls()
        this.Section = new AgentApprovalsSectionService(this.Host.Provider)
    }

    public static Approval(id: string, status: string, extra: Partial<AgentApprovalDto> = {}): AgentApprovalDto
    {
        return { id, status, action: 'tenant.environment.create', method: 'POST', path: '/tenant-api/environments', preview: '{}', submittedAt: '2026-12-06T09:00:00.000Z', expiresAt: '2026-12-13T09:00:00.000Z', ...extra }
    }

    public get Content(): unknown
    {
        return this.Host.Host.Content
    }

    public async List(): Promise<AgentApprovalsPageViewModel>
    {
        this.Section.OnActivated()
        await Tick.Settle()
        assert.ok(this.Content instanceof AgentApprovalsPageViewModel)
        return this.Content
    }
}

describe('Agent approvals section', () =>
{
    it('is for the tenant admin only (the rail hides it from anyone else)', () =>
    {
        assert.equal(new Fixture().Section.RequiresTenantAdmin, true)
    })

    it('lists pending first, then the rest in the order the console answered', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'approved'), Fixture.Approval('a2', 'pending'), Fixture.Approval('a3', 'pending')])
        const list = await fx.List()
        assert.equal(list.State, PageState.Populated)
        assert.deepEqual(list.Rows.ToArray().map(r => r.Approval.id), ['a2', 'a3', 'a1'])
        assert.deepEqual(list.Rows.ToArray().map(r => r.IsPending), [true, true, false])
        assert.equal(list.Rows.Get(0)?.MethodPathLabel, 'POST /tenant-api/environments')
        assert.equal(list.Rows.Get(0)?.SubmittedLabel, '2026-12-06 09:00 UTC')
        assert.equal(list.Rows.Get(2)?.ApproveCommand.CanExecute(), false, 'a resolved row offers no Approve')
    })

    it('the status filter asks the console for that status', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'approved'), Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        assert.deepEqual(list.StatusOptions.ToArray().map(o => o.Value), ['', 'pending', 'approved', 'refused', 'used', 'expired'])
        list.SelectedStatus = 'approved'
        await Tick.Settle()
        assert.deepEqual(fx.Api.ApprovalsStatuses, [undefined, 'approved'])
        assert.deepEqual(list.Rows.ToArray().map(r => r.Approval.id), ['a1'])
    })

    it('opens a read-only detail with the redacted preview, then its resolution', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'refused', { preview: '{"providerSettings":"[sensitive]"}', resolvedBy: 'owner-1', resolvedAt: '2026-12-06T10:00:00.000Z', reason: 'not now' })])
        const list = await fx.List()
        list.Rows.Get(0)!.OpenCommand.Execute()
        await Tick.Settle()
        const detail = fx.Content
        assert.ok(detail instanceof AgentApprovalDetailPageViewModel)
        assert.equal(detail.Preview, '{"providerSettings":"[sensitive]"}')
        assert.deepEqual([detail.IsResolved, detail.ResolvedByLabel, detail.ReasonLabel, detail.HasReason], [true, 'owner-1', 'not now', true])
        const mine = new Fixture([Fixture.Approval('a3', 'approved', { resolvedBy: TenantTestHost.Subject, resolvedAt: '2026-12-06T10:00:00.000Z' })])
        const own = await mine.List()
        own.Rows.Get(0)!.OpenCommand.Execute()
        await Tick.Settle()
        assert.equal((mine.Content as AgentApprovalDetailPageViewModel).ResolvedByLabel, TenantTestHost.Email, 'the signed-in admin is named by email')
        assert.deepEqual([detail.IsPending, detail.ShowsDecision], [false, false], 'a resolved approval offers no decision')
    })

    it('approve is a row command: it confirms, approves and refreshes the list', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        const before = fx.Api.Count('Approvals')
        list.Rows.Get(0)!.ApproveCommand.Execute()
        await Tick.Settle()
        assert.ok(fx.Dialogs.Last instanceof ApproveAgentApprovalDialogViewModel)
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Approved, ['a2'])
        assert.ok(fx.Api.Count('Approvals') > before, 'the list refreshed')
        assert.equal(list.Rows.Get(0)?.IsPending, false)
    })

    it('cancelling the approve confirmation approves nothing', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        list.Rows.Get(0)!.ApproveCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).CancelCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Approved, [])
    })

    it('refuse needs a reason of 1-500 characters and sends it trimmed', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        list.Rows.Get(0)!.RefuseCommand.Execute()
        await Tick.Settle()
        const dialog = fx.Dialogs.Last
        assert.ok(dialog instanceof RefuseAgentApprovalDialogViewModel)
        assert.equal(dialog.ConfirmCommand.CanExecute(), false, 'empty')
        dialog.Reason = '    '
        assert.equal(dialog.ConfirmCommand.CanExecute(), false, 'blank')
        dialog.Reason = 'x'.repeat(501)
        assert.equal(dialog.ConfirmCommand.CanExecute(), false, '501 characters')
        dialog.Reason = 'x'.repeat(500)
        assert.equal(dialog.ConfirmCommand.CanExecute(), true, '500 characters')
        dialog.Reason = '  not now  '
        dialog.ConfirmCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Refused, [['a2', 'not now']])
    })

    it('a 409 says the request was already resolved or expired, and refreshes the list', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'pending')])
        fx.Api.FailOn.set('ApproveApproval', new ApiError(ApiError.ConflictStatus, 'approval_not_pending', 'approval_not_pending'))
        const list = await fx.List()
        const before = fx.Api.Count('Approvals')
        list.Rows.Get(0)!.ApproveCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
        assert.match(list.NoticeText, /already resolved or has expired/)
        assert.ok(fx.Api.Count('Approvals') > before, 'the list refreshed after the conflict')
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.match(list.NoticeText, /already resolved or has expired/, 'a poll keeps the notice')
        list.SelectedStatus = 'approved'
        await Tick.Settle()
        assert.equal(list.NoticeText, '', 'the admin moving on clears it')
    })

    it('while one row resolves, every row Approve and Refuse are disabled and told so', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending'), Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        const other = list.Rows.Get(1)!
        let told = 0
        other.ApproveCommand.AddCanExecuteChangedListener(() => { told++ })
        assert.equal(other.ApproveCommand.CanExecute(), true)
        list.Rows.Get(0)!.ApproveCommand.Execute()
        await Tick.Settle()
        assert.ok(fx.Dialogs.Last instanceof ApproveAgentApprovalDialogViewModel)
        assert.equal(other.ApproveCommand.CanExecute(), false)
        assert.equal(other.RefuseCommand.CanExecute(), false)
        assert.ok(told > 0, 'the row button re-evaluates')
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).CancelCommand.Execute()
        await Tick.Settle()
        assert.equal(other.ApproveCommand.CanExecute(), true)
    })

    it('no approvals -> Empty; a 403 -> Denied', async () =>
    {
        const fx = new Fixture()
        assert.equal((await fx.List()).State, PageState.Empty)
        const denied = new Fixture()
        denied.Api.FailOn.set('Approvals', new ApiError(ApiError.ForbiddenStatus, 'Forbidden'))
        assert.equal((await denied.List()).State, PageState.Denied)
    })

    it('polls only while shown: a poll reloads the list and schedules the next; leaving the section stops it', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const list = await fx.List()
        assert.equal(fx.Polls.Pending, 1, 'one poll scheduled once shown')
        assert.equal(fx.Polls.LastDelayMs, AgentApprovalsPageViewModel.PollIntervalMs)
        fx.Api.ApprovalsList.push(Fixture.Approval('a2', 'pending'))
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.deepEqual(list.Rows.ToArray().map(r => r.Approval.id), ['a1', 'a2'])
        assert.equal(fx.Polls.Pending, 1, 'the next poll is scheduled')
        list.OnHidden()
        assert.equal(fx.Polls.Pending, 0, 'hidden: no poll')
        const reads = fx.Api.Count('Approvals')
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.equal(fx.Api.Count('Approvals'), reads)
    })

    it('the detail page does not poll', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a2', 'pending')])
        const list = await fx.List()
        list.Rows.Get(0)!.OpenCommand.Execute()
        await Tick.Settle()
        assert.equal(fx.Polls.Pending, 0, 'the list stopped polling under the detail, and the detail schedules none')
    })
})

/** A page whose visibility a test flips by hand. */
class ManualPageVisibility implements IPageVisibility
{
    private visible = true
    private readonly listeners = new Set<() => void>()

    public get IsVisible(): boolean
    {
        return this.visible
    }

    public get Listeners(): number
    {
        return this.listeners.size
    }

    public OnChange(listener: () => void): IDisposable
    {
        this.listeners.add(listener)
        return { dispose: () => { this.listeners.delete(listener) } }
    }

    public Set(visible: boolean): void
    {
        this.visible = visible
        for (const listener of [...this.listeners])
        {
            listener()
        }
    }
}

describe('Agent approvals: open by id (the approval deep link)', () =>
{
    it('OpenApprovalById presents the detail over the list and brings the section forward; the detail reads the approval by id', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending', { preview: '{"name":"dev1"}' }), Fixture.Approval('a2', 'approved')])
        const rail = new TestRail(fx.Host.Provider)
        fx.Host.Provider.registerInstance(AgentApprovalsSectionService.Key, fx.Section)
        rail.Add(AgentApprovalsSectionService.Key)
        fx.Section.OpenApprovalById('a1')
        await Tick.Settle()
        assert.equal(rail.Navigation.ActiveService, fx.Section, 'brought to the front')
        const detail = fx.Content
        assert.ok(detail instanceof AgentApprovalDetailPageViewModel)
        assert.equal(detail.State, PageState.Populated)
        assert.deepEqual([detail.ActionLabel, detail.StatusLabel, detail.Preview], ['tenant.environment.create', 'pending', '{"name":"dev1"}'])
        assert.deepEqual(fx.Api.Calls.filter(c => c[0] === 'Approval'), [['Approval', 'a1']])
        detail.BackCommand.Execute()
        await Tick.Settle()
        assert.ok(fx.Content instanceof AgentApprovalsPageViewModel, 'Back lands on the list under it')
    })

    it('the id-only detail raises its labels once the approval lands (nothing shows before)', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const detail = AgentApprovalDetailPageViewModel.ById(fx.Host.Session, fx.Section, 'a1')
        assert.deepEqual([detail.ActionLabel, detail.Preview, detail.SubmittedLabel, detail.IsResolved, detail.HasApproval], ['', '', '', false, false])
        const raised: string[] = []
        for (const property of ['ActionLabel', 'StatusLabel', 'Preview', 'SubmittedLabel', 'ExpiresLabel'])
        {
            detail.PropertyChanged(property).subscribe(() => raised.push(property))
        }
        await detail.Refresh()
        assert.deepEqual(raised, ['ActionLabel', 'StatusLabel', 'Preview', 'SubmittedLabel', 'ExpiresLabel'])
        assert.equal(detail.ActionLabel, 'tenant.environment.create')
        assert.equal(detail.HasApproval, true)
    })

    it('a detail opened from a row keeps showing its approval while a re-read fails', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending', { preview: '{"name":"dev1"}' })])
        const list = await fx.List()
        fx.Api.FailOn.set('Approval', new ApiError(500, 'boom'))
        list.Rows.Get(0)!.OpenCommand.Execute()
        await Tick.Settle()
        const detail = fx.Content as AgentApprovalDetailPageViewModel
        assert.equal(detail.State, PageState.Error)
        assert.deepEqual([detail.HasApproval, detail.Preview], [true, '{"name":"dev1"}'])
    })

    it('an id that does not exist lands on the list with a not-found notice, not a blank page', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        fx.Section.OpenApprovalById('nope')
        await Tick.Settle()
        const list = fx.Content
        assert.ok(list instanceof AgentApprovalsPageViewModel)
        assert.equal(list.NoticeText, AgentApprovalsPageViewModel.NotFoundMessage)
        assert.match(list.NoticeText, /not found/)
        assert.deepEqual(list.Rows.ToArray().map(r => r.Approval.id), ['a1'])
    })

    it('another failure reading the approval stays on the detail as an error (it is not a not-found)', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        fx.Api.FailOn.set('Approval', new ApiError(500, 'boom'))
        fx.Section.OpenApprovalById('a1')
        await Tick.Settle()
        assert.ok(fx.Content instanceof AgentApprovalDetailPageViewModel)
        assert.equal((fx.Content as AgentApprovalDetailPageViewModel).State, PageState.Error)
    })
})

describe('Agent approvals: resolving from the detail (where the approval link lands)', () =>
{
    const OpenLinked = async (fx: Fixture, id: string): Promise<AgentApprovalDetailPageViewModel> =>
    {
        fx.Section.OpenApprovalById(id)
        await Tick.Settle()
        assert.ok(fx.Content instanceof AgentApprovalDetailPageViewModel)
        return fx.Content
    }

    it('a pending approval offers Approve: it confirms, approves, re-reads the approval and recounts the badge', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.equal(fx.Section.PendingCount, 1)
        const detail = await OpenLinked(fx, 'a1')
        assert.deepEqual([detail.IsPending, detail.ShowsDecision, detail.ApproveCommand.CanExecute()], [true, true, true])
        detail.ApproveCommand.Execute()
        await Tick.Settle()
        assert.ok(fx.Dialogs.Last instanceof ApproveAgentApprovalDialogViewModel)
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Approved, ['a1'])
        assert.deepEqual([detail.StatusLabel, detail.IsPending, detail.ShowsDecision], ['approved', false, false], 'the re-read shows the resolution')
        assert.equal(detail.ApproveCommand.CanExecute(), false)
        assert.equal(fx.Section.PendingCount, 0, 'the badge recounted')
        assert.equal(fx.Content, detail, 'it stays on the detail')
    })

    it('cancelling the confirmation on the detail approves nothing', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const detail = await OpenLinked(fx, 'a1')
        detail.ApproveCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).CancelCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Approved, [])
        assert.equal(detail.IsPending, true)
    })

    it('Refuse on the detail sends the trimmed reason', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const detail = await OpenLinked(fx, 'a1')
        detail.RefuseCommand.Execute()
        await Tick.Settle()
        const dialog = fx.Dialogs.Last
        assert.ok(dialog instanceof RefuseAgentApprovalDialogViewModel)
        dialog.Reason = '  not now  '
        dialog.ConfirmCommand.Execute()
        await Tick.Settle()
        assert.deepEqual(fx.Api.Refused, [['a1', 'not now']])
    })

    it('a 409 on the detail says it was already resolved or expired and re-reads it', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        fx.Api.FailOn.set('ApproveApproval', new ApiError(ApiError.ConflictStatus, 'approval_not_pending', 'approval_not_pending'))
        const detail = await OpenLinked(fx, 'a1')
        const reads = fx.Api.Count('Approval')
        detail.ApproveCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
        assert.match(detail.NoticeText, /already resolved or has expired/)
        assert.ok(fx.Api.Count('Approval') > reads, 'the approval was re-read')
    })

    it('the header badge from a detail goes back to the list', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const rail = new TestRail(fx.Host.Provider)
        fx.Host.Provider.registerInstance(AgentApprovalsSectionService.Key, fx.Section)
        rail.Add(AgentApprovalsSectionService.Key)
        await OpenLinked(fx, 'a1')
        fx.Section.OpenCommand.Execute()
        await Tick.Settle()
        assert.ok(fx.Content instanceof AgentApprovalsPageViewModel, 'the list, where every pending request is')
        assert.equal(rail.Navigation.ActiveService, fx.Section)
    })
})

describe('Agent approvals: the pending badge (tenant admin only)', () =>
{
    const Badge = (fx: Fixture): ManualPageVisibility =>
    {
        const visibility = new ManualPageVisibility()
        fx.Host.Provider.registerInstance(PageVisibilityService.Key, visibility)
        return visibility
    }

    it('counts only pending approvals, says "N agent approvals", and polls every 30 s', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending'), Fixture.Approval('a2', 'approved'), Fixture.Approval('a3', 'pending'), Fixture.Approval('a4', 'expired')])
        Badge(fx)
        assert.deepEqual([fx.Section.PendingCount, fx.Section.HasPending, fx.Section.PendingText], [0, false, ''], 'nothing before it starts')
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.deepEqual([fx.Section.PendingCount, fx.Section.HasPending, fx.Section.PendingText], [2, true, '2 agent approvals'])
        assert.deepEqual(fx.Api.ApprovalsStatuses, ['pending'], 'it asks the console for pending only')
        assert.equal(fx.Polls.Pending, 1)
        assert.equal(fx.Polls.LastDelayMs, AgentApprovalsSectionService.BadgePollMs)
        assert.equal(AgentApprovalsSectionService.BadgePollMs, 30000)
        fx.Api.ApprovalsList[0].status = 'refused'
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.deepEqual([fx.Section.PendingCount, fx.Section.PendingText], [1, '1 agent approval'], 'one poll after a refusal')
        fx.Api.ApprovalsList[2].status = 'expired'
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.deepEqual([fx.Section.PendingCount, fx.Section.HasPending, fx.Section.PendingText], [0, false, ''], 'one poll after an expiry')
        assert.equal(fx.Polls.Pending, 1, 'it keeps polling')
    })

    it('raises PendingCount, HasPending and PendingText when the count changes', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        const raised: string[] = []
        for (const property of ['PendingCount', 'HasPending', 'PendingText'])
        {
            fx.Section.PropertyChanged(property).subscribe(() => raised.push(property))
        }
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.deepEqual(raised, ['PendingCount', 'HasPending', 'PendingText'])
    })

    it('a non-admin gets no badge and never calls the automation surface', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        fx.Host.Session.Initialize(fx.Api.AsClient(), TenantTestHost.SessionFor(TenantTestHost.Email, []), fx.Host.Reloader)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.deepEqual([fx.Section.PendingCount, fx.Section.HasPending], [0, false])
        assert.equal(fx.Api.Count('Approvals'), 0)
        assert.equal(fx.Polls.Pending, 0)
    })

    it('starting twice polls once', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        fx.Section.StartPendingBadge()
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.equal(fx.Api.Count('Approvals'), 1)
        assert.equal(fx.Polls.Pending, 1)
    })

    it('a hidden page stops the poll; visible again counts at once and resumes', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const visibility = Badge(fx)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        visibility.Set(false)
        assert.equal(fx.Polls.Pending, 0, 'hidden: no poll')
        const reads = fx.Api.Count('Approvals')
        fx.Api.ApprovalsList.push(Fixture.Approval('a2', 'pending'))
        visibility.Set(true)
        await Tick.Settle()
        assert.equal(fx.Api.Count('Approvals'), reads + 1)
        assert.equal(fx.Section.PendingCount, 2)
        assert.equal(fx.Polls.Pending, 1, 'resumed')
    })

    it('a hidden page when a poll lands schedules no next one', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const visibility = Badge(fx)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        fx.Polls.RunDue()
        visibility.Set(false)
        await Tick.Settle()
        assert.equal(fx.Polls.Pending, 0)
    })

    it('discarding the section stops the poll and the visibility watch', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        const visibility = Badge(fx)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.equal(visibility.Listeners, 1)
        fx.Section.dispose()
        assert.equal(fx.Polls.Pending, 0)
        assert.equal(visibility.Listeners, 0)
    })

    it('a failed count clears the badge, and the poll goes on', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.equal(fx.Section.PendingCount, 1)
        fx.Api.FailOn.set('Approvals', new ApiError(ApiError.ForbiddenStatus, 'Forbidden'))
        fx.Polls.RunDue()
        await Tick.Settle()
        assert.equal(fx.Section.PendingCount, 0)
        assert.equal(fx.Polls.Pending, 1)
    })

    it('approving from the list recounts the badge at once', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        assert.equal(fx.Section.PendingCount, 1)
        const list = await fx.List()
        list.Rows.Get(0)!.ApproveCommand.Execute()
        await Tick.Settle()
        ;(fx.Dialogs.Last as ApproveAgentApprovalDialogViewModel).ConfirmCommand.Execute()
        await Tick.Settle()
        assert.deepEqual([fx.Section.PendingCount, fx.Section.HasPending], [0, false])
    })

    it('a poll overtaken by a resolve never puts back the older count', async () =>
    {
        const fx = new Fixture([Fixture.Approval('a1', 'pending')])
        Badge(fx)
        const api = fx.Api as unknown as { Approvals: (status?: string) => Promise<AgentApprovalDto[]> }
        const real = api.Approvals.bind(fx.Api)
        let release: (value: AgentApprovalDto[]) => void = () => undefined
        api.Approvals = () => new Promise<AgentApprovalDto[]>(resolve => { release = resolve })
        fx.Section.StartPendingBadge()
        await Tick.Settle()
        api.Approvals = real
        fx.Api.ApprovalsList[0].status = 'approved'
        await fx.Section.CountPending()
        assert.equal(fx.Section.PendingCount, 0)
        release([Fixture.Approval('a1', 'pending')])
        await Tick.Settle()
        assert.equal(fx.Section.PendingCount, 0, 'the slow poll landed late and was dropped')
    })

    it('the badge click brings Agent approvals to the front', () =>
    {
        const fx = new Fixture()
        const rail = new TestRail(fx.Host.Provider)
        fx.Host.Provider.registerInstance(AgentApprovalsSectionService.Key, fx.Section)
        rail.Add(AgentApprovalsSectionService.Key)
        fx.Section.OpenCommand.Execute()
        assert.equal(rail.Navigation.ActiveService, fx.Section)
    })

    it('the intent badge keeps its own words: the two badges stay distinct', () =>
    {
        assert.notEqual(AgentApprovalsSectionService.BadgeText(2), '2 changes to approve')
        assert.equal(AgentApprovalsSectionService.BadgeText(2), '2 agent approvals')
        assert.equal(AgentApprovalsSectionService.BadgeText(1), '1 agent approval')
        assert.equal(AgentApprovalsSectionService.BadgeText(0), '')
    })
})
