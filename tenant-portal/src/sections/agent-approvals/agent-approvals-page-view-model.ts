import { ObservableCollection, RelayCommand } from '@pragmatic-tech-ai/mural/runtime'
import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { ApiError, OptionViewModel } from '@pragmatic-tech-ai/pragmatic-app-shell'
import { Observable, type IDisposable } from '@pragmatic-tech-ai/todl-runtime'
import type { AgentApprovalDto } from '../../tenant-types.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { ShownPage, type IShownPage } from '../../shell/shown-page.js'
import { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'
import { UtcText } from '../../shell/utc-text.js'
import { ApproveAgentApprovalDialogViewModel } from './approve-agent-approval-dialog-view-model.js'
import { RefuseAgentApprovalDialogViewModel } from './refuse-agent-approval-dialog-view-model.js'
import type { AgentApprovalsSectionService } from './agent-approvals-section-service.js'

// One agent approval in the list: its action, the request it covers, when it was submitted and when it expires. Its
// Approve and Refuse are the page's row commands (enabled only while it is pending and no other resolve is running);
// the action opens its detail.
export class AgentApprovalRowViewModel extends Observable
{
    public static readonly PendingStatus = 'pending'
    private static readonly Space = ' '

    public constructor(
        public readonly Approval: AgentApprovalDto,
        private readonly openCommand: RelayCommand,
        private readonly approveCommand: RelayCommand,
        private readonly refuseCommand: RelayCommand)
    {
        super()
    }

    public get ActionLabel(): string
    {
        return this.Approval.action
    }

    public get MethodPathLabel(): string
    {
        return this.Approval.method + AgentApprovalRowViewModel.Space + this.Approval.path
    }

    public get SubmittedLabel(): string
    {
        return UtcText.DateTime(this.Approval.submittedAt)
    }

    public get ExpiresLabel(): string
    {
        return UtcText.DateTime(this.Approval.expiresAt)
    }

    public get StatusLabel(): string
    {
        return this.Approval.status
    }

    public get IsPending(): boolean
    {
        return AgentApprovalRowViewModel.IsPendingApproval(this.Approval)
    }

    public get OpenCommand(): RelayCommand
    {
        return this.openCommand
    }

    public get ApproveCommand(): RelayCommand
    {
        return this.approveCommand
    }

    public get RefuseCommand(): RelayCommand
    {
        return this.refuseCommand
    }

    public static IsPendingApproval(approval: AgentApprovalDto): boolean
    {
        return approval.status === AgentApprovalRowViewModel.PendingStatus
    }
}

// Agent approvals: the requests this console's agents queued for a Supervised action, pending first. A status filter
// narrows the list, which refreshes on the poll scheduler while it is on screen (the only page of the automation
// sections that polls). Approve (one click, confirmed) and Refuse (with a reason) are row commands; they resolve the
// approval and refresh the list. A 409 means it was already resolved or expired: the page refreshes and says so in a
// notice that stays (a poll does not clear it) until the admin acts again or changes the filter.
export class AgentApprovalsPageViewModel extends TenantPageViewModel implements IShownPage
{
    public static readonly PollIntervalMs = 5000
    /** What the list says when an approval link names an approval the console does not know. */
    public static readonly NotFoundMessage = 'That agent request was not found. It may have been removed, or the link is incomplete.'
    private static readonly AllValue = ''
    private static readonly AllLabel = 'All'
    private static readonly ApproveTitle = 'Approve agent request'
    private static readonly RefuseTitle = 'Refuse agent request'
    private static readonly AlreadyResolvedMessage = 'This request was already resolved or has expired.'
    private static readonly DialogsUnavailableMessage = 'Dialogs are not available yet. Try again once the page has finished loading.'
    private static readonly SelectedStatusProperty = 'SelectedStatus'
    private static readonly SelectedStatusOptionProperty = 'SelectedStatusOption'
    private static readonly NoticeTextProperty = 'NoticeText'
    private static readonly NoText = ''
    private static readonly FilterStatuses: readonly string[] = ['pending', 'approved', 'refused', 'used', 'expired']

    private readonly rows = new ObservableCollection<AgentApprovalRowViewModel>()
    private readonly statusOptions = new ObservableCollection<OptionViewModel<string>>()
    private selectedStatus = AgentApprovalsPageViewModel.AllValue
    private noticeText = AgentApprovalsPageViewModel.NoText
    private showing = false
    private pending: IDisposable | undefined

    public constructor(session: TenantSessionService, private readonly section: AgentApprovalsSectionService)
    {
        super(session)
        const P = AgentApprovalsPageViewModel
        this.statusOptions.Add(new OptionViewModel(P.AllValue, P.AllLabel))
        for (const status of P.FilterStatuses)
        {
            this.statusOptions.Add(new OptionViewModel(status, status))
        }
        ShownPage.Register(this)
    }

    public get Rows(): ObservableCollection<AgentApprovalRowViewModel>
    {
        return this.rows
    }

    public get StatusOptions(): ObservableCollection<OptionViewModel<string>>
    {
        return this.statusOptions
    }

    // The status filter; '' is All. Setting it reloads the list for that status.
    public get SelectedStatus(): string
    {
        return this.selectedStatus
    }

    public set SelectedStatus(value: string)
    {
        if (this.selectedStatus === value)
        {
            return
        }
        const P = AgentApprovalsPageViewModel
        const old = this.selectedStatus
        const oldOption = this.SelectedStatusOption
        this.selectedStatus = value
        this.RaisePropertyChanged(P.SelectedStatusProperty, old, value)
        this.RaisePropertyChanged(P.SelectedStatusOptionProperty, oldOption, this.SelectedStatusOption)
        this.SetNotice(P.NoText)
        void this.Refresh()
    }

    // The selected filter as an option, for the combo box (its value is the status, '' is All).
    public get SelectedStatusOption(): OptionViewModel<string> | undefined
    {
        return this.statusOptions.ToArray().find(option => option.Value === this.selectedStatus)
    }

    public set SelectedStatusOption(value: OptionViewModel<string> | undefined)
    {
        this.SelectedStatus = value?.Value ?? AgentApprovalsPageViewModel.AllValue
    }

    // What the last resolve found (the request was already resolved or has expired); '' when nothing to say.
    public get NoticeText(): string
    {
        return this.noticeText
    }

    // Says the approval a link named was not found (its detail went back here); stays until the admin acts.
    public ShowNotFound(): void
    {
        this.SetNotice(AgentApprovalsPageViewModel.NotFoundMessage)
    }

    // Polls while the page is on screen: the first poll is scheduled when it shows, each next one after the last landed.
    public OnShown(): void
    {
        if (this.showing)
        {
            return
        }
        this.showing = true
        this.SchedulePoll()
    }

    public OnHidden(): void
    {
        this.showing = false
        this.pending?.dispose()
        this.pending = undefined
    }

    protected override async LoadCore(): Promise<boolean>
    {
        const P = AgentApprovalsPageViewModel
        const generation = this.LoadGeneration
        const status = this.selectedStatus === P.AllValue ? undefined : this.selectedStatus
        const approvals = await this.Session.Client.Approvals(status)
        if (generation !== this.LoadGeneration)
        {
            return false
        }
        this.rows.Clear()
        this.ClearRowCommands()
        for (const approval of P.PendingFirst(approvals))
        {
            const pending = (): boolean => AgentApprovalRowViewModel.IsPendingApproval(approval)
            this.rows.Add(new AgentApprovalRowViewModel(approval,
                new RelayCommand(() => this.section.OpenApproval(approval)),
                this.RowMutatingCommand(AdminCapability.Settings, () => this.Approve(approval), pending),
                this.RowMutatingCommand(AdminCapability.Settings, () => this.Refuse(approval), pending)))
        }
        return this.rows.Count > 0
    }

    private static PendingFirst(approvals: readonly AgentApprovalDto[]): readonly AgentApprovalDto[]
    {
        const pending = approvals.filter(a => a.status === AgentApprovalRowViewModel.PendingStatus)
        const rest = approvals.filter(a => a.status !== AgentApprovalRowViewModel.PendingStatus)
        return [...pending, ...rest]
    }

    private async Approve(approval: AgentApprovalDto): Promise<void>
    {
        this.SetNotice(AgentApprovalsPageViewModel.NoText)
        const dialog = new ApproveAgentApprovalDialogViewModel(this.Session, this.RequireDialogs())
        if (await dialog.Open(AgentApprovalsPageViewModel.ApproveTitle) !== true)
        {
            return
        }
        await this.Resolve(() => this.Session.Client.ApproveApproval(approval.id))
    }

    private async Refuse(approval: AgentApprovalDto): Promise<void>
    {
        this.SetNotice(AgentApprovalsPageViewModel.NoText)
        const dialog = new RefuseAgentApprovalDialogViewModel(this.Session, this.RequireDialogs())
        const reason = await dialog.Open(AgentApprovalsPageViewModel.RefuseTitle)
        if (reason === undefined)
        {
            return
        }
        await this.Resolve(() => this.Session.Client.RefuseApproval(approval.id, reason))
    }

    // Resolves through the console and refreshes the list and the header's pending badge. A 409 (already resolved or
    // expired) refreshes them and says so in the notice; any other failure propagates to the command's guard.
    private async Resolve(action: () => Promise<void>): Promise<void>
    {
        try
        {
            await action()
        }
        catch (e)
        {
            if (e instanceof ApiError && e.Status === ApiError.ConflictStatus)
            {
                await this.Refresh()
                await this.section.CountPending()
                this.SetNotice(AgentApprovalsPageViewModel.AlreadyResolvedMessage)
                return
            }
            throw e
        }
        await this.Refresh()
        await this.section.CountPending()
    }

    private SetNotice(next: string): void
    {
        const old = this.noticeText
        if (old === next)
        {
            return
        }
        this.noticeText = next
        this.RaisePropertyChanged(AgentApprovalsPageViewModel.NoticeTextProperty, old, next)
    }

    private RequireDialogs(): DialogService
    {
        const dialogs = this.section.Dialogs
        if (dialogs === undefined)
        {
            throw new Error(AgentApprovalsPageViewModel.DialogsUnavailableMessage)
        }
        return dialogs
    }

    private SchedulePoll(): void
    {
        this.pending = this.section.PollScheduler.Schedule(AgentApprovalsPageViewModel.PollIntervalMs, () => { void this.PollTick() })
    }

    private async PollTick(): Promise<void>
    {
        this.pending = undefined
        if (!this.showing)
        {
            return
        }
        await this.Refresh()
        if (this.showing && this.pending === undefined)
        {
            this.SchedulePoll()
        }
    }
}
