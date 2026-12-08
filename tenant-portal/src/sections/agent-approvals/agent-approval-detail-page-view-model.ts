import type { RelayCommand } from '@pragmatic-tech-ai/mural/runtime'
import { ApiError } from '@pragmatic-tech-ai/pragmatic-app-shell'
import type { AgentApprovalDto } from '../../tenant-types.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'
import { UtcText } from '../../shell/utc-text.js'
import { AgentApprovalResolution, AgentApprovalResolveOutcome } from './agent-approval-resolution.js'
import type { AgentApprovalsSectionService } from './agent-approvals-section-service.js'

// One agent approval's detail: the action, the request it covers, the preview (redacted by the server), the lifetimes
// and, once resolved, who resolved it, when and the refusal reason. While it is pending the tenant admin approves or
// refuses it here too (the same dialogs and routes as the list rows, so the approval deep link lands where the decision
// is made); a resolve re-reads it and recounts the header badge, and a 409 says it was already resolved or expired.
// Loading re-reads the approval, so a just-resolved one shows its resolution. Opened from a list row (the approval in
// hand: Of) or by id alone (ById: the approval deep link), when nothing shows until the approval lands; an id the console
// does not know (404) goes back to the list, which says it was not found.
export class AgentApprovalDetailPageViewModel extends TenantPageViewModel
{
    private static readonly NoText = ''
    private static readonly Space = ' '
    private static readonly PendingStatus = 'pending'
    private static readonly NoticeTextProperty = 'NoticeText'
    /** Every label read from the approval, raised when a load replaces it. */
    private static readonly DerivedProperties: readonly string[] = [
        'ActionLabel', 'StatusLabel', 'MethodPathLabel', 'Preview', 'SubmittedLabel', 'ExpiresLabel', 'ResolvedByLabel',
        'ResolvedAtLabel', 'ReasonLabel', 'IsResolved', 'HasReason', 'HasApproval', 'IsPending', 'ShowsDecision',
    ]

    private approval: AgentApprovalDto | undefined
    private noticeText = AgentApprovalDetailPageViewModel.NoText
    private readonly resolution: AgentApprovalResolution
    private readonly approveCommand: RelayCommand
    private readonly refuseCommand: RelayCommand

    private constructor(session: TenantSessionService, private readonly section: AgentApprovalsSectionService, private readonly id: string, approval: AgentApprovalDto | undefined)
    {
        super(session)
        this.approval = approval
        this.resolution = new AgentApprovalResolution(session, () => section.Dialogs)
        this.approveCommand = this.MutatingCommand(AdminCapability.Settings, async () => { await this.After(await this.resolution.Approve(this.id)) }, () => this.IsPending)
        this.refuseCommand = this.MutatingCommand(AdminCapability.Settings, async () => { await this.After(await this.resolution.Refuse(this.id)) }, () => this.IsPending)
    }

    // The detail of an approval in hand (a list row); loading re-reads it.
    public static Of(session: TenantSessionService, section: AgentApprovalsSectionService, approval: AgentApprovalDto): AgentApprovalDetailPageViewModel
    {
        return new AgentApprovalDetailPageViewModel(session, section, approval.id, approval)
    }

    // The detail of the approval `id`, read from the console when it loads (the approval deep link).
    public static ById(session: TenantSessionService, section: AgentApprovalsSectionService, id: string): AgentApprovalDetailPageViewModel
    {
        return new AgentApprovalDetailPageViewModel(session, section, id, undefined)
    }

    // Whether the approval is in hand (shown while a re-read runs or fails; an id-only detail has none until it lands).
    public get HasApproval(): boolean
    {
        return this.approval !== undefined
    }

    public get ApprovalId(): string
    {
        return this.id
    }

    public get ActionLabel(): string
    {
        return this.approval?.action ?? AgentApprovalDetailPageViewModel.NoText
    }

    public get StatusLabel(): string
    {
        return this.approval?.status ?? AgentApprovalDetailPageViewModel.NoText
    }

    public get MethodPathLabel(): string
    {
        const approval = this.approval
        return approval === undefined ? AgentApprovalDetailPageViewModel.NoText : approval.method + AgentApprovalDetailPageViewModel.Space + approval.path
    }

    public get Preview(): string
    {
        return this.approval?.preview ?? AgentApprovalDetailPageViewModel.NoText
    }

    public get SubmittedLabel(): string
    {
        return this.approval === undefined ? AgentApprovalDetailPageViewModel.NoText : UtcText.DateTime(this.approval.submittedAt)
    }

    public get ExpiresLabel(): string
    {
        return this.approval === undefined ? AgentApprovalDetailPageViewModel.NoText : UtcText.DateTime(this.approval.expiresAt)
    }

    public get ResolvedByLabel(): string
    {
        const by = this.approval?.resolvedBy
        return by === undefined ? AgentApprovalDetailPageViewModel.NoText : this.Session.NameOf(by)
    }

    public get ResolvedAtLabel(): string
    {
        const at = this.approval?.resolvedAt
        return at === undefined ? AgentApprovalDetailPageViewModel.NoText : UtcText.DateTime(at)
    }

    public get ReasonLabel(): string
    {
        return this.approval?.reason ?? AgentApprovalDetailPageViewModel.NoText
    }

    public get IsResolved(): boolean
    {
        return this.approval?.resolvedBy !== undefined
    }

    public get HasReason(): boolean
    {
        return this.ReasonLabel.length > 0
    }

    // Whether the approval still waits for a decision.
    public get IsPending(): boolean
    {
        return this.approval?.status === AgentApprovalDetailPageViewModel.PendingStatus
    }

    // Whether Approve / Refuse show: a pending approval, to a tenant admin who may resolve it.
    public get ShowsDecision(): boolean
    {
        return this.IsPending && this.Session.Can(AdminCapability.Settings)
    }

    public get ApproveCommand(): RelayCommand
    {
        return this.approveCommand
    }

    public get RefuseCommand(): RelayCommand
    {
        return this.refuseCommand
    }

    // Why the last resolve did nothing ('' when it did): the request was already resolved or expired elsewhere.
    public get NoticeText(): string
    {
        return this.noticeText
    }

    public get BackCommand(): RelayCommand
    {
        return this.section.BackCommand
    }

    // After a resolve attempt: re-reads the approval (now showing its resolution) and recounts the header badge; a 409
    // also says so. A cancelled dialog changes nothing.
    private async After(outcome: AgentApprovalResolveOutcome): Promise<void>
    {
        if (outcome === AgentApprovalResolveOutcome.Cancelled)
        {
            return
        }
        this.SetNotice(outcome === AgentApprovalResolveOutcome.AlreadyResolved ? AgentApprovalResolution.AlreadyResolvedMessage : AgentApprovalDetailPageViewModel.NoText)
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
        this.RaisePropertyChanged(AgentApprovalDetailPageViewModel.NoticeTextProperty, old, next)
    }

    protected override async LoadCore(): Promise<boolean>
    {
        const generation = this.LoadGeneration
        let latest: AgentApprovalDto
        try
        {
            latest = await this.Session.Client.Approval(this.id)
        }
        catch (e)
        {
            if (ApiError.Is(e, ApiError.NotFoundStatus) && generation === this.LoadGeneration)
            {
                this.section.ApprovalNotFound(this)
                return false
            }
            throw e
        }
        if (generation === this.LoadGeneration)
        {
            this.approval = latest
            for (const property of AgentApprovalDetailPageViewModel.DerivedProperties)
            {
                this.RaisePropertyChanged(property, undefined, (this as unknown as Record<string, unknown>)[property])
            }
            this.RaiseMutatingCommandsChanged()
        }
        return true
    }
}
