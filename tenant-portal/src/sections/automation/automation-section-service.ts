import { ServiceKey, type IServiceProvider } from '@pragmatic-tech-ai/mural/runtime'
import { TenantSectionService } from '../../shell/tenant-section-service.js'
import type { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import { AutomationPageViewModel } from './automation-page-view-model.js'

// The Automation rail section (tenant role admin only): the kill switch, the action catalogue with settings <= ceiling
// and per-principal overrides, and the approval lifetimes. One page.
export class AutomationSectionService extends TenantSectionService
{
    public static readonly Key = new ServiceKey<AutomationSectionService>('AutomationSectionService')

    public constructor(provider: IServiceProvider)
    {
        super(provider)
    }

    public override get RequiresTenantAdmin(): boolean
    {
        return true
    }

    protected override CreateRoot(): TenantPageViewModel
    {
        return new AutomationPageViewModel(this.Session, this)
    }
}
