import { ServiceKey, type IServiceProvider } from '@pragmatic-tech-ai/mural/runtime'
import type { AgentApprovalDto } from '../../tenant-types.js'
import { PollScheduling, TimerPollScheduler, type IPollScheduler } from '../../shell/poll-scheduler.js'
import { TenantSectionService } from '../../shell/tenant-section-service.js'
import type { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import { AgentApprovalDetailPageViewModel } from './agent-approval-detail-page-view-model.js'
import { AgentApprovalsPageViewModel } from './agent-approvals-page-view-model.js'

// The Agent approvals rail section (tenant role admin only): the requests an agent queued for a Supervised action, then
// one approval's detail. The tenant admin approves or refuses from the list; the list refreshes on the poll scheduler.
// Not the Approvals section (the platform's intents for this hive): these are this console's own agents' requests.
export class AgentApprovalsSectionService extends TenantSectionService
{
    public static readonly Key = new ServiceKey<AgentApprovalsSectionService>('AgentApprovalsSectionService')

    private readonly timers = new TimerPollScheduler()

    public constructor(provider: IServiceProvider)
    {
        super(provider)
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

    public OpenApproval(approval: AgentApprovalDto): void
    {
        this.Present(new AgentApprovalDetailPageViewModel(this.Session, this, approval))
    }

    protected override CreateRoot(): TenantPageViewModel
    {
        return new AgentApprovalsPageViewModel(this.Session, this)
    }
}
