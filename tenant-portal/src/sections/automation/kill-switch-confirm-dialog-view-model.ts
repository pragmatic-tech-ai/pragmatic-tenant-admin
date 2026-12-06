import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { TenantDialogViewModel } from '../../shell/tenant-dialog-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'

// Confirms turning automation off (the kill switch). Its view states the consequence; confirming resolves with true and
// the page then persists the switch at once (it is not part of Save).
export class KillSwitchConfirmDialogViewModel extends TenantDialogViewModel<boolean>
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
