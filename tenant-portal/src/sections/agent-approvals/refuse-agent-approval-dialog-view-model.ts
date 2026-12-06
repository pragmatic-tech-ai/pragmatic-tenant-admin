import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { TenantDialogViewModel } from '../../shell/tenant-dialog-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'

// Refuse an agent approval: a required reason of 1-500 characters (trimmed). Confirm is blocked outside that range; the
// result is the trimmed reason (the page sends it, so a 409 refreshes the list there).
export class RefuseAgentApprovalDialogViewModel extends TenantDialogViewModel<string>
{
    public static readonly ReasonMin = 1
    public static readonly ReasonMax = 500
    private static readonly ReasonProperty = 'Reason'
    private static readonly NoText = ''

    private reason = RefuseAgentApprovalDialogViewModel.NoText

    public constructor(session: TenantSessionService, dialogs: DialogService)
    {
        super(session, dialogs, AdminCapability.Settings)
    }

    public get Reason(): string
    {
        return this.reason
    }

    public set Reason(value: string)
    {
        this.SetField(RefuseAgentApprovalDialogViewModel.ReasonProperty, this.reason, value, v => { this.reason = v })
    }

    protected override get CanConfirm(): boolean
    {
        const R = RefuseAgentApprovalDialogViewModel
        const length = this.reason.trim().length
        return length >= R.ReasonMin && length <= R.ReasonMax
    }

    protected override async SubmitCore(): Promise<string>
    {
        return this.reason.trim()
    }
}
