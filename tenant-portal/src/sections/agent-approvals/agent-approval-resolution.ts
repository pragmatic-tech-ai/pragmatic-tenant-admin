import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { ApiError } from '@pragmatic-tech-ai/pragmatic-app-shell'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'
import { ApproveAgentApprovalDialogViewModel } from './approve-agent-approval-dialog-view-model.js'
import { RefuseAgentApprovalDialogViewModel } from './refuse-agent-approval-dialog-view-model.js'

/** What one resolve attempt came to. */
export enum AgentApprovalResolveOutcome
{
    /** The admin dismissed the dialog: nothing was sent. */
    Cancelled = 'cancelled',
    /** The console approved or refused it. */
    Resolved = 'resolved',
    /** The console answered 409: it was already resolved, or it expired, elsewhere. */
    AlreadyResolved = 'already-resolved',
}

// Approving or refusing one agent approval, as the list rows and the detail page both offer it: Approve is one
// confirmed click, Refuse asks for a reason (1-500 characters); each runs the console's approve / refuse route under
// the signed-in tenant admin's session. A 409 is the AlreadyResolved outcome (the caller says so); any other failure
// propagates to the command's guard. The caller refreshes what it shows and recounts the header badge.
export class AgentApprovalResolution
{
    public static readonly AlreadyResolvedMessage = 'This request was already resolved or has expired.'
    private static readonly ApproveTitle = 'Approve agent request'
    private static readonly RefuseTitle = 'Refuse agent request'
    private static readonly DialogsUnavailableMessage = 'Dialogs are not available yet. Try again once the page has finished loading.'

    public constructor(
        private readonly session: TenantSessionService,
        private readonly dialogs: () => DialogService | undefined)
    {
    }

    // Approves `id` once the admin confirms.
    public async Approve(id: string): Promise<AgentApprovalResolveOutcome>
    {
        const dialog = new ApproveAgentApprovalDialogViewModel(this.session, this.RequireDialogs())
        if (await dialog.Open(AgentApprovalResolution.ApproveTitle) !== true)
        {
            return AgentApprovalResolveOutcome.Cancelled
        }
        return await AgentApprovalResolution.Send(() => this.session.Client.ApproveApproval(id))
    }

    // Refuses `id` with the reason the admin gives.
    public async Refuse(id: string): Promise<AgentApprovalResolveOutcome>
    {
        const dialog = new RefuseAgentApprovalDialogViewModel(this.session, this.RequireDialogs())
        const reason = await dialog.Open(AgentApprovalResolution.RefuseTitle)
        if (reason === undefined)
        {
            return AgentApprovalResolveOutcome.Cancelled
        }
        return await AgentApprovalResolution.Send(() => this.session.Client.RefuseApproval(id, reason))
    }

    private static async Send(action: () => Promise<void>): Promise<AgentApprovalResolveOutcome>
    {
        try
        {
            await action()
        }
        catch (e)
        {
            if (e instanceof ApiError && e.Status === ApiError.ConflictStatus)
            {
                return AgentApprovalResolveOutcome.AlreadyResolved
            }
            throw e
        }
        return AgentApprovalResolveOutcome.Resolved
    }

    private RequireDialogs(): DialogService
    {
        const dialogs = this.dialogs()
        if (dialogs === undefined)
        {
            throw new Error(AgentApprovalResolution.DialogsUnavailableMessage)
        }
        return dialogs
    }
}
