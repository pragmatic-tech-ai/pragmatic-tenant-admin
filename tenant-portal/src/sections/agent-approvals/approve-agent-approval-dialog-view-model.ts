import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { TenantDialogViewModel } from '../../shell/tenant-dialog-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'

// Approve an agent approval: one click to confirm. It carries no input and makes no call itself (the page approves, so
// a 409 refreshes the list there); confirming resolves the dialog with true.
export class ApproveAgentApprovalDialogViewModel extends TenantDialogViewModel<boolean>
{
    public constructor(session: TenantSessionService, dialogs: DialogService)
    {
        super(session, dialogs, AdminCapability.Settings)
    }

    protected override get CanConfirm(): boolean
    {
        return true
    }

    protected override async SubmitCore(): Promise<boolean>
    {
        return true
    }
}
