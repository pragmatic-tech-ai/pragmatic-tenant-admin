import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../../../tenant-api-client.js'
import type { AgentApprovalDto } from '../../../tenant-types.js'
import { PageState } from '../../../shell/tenant-page-view-model.js'
import { FakeTenantApi, Tick, TenantTestHost, type FakeDialogService, type ManualPollScheduler } from '../../../shell/tests/tenant-test-fixtures.js'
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
        assert.equal('ApproveCommand' in detail, false, 'the detail is read-only')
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
