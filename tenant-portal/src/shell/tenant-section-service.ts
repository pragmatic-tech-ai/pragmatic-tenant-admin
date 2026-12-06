import { RelayCommand, ServiceBase, ServiceProvider, type IServiceProvider } from '@pragmatic-tech-ai/mural/runtime'
import { Capability } from '@pragmatic-tech-ai/mural/framework/shell/module.js'
import { ClipboardService } from '@pragmatic-tech-ai/mural/framework/shell/services/clipboard-service.js'
import { ContentHostService } from '@pragmatic-tech-ai/mural/framework/shell/services/content-host-service.js'
import { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { NavigationDestination, NavigationService } from '@pragmatic-tech-ai/mural/framework/shell/services/navigation-service.js'
import type { IActivatable } from '@pragmatic-tech-ai/mural/framework/shell/services/activatable.js'
import type { IDisposable, Observable } from '@pragmatic-tech-ai/todl-runtime'
import type { TenantEvent } from '../tenant-types.js'
import { PendingSecret, PendingWork } from '@pragmatic-tech-ai/pragmatic-app-shell'
import { ShownPage } from './shown-page.js'
import { TenantPageViewModel } from './tenant-page-view-model.js'
import { TenantSessionService } from './tenant-session-service.js'

// One rail section's content service. Owns a small page stack (list -> detail
// -> ...) and presents its top page full-width through the shared
// ContentHostService, but only while it is the active rail section, so an
// off-rail async completion never hijacks the content region. Abstract and
// Key-less; each concrete section declares its own Key and its root page.
export abstract class TenantSectionService extends ServiceBase implements IActivatable
{
    private static readonly CurrentProperty = 'Current'
    private static readonly IsActiveProperty = 'IsActive'
    private static readonly ActiveServiceProperty = 'ActiveService'
    private static readonly BackText = 'Back'

    private readonly pages: Observable[] = []
    private readonly backCommand: RelayCommand
    private active = false
    private activating = false
    private navigationWatched = false
    private navigationSubscription: IDisposable | undefined
    private secretSubscription: IDisposable | undefined

    public constructor(provider: IServiceProvider)
    {
        super(provider)
        this.backCommand = new RelayCommand(() => this.Back(), () => this.CanGoBack, { Text: TenantSectionService.BackText })
    }

    // Whether the current page shows a one-time value not yet confirmed saved.
    private get HoldsPendingSecret(): boolean
    {
        return PendingSecret.IsHeldBy(this.Current)
    }

    // Whether any page above the root holds a pending one-time value or
    // unsubmitted input (a stacked older reveal under a newer page, say).
    private get HoldsPendingAboveRoot(): boolean
    {
        return this.pages.slice(1).some(p => PendingSecret.IsHeldBy(p) || PendingWork.IsHeldBy(p))
    }

    private get CanGoBack(): boolean
    {
        return this.pages.length > 1 && !this.HoldsPendingSecret
    }

    public get Current(): Observable | undefined
    {
        return this.pages.length > 0 ? this.pages[this.pages.length - 1] : undefined
    }

    public get BackCommand(): RelayCommand
    {
        return this.backCommand
    }

    // Whether this section is the rail's active one. Tracks the
    // NavigationService's ActiveService once watched (the first activation or
    // presented page starts the watch); with no navigation registered (unit
    // tests) the section counts as active once watched.
    public get IsActive(): boolean
    {
        return this.active
    }

    protected get Session(): TenantSessionService
    {
        return this.Provider.getRequired(TenantSessionService.Key)
    }

    // The shell's modal-dialog surface (EditorShell registers it at the app
    // root); undefined before a shell exists.
    public get Dialogs(): DialogService | undefined
    {
        return this.Provider.get(DialogService.Key)
    }

    // The system clipboard seam (registered at the app root); undefined when
    // none is registered.
    public get Clipboard(): ClipboardService | undefined
    {
        return this.Provider.get(ClipboardService.Key)
    }

    private get Host(): ContentHostService
    {
        return this.Provider.getRequired(ContentHostService.Key)
    }

    // Whether this section is for the tenant role admin only. The rail removes it for anyone else
    // (TenantNavigationService.ApplyRoleVisibility). Default: visible to every signed-in session.
    public get RequiresTenantAdmin(): boolean
    {
        return false
    }

    protected abstract CreateRoot(): TenantPageViewModel

    // Pushes a page and loads it when it is a tenant page; shows it only while
    // this section is active (otherwise it shows on the next activation).
    // A no-op while the current page holds a pending one-time value (it is
    // never covered); this applies to every navigation below as well. The one
    // exception: a page arriving with its own pending one-time value is
    // stacked over it rather than dropped, so neither value is ever lost
    // (once the newer one is saved, Back lands on the older one).
    public Present(page: Observable): void
    {
        if (this.HoldsPendingSecret && !PendingSecret.IsHeldBy(page))
        {
            return
        }
        const old = this.Current
        this.pages.push(page)
        this.ShowAndLoad(old, page)
    }

    // Swaps the top page for `page` (e.g. a one-time reveal for the page it
    // leads to), so Back skips the replaced page.
    public Replace(page: Observable): void
    {
        if (this.HoldsPendingSecret)
        {
            return
        }
        const old = this.Current
        this.pages.pop()
        this.pages.push(page)
        this.ShowAndLoad(old, page)
    }

    // Presents `page` directly over the root: pops anything above the root,
    // creating (and loading) the root first when the section has none yet.
    // A cross-section open (then BringToFront) over a pending one-time value,
    // or over unsubmitted input (IHoldsPendingWork), therefore lands on the
    // current page, not on `page`: no such page anywhere above the root is
    // ever discarded by another section.
    public PresentOverRoot(page: Observable): void
    {
        if (this.HoldsPendingAboveRoot)
        {
            return
        }
        const old = this.Current
        if (this.pages.length === 0)
        {
            const root = this.CreateRoot()
            this.pages.push(root)
            void root.Refresh()
        }
        this.pages.length = 1
        this.pages.push(page)
        this.ShowAndLoad(old, page)
    }

    // Pops to the previous page and reloads it (after the popped page's
    // subject was deleted, say).
    public async BackAndRefresh(): Promise<void>
    {
        this.Back()
        await this.RefreshCurrent()
    }

    // Makes this section the rail's active one by selecting the rail item
    // whose capability names it. False when no rail item does.
    public BringToFront(): boolean
    {
        const navigation = this.Provider.get(NavigationService.Key)
        if (navigation === undefined)
        {
            return false
        }
        for (const item of navigation.Items)
        {
            const capability = item instanceof NavigationDestination ? item.Capability : item
            if (!(capability instanceof Capability) || capability.ServiceKey === undefined)
            {
                continue
            }
            // Safe: tokenFor only reads a static `Key` off its argument and
            // otherwise returns it as the token, so a ServiceKey (no `Key`)
            // passes through unchanged and a class maps to its Key; this is
            // the same call NavigationService.syncActiveService makes.
            const token = ServiceProvider.tokenFor(capability.ServiceKey as unknown as Function)
            if (this.Provider.get(token) === this)
            {
                navigation.SelectedItem = item
                return true
            }
        }
        return false
    }

    // Pops to the previous page and re-views it. No-op at the root and while
    // the current page holds a pending one-time value.
    public Back(): void
    {
        if (!this.CanGoBack)
        {
            return
        }
        const old = this.pages.pop()
        this.ShowCurrent(old)
    }

    // First activation presents the root; later ones re-view the current page
    // (another section may have replaced the shared host's content meanwhile)
    // and reload it, since the control plane only signals environment
    // changes: a page left a while ago may be stale. The reload is quiet (a
    // Populated page stays Populated), skipped while the page's first load is
    // still running (a page just presented by a cross-section open), and a
    // no-op for a non-tenant page (a one-time reveal keeps its value).
    // Navigation is not resolved while presenting (the activating flag stands
    // in for IsActive); the watch starts once the presenting is done.
    public OnActivated(): void
    {
        this.SetActive(true)
        this.activating = true
        let reload = false
        try
        {
            const current = this.Current
            if (current === undefined)
            {
                this.Present(this.CreateRoot())
            }
            else
            {
                this.Host.View(current)
                ShownPage.Shown(current)
                reload = !(current instanceof TenantPageViewModel && current.IsLoading)
            }
        }
        finally
        {
            this.activating = false
        }
        this.WatchNavigation()
        if (reload)
        {
            void this.RefreshCurrent()
        }
    }

    // A tenant event while this section is the active one. Reloads the
    // current page by default; a section with a page the event can remove
    // (an environment's detail) overrides it.
    public async OnTenantEvent(_ev: TenantEvent): Promise<void>
    {
        await this.RefreshCurrent()
    }

    // Drops every page and presents a fresh root. The boot calls it on the
    // section activated while app.mu.js was imported, before the session
    // existed: pages capture the session's permissions as they are built,
    // so that root is rebuilt rather than reloaded.
    public Restart(): void
    {
        const old = this.Current
        this.pages.length = 0
        ShownPage.Hidden(old)
        this.OnActivated()
    }

    public async RefreshCurrent(): Promise<void>
    {
        const current = this.Current
        if (current instanceof TenantPageViewModel)
        {
            await current.Refresh()
        }
    }

    public override dispose(): void
    {
        this.navigationSubscription?.dispose()
        this.navigationSubscription = undefined
        this.secretSubscription?.dispose()
        this.secretSubscription = undefined
        super.dispose()
    }

    private ShowAndLoad(old: Observable | undefined, page: Observable): void
    {
        this.ShowCurrent(old)
        if (page instanceof TenantPageViewModel)
        {
            void page.Refresh()
        }
    }

    private ShowCurrent(old: Observable | undefined): void
    {
        const current = this.Current
        this.RaisePropertyChanged(TenantSectionService.CurrentProperty, old, current)
        this.backCommand.RaiseCanExecuteChanged()
        this.WatchPendingSecret(current)
        if (!this.activating)
        {
            this.WatchNavigation()
        }
        if (old !== current)
        {
            ShownPage.Hidden(old)
        }
        if (this.activating || this.active)
        {
            this.Host.View(current)
            ShownPage.Shown(current)
        }
    }

    // Re-raises Back's CanExecute when the current page's pending-secret state
    // flips (the value was saved and cleared), so Back enables without a
    // further navigation. Follows the current page.
    private WatchPendingSecret(current: Observable | undefined): void
    {
        this.secretSubscription?.dispose()
        this.secretSubscription = undefined
        if (current !== undefined && PendingSecret.IsHolder(current))
        {
            this.secretSubscription = current.PropertyChanged(PendingSecret.ChangedProperty)
                .subscribe(() => this.backCommand.RaiseCanExecuteChanged())
        }
    }

    // Subscribes to the NavigationService's ActiveService, syncing the
    // active flag from its current value. Explicit and idempotent; called
    // after activation, never while activating (the NavigationService may be
    // mid-construction then).
    private WatchNavigation(): void
    {
        if (this.navigationWatched)
        {
            return
        }
        this.navigationWatched = true
        const navigation = this.Provider.get(NavigationService.Key)
        if (navigation === undefined)
        {
            this.SetActive(true)
            return
        }
        this.SetActive(navigation.ActiveService === this)
        this.navigationSubscription = navigation.PropertyChanged(TenantSectionService.ActiveServiceProperty)
            .subscribe(() => this.SetActive(navigation.ActiveService === this))
    }

    private SetActive(next: boolean): void
    {
        const old = this.active
        if (old === next)
        {
            return
        }
        this.active = next
        if (!next)
        {
            ShownPage.Hidden(this.Current)
        }
        this.RaisePropertyChanged(TenantSectionService.IsActiveProperty, old, next)
    }
}
