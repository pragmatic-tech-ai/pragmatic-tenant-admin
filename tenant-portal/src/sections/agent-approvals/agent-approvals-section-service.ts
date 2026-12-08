import { RelayCommand, ServiceKey, type IServiceProvider } from '@pragmatic-tech-ai/mural/runtime'
import type { IDisposable } from '@pragmatic-tech-ai/todl-runtime'
import type { AgentApprovalDto } from '../../tenant-types.js'
import { DocumentPageVisibility, PageVisibilityService, type IPageVisibility } from '../../shell/page-visibility.js'
import { PollScheduling, TimerPollScheduler, type IPollScheduler } from '../../shell/poll-scheduler.js'
import { TenantSectionService } from '../../shell/tenant-section-service.js'
import type { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import { AgentApprovalDetailPageViewModel } from './agent-approval-detail-page-view-model.js'
import { AgentApprovalsPageViewModel } from './agent-approvals-page-view-model.js'

// The Agent approvals rail section (tenant role admin only): the requests an agent queued for a Supervised action, then
// one approval's detail. The tenant admin approves or refuses from the list; the list refreshes on the poll scheduler.
// Not the Approvals section (the platform's intents for this hive): these are this console's own agents' requests.
//
// It also opens one approval by id (the approval deep link `/?approval=<id>`), and carries the header's badge: how many
// agent approvals are pending ("N agent approvals", distinct from the Approvals section's "N changes to approve"),
// for a tenant admin only. The badge counts once it is started (the boot starts it for a tenant admin), then every
// BadgePollMs while the browser page is visible; a hidden page stops the poll, visible again counts at once and
// resumes, and discarding the section ends it. A resolve from the list recounts at once.
export class AgentApprovalsSectionService extends TenantSectionService
{
    public static readonly Key = new ServiceKey<AgentApprovalsSectionService>('AgentApprovalsSectionService')
    public static readonly BadgePollMs = 30000
    private static readonly PendingStatus = 'pending'
    private static readonly PendingCountProperty = 'PendingCount'
    private static readonly HasPendingProperty = 'HasPending'
    private static readonly PendingTextProperty = 'PendingText'
    private static readonly OneTemplate = '1 agent approval'
    private static readonly ManyTemplate = '{count} agent approvals'
    private static readonly CountToken = '{count}'
    private static readonly NoText = ''

    private readonly timers = new TimerPollScheduler()
    private readonly documentVisibility = new DocumentPageVisibility()
    private readonly openCommand: RelayCommand
    private root: AgentApprovalsPageViewModel | undefined
    private pending = 0
    private badgeStarted = false
    private badgeDisposed = false
    private badgeCounting = false
    // The latest count started: an older count landing after a newer one (a poll overtaken by a resolve) is dropped.
    private countGeneration = 0
    private badgePoll: IDisposable | undefined
    private visibilityWatch: IDisposable | undefined

    public constructor(provider: IServiceProvider)
    {
        super(provider)
        this.openCommand = new RelayCommand(() => this.ShowList())
    }

    public override get RequiresTenantAdmin(): boolean
    {
        return true
    }

    // The registered scheduler (tests), else the browser's timers.
    public get PollScheduler(): IPollScheduler
    {
        return this.Provider.get(PollScheduling.Key) ?? this.timers
    }

    // The registered page visibility (tests), else the browser document's.
    private get Visibility(): IPageVisibility
    {
        return this.Provider.get(PageVisibilityService.Key) ?? this.documentVisibility
    }

    // How many agent approvals are pending (0 until the badge has counted, and for anyone but a tenant admin).
    public get PendingCount(): number
    {
        return this.pending
    }

    public get HasPending(): boolean
    {
        return this.pending > 0
    }

    public get PendingText(): string
    {
        return AgentApprovalsSectionService.BadgeText(this.pending)
    }

    // Brings Agent approvals to the front on its list (the header badge's click).
    public get OpenCommand(): RelayCommand
    {
        return this.openCommand
    }

    // The badge's words for `count`: '' at none, "1 agent approval", "N agent approvals".
    public static BadgeText(count: number): string
    {
        const A = AgentApprovalsSectionService
        return count === 0 ? A.NoText : count === 1 ? A.OneTemplate : A.ManyTemplate.replace(A.CountToken, String(count))
    }

    // The header badge: the list of agent approvals, in front. An approval's detail on top (a deep link, say) goes back
    // to the list, so the badge always lands where every pending request is.
    public ShowList(): void
    {
        if (this.Current instanceof AgentApprovalDetailPageViewModel)
        {
            this.Back()
        }
        this.BringToFront()
    }

    public OpenApproval(approval: AgentApprovalDto): void
    {
        this.Present(AgentApprovalDetailPageViewModel.Of(this.Session, this, approval))
    }

    // Opens one approval by id over the list and brings the section forward (the approval deep link).
    public OpenApprovalById(id: string): void
    {
        this.PresentOverRoot(AgentApprovalDetailPageViewModel.ById(this.Session, this, id))
        this.BringToFront()
    }

    // The console does not know the approval `detail` was opened for: back to the list, which says so.
    public ApprovalNotFound(detail: AgentApprovalDetailPageViewModel): void
    {
        if (this.Current === detail)
        {
            this.Back()
        }
        this.root?.ShowNotFound()
    }

    // Starts the pending badge: counts now, then on the poll. Only for a tenant admin (anyone else never calls the
    // automation surface); idempotent.
    public StartPendingBadge(): void
    {
        if (this.badgeStarted || this.badgeDisposed || !this.Session.IsTenantAdmin)
        {
            return
        }
        this.badgeStarted = true
        this.visibilityWatch = this.Visibility.OnChange(() => this.OnVisibilityChanged())
        void this.BadgeTick()
    }

    // Recounts the pending approvals now (after a resolve). A failed read counts none; only the latest count started
    // lands.
    public async CountPending(): Promise<void>
    {
        const generation = ++this.countGeneration
        if (!this.Session.IsTenantAdmin)
        {
            this.SetPending(0)
            return
        }
        let count = 0
        try
        {
            count = (await this.Session.Client.Approvals(AgentApprovalsSectionService.PendingStatus)).length
        }
        catch
        {
            count = 0
        }
        if (generation === this.countGeneration)
        {
            this.SetPending(count)
        }
    }

    public override dispose(): void
    {
        this.badgeDisposed = true
        this.StopBadgePoll()
        this.visibilityWatch?.dispose()
        this.visibilityWatch = undefined
        super.dispose()
    }

    protected override CreateRoot(): TenantPageViewModel
    {
        this.root = new AgentApprovalsPageViewModel(this.Session, this)
        return this.root
    }

    private OnVisibilityChanged(): void
    {
        if (this.badgeDisposed)
        {
            return
        }
        if (!this.Visibility.IsVisible)
        {
            this.StopBadgePoll()
            return
        }
        if (this.badgePoll === undefined && !this.badgeCounting)
        {
            void this.BadgeTick()
        }
    }

    // Counts, then schedules the next count while the page is visible and the section not discarded.
    private async BadgeTick(): Promise<void>
    {
        this.badgePoll = undefined
        this.badgeCounting = true
        try
        {
            await this.CountPending()
        }
        finally
        {
            this.badgeCounting = false
        }
        if (this.badgeDisposed || !this.Visibility.IsVisible || this.badgePoll !== undefined)
        {
            return
        }
        this.badgePoll = this.PollScheduler.Schedule(AgentApprovalsSectionService.BadgePollMs, () => { void this.BadgeTick() })
    }

    private StopBadgePoll(): void
    {
        this.badgePoll?.dispose()
        this.badgePoll = undefined
    }

    private SetPending(count: number): void
    {
        const A = AgentApprovalsSectionService
        const before = this.pending
        if (before === count)
        {
            return
        }
        this.pending = count
        this.RaisePropertyChanged(A.PendingCountProperty, before, count)
        this.RaisePropertyChanged(A.HasPendingProperty, before > 0, count > 0)
        this.RaisePropertyChanged(A.PendingTextProperty, A.BadgeText(before), A.BadgeText(count))
    }
}
