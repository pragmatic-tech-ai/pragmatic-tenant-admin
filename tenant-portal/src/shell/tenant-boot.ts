import type { Application, IServiceProvider } from '@pragmatic-tech-ai/mural/runtime'
import { NavigationService } from '@pragmatic-tech-ai/mural/framework/shell/services/navigation-service.js'
import { ApiError, AppShellBoot, BrowserPage, BrowserShellMount, type AppSession, type AppSessionClient, type DeepLink, type IPageNavigator, type IPageReloader, type IShellApplications } from '@pragmatic-tech-ai/pragmatic-app-shell'
import { AgentApprovalsSectionService } from '../sections/agent-approvals/agent-approvals-section-service.js'
import { BrowserPageHistory, type IPageHistory } from './page-history.js'
import { TenantApiClient } from '../tenant-api-client.js'
import type { TenantProfileDto } from '../tenant-types.js'
import { TenantLiveUpdateBridge } from './tenant-live-update-bridge.js'
import { TenantNavigationService } from './tenant-navigation-service.js'
import { TenantSessionService } from './tenant-session-service.js'
import { TenantSignInHost } from './tenant-sign-in-host.js'

// The console's two compiled applications for the shell's boot: sign-in.mu only when the session probe failed (a
// signed-out visitor goes straight to the identity provider), app.mu (the shell) when there is a session. Before the
// shell is imported the profile is read (its capabilities and identity plate); a 401 there means the session is
// gone, so the browser goes back to the identity provider instead of starting the shell (keeping an approval deep
// link). With a session, an approval deep link (`/?approval=<id>`) opens that agent approval for a tenant admin, and
// the address bar drops the consumed query (a reload, or a later visit to the bookmark-less page, does not reopen it).
export class TenantApplications implements IShellApplications<Application>
{
    private static readonly LiveUpdateFailed = 'TenantBoot: live update failed'
    private static readonly RootPath = '/'

    private profile: TenantProfileDto | undefined
    private profileRefused = false

    // `pagePath` is the page's path (`window.location.pathname`): a new sign-in returns there with the deep link.
    // `history` is the address bar the consumed deep link is dropped from.
    public constructor(private readonly client: TenantApiClient, private readonly page: IPageReloader & IPageNavigator,
        private readonly pagePath: string = TenantApplications.RootPath, private readonly history: IPageHistory = new BrowserPageHistory())
    {
    }

    public async LoadSignIn(): Promise<Application>
    {
        return (await import('../sign-in.mu.js')).app
    }

    public async LoadShell(): Promise<Application>
    {
        try
        {
            this.profile = await TenantApplications.ReadProfile(() => this.client.Profile())
        }
        catch
        {
            this.profileRefused = true
        }
        return (await import('../app.mu.js')).app
    }

    public ShowSignInError(app: Application, message: string): void
    {
        TenantApplications.ShowSignInError(app.Services, message)
    }

    public StartShell(app: Application, session: AppSession, _client?: AppSessionClient, deepLink?: DeepLink): void
    {
        if (this.profileRefused)
        {
            this.client.BeginOidcSignIn(this.page, deepLink?.ReturnPath(this.pagePath))
            return
        }
        TenantApplications.StartShell(app.Services, this.client, session, this.profile, this.page, deepLink)
        if (deepLink !== undefined)
        {
            this.history.ReplacePath(this.pagePath)
        }
    }

    public Mount(app: Application): void
    {
        BrowserShellMount.Mount(app)
    }

    // The signed-in profile; undefined when it can't be read (the shell then runs permissive and the server stays
    // the gate). A 401 propagates: the session is gone.
    public static async ReadProfile(read: () => Promise<TenantProfileDto>): Promise<TenantProfileDto | undefined>
    {
        try
        {
            return await read()
        }
        catch (e)
        {
            if (ApiError.Is(e, ApiError.UnauthorizedStatus))
            {
                throw e
            }
            return undefined
        }
    }

    // The sign-in page's message when the session probe failed for a reason other than "not signed in".
    public static ShowSignInError(services: IServiceProvider, message: string): void
    {
        services.getRequired(TenantSignInHost.Key).Page.ShowError(message)
    }

    // Wires the imported shell to the signed-in session. Importing app.mu.js composes the shell and activates the
    // first section before the session exists, so that section's first load fails. This initializes the session
    // (synchronously, before the shell mounts), routes every tenant event through the live-update bridge, and rebuilds
    // the active section's root page (it was built without the session's permissions). A tenant admin's pending
    // agent-approval badge starts here, and an approval deep link opens that approval.
    public static StartShell(services: IServiceProvider, client: TenantApiClient, session: AppSession,
        profile: TenantProfileDto | undefined, reloader: IPageReloader, deepLink?: DeepLink): void
    {
        const tenantSession = services.getRequired(TenantSessionService.Key)
        tenantSession.Initialize(client, session, reloader, undefined, profile)
        const navigation = services.getRequired(NavigationService.Key)
        // Hide the tenant-admin-only rail sections (Agent approvals, Automation) from anyone else, now the role is known.
        if (navigation instanceof TenantNavigationService)
        {
            navigation.ApplyRoleVisibility(tenantSession.IsTenantAdmin)
        }
        const bridge = new TenantLiveUpdateBridge(navigation, tenantSession)
        client.OnEvent(ev =>
        {
            bridge.OnEvent(ev).catch((e: unknown) => console.error(TenantApplications.LiveUpdateFailed, e))
        })
        bridge.RestartActive()
        if (tenantSession.IsTenantAdmin)
        {
            services.get(AgentApprovalsSectionService.Key)?.StartPendingBadge()
        }
        TenantApplications.OpenDeepLink(services, tenantSession, deepLink)
    }

    // Opens the agent approval a deep link names, for a tenant admin only (anyone else has no Agent approvals section
    // and never calls the automation surface; the server stays the gate either way).
    public static OpenDeepLink(services: IServiceProvider, session: TenantSessionService, deepLink: DeepLink | undefined): void
    {
        if (deepLink === undefined || !session.IsTenantAdmin)
        {
            return
        }
        services.get(AgentApprovalsSectionService.Key)?.OpenApprovalById(deepLink.ApprovalId)
    }
}

// Boots the Tenant Admin into a plain browser tab through the shell's boot: probes the session cookie, then sends a
// signed-out visitor to the identity provider (carrying an approval deep link through the sign-in), mounts the shell,
// or (probe failed) the sign-in page saying why. The boot reads the page's query and path for the deep link.
export class TenantBoot
{
    public static async Run(): Promise<void>
    {
        const client = new TenantApiClient()
        const page = new BrowserPage()
        const location = globalThis.location
        await new AppShellBoot(client, new TenantApplications(client, page, location.pathname), page, location.search, location.pathname).Run()
    }
}
