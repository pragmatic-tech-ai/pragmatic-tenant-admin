import type { RelayCommand } from '@pragmatic-tech-ai/mural/runtime'
import type { AgentApprovalDto } from '../../tenant-types.js'
import { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'
import { UtcText } from '../../shell/utc-text.js'
import type { AgentApprovalsSectionService } from './agent-approvals-section-service.js'

// One agent approval's detail, read-only: the action, the request it covers, the preview (redacted by the server), the
// lifetimes and, once resolved, who resolved it, when and the refusal reason. Approve and Refuse live on the list rows.
// Loading re-reads the approval, so a just-resolved one shows its resolution.
export class AgentApprovalDetailPageViewModel extends TenantPageViewModel
{
    private static readonly NoText = ''
    private static readonly Space = ' '

    private approval: AgentApprovalDto

    public constructor(session: TenantSessionService, private readonly section: AgentApprovalsSectionService, approval: AgentApprovalDto)
    {
        super(session)
        this.approval = approval
    }

    public get ActionLabel(): string
    {
        return this.approval.action
    }

    public get StatusLabel(): string
    {
        return this.approval.status
    }

    public get MethodPathLabel(): string
    {
        return this.approval.method + AgentApprovalDetailPageViewModel.Space + this.approval.path
    }

    public get Preview(): string
    {
        return this.approval.preview
    }

    public get SubmittedLabel(): string
    {
        return UtcText.DateTime(this.approval.submittedAt)
    }

    public get ExpiresLabel(): string
    {
        return UtcText.DateTime(this.approval.expiresAt)
    }

    public get ResolvedByLabel(): string
    {
        const by = this.approval.resolvedBy
        return by === undefined ? AgentApprovalDetailPageViewModel.NoText : this.Session.NameOf(by)
    }

    public get ResolvedAtLabel(): string
    {
        return this.approval.resolvedAt === undefined ? AgentApprovalDetailPageViewModel.NoText : UtcText.DateTime(this.approval.resolvedAt)
    }

    public get ReasonLabel(): string
    {
        return this.approval.reason ?? AgentApprovalDetailPageViewModel.NoText
    }

    public get IsResolved(): boolean
    {
        return this.approval.resolvedBy !== undefined
    }

    public get HasReason(): boolean
    {
        return this.ReasonLabel.length > 0
    }

    public get BackCommand(): RelayCommand
    {
        return this.section.BackCommand
    }

    protected override async LoadCore(): Promise<boolean>
    {
        const generation = this.LoadGeneration
        const latest = await this.Session.Client.Approval(this.approval.id)
        if (generation === this.LoadGeneration)
        {
            this.approval = latest
        }
        return true
    }
}
