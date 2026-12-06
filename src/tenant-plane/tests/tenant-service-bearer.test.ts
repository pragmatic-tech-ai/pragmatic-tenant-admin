import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { AutomationPrincipal, InMemorySessionRepository, SessionClaims, type SessionRecord } from '@pragmatic-tech-ai/pragmatic-app-host'
import { TokenVerifierUnavailableError } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc'
import { FakeOidcHttpClient, FakeOidcIdp, type MintOptions } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc/testing'
import type { TenantRecord } from '../platform-records.js'
import { DesktopRealm, type IDesktopRealmDirectory, type IDesktopTenantRealm } from '../tenant-auth/desktop-realm-sign-in.js'
import { TenantRoles } from '../tenant-auth/tenant-roles.js'
import { TenantServiceBearer } from '../tenant-auth/tenant-service-bearer.js'
import { TenantSessionGate, type IRequestTenant } from '../tenant-auth/tenant-session-gate.js'
import { TenantSessionClaims, TenantSessionKind, TenantSessions } from '../tenant-auth/tenant-sessions.js'
import { TenantConsoleProblems } from '../tenant-console-problems.js'

/**
 * The console's two tenants' realms (each a FakeOidcIdp), the console's tenant directory, a TenantSessionGate wired with
 * the TenantServiceBearer of the console's own tenant, and the tokens a realm would mint (service and desktop).
 */
class ServiceFixture
{
    public static readonly Tenant = 'acme'
    public static readonly OtherTenant = 'beta'
    public static readonly AcmeHost = 'acme.admin.test'
    public static readonly BetaHost = 'beta.admin.test'
    public static readonly Issuer = 'https://idp.acme.test/realms/acme'
    public static readonly OtherIssuer = 'https://idp.acme.test/realms/beta'
    public static readonly Audience = 'pragmatic-tenant-admin'
    public static readonly AccessTokenType = 'at+jwt'
    public static readonly ClientId = 'coordinator'
    public static readonly ServiceSubject = 'service:coordinator'
    public static readonly Owner = 'owner-1'
    public static readonly Member = 'member-1'
    public static readonly CreatedAt = '2026-01-01T00:00:00.000Z'
    public static readonly PrincipalClaim = 'pragmatic_principal'
    public static readonly Service = 'service'
    public static readonly PlexusClient = 'plexus'
    public static readonly SignInFamily = 'fam-1'
    public static readonly Person = 'acct-1'
    public static readonly PersonEmail = 'ada@acme.test'
    public static readonly HourMs = 60 * 60 * 1000

    public readonly Tenants = new Map<string, TenantRecord>()
    public readonly Directory = { GetTenant: (id: string): TenantRecord | undefined => this.Tenants.get(id) }
    public readonly Hosts: IRequestTenant = {
        TenantFor: (host: string | undefined): string | undefined => host === ServiceFixture.AcmeHost ? ServiceFixture.Tenant : host === ServiceFixture.BetaHost ? ServiceFixture.OtherTenant : undefined,
    }
    public readonly Sessions = new TenantSessions({ Sessions: new InMemorySessionRepository(), Tickets: undefined as never, Throttles: TenantSessions.InMemory().Throttles }, false)
    /** Whether the console tenant's realm is reachable (its IdP connection known). */
    public Reachable = true
    public readonly Gate: TenantSessionGate

    private constructor(public readonly Idp: FakeOidcIdp, public readonly OtherIdp: FakeOidcIdp)
    {
        const F = ServiceFixture
        this.Tenants.set(F.Tenant, { id: F.Tenant, clientId: 'c', displayName: 'Acme', createdAt: F.CreatedAt, ownerPrincipalId: F.Owner })
        this.Tenants.set(F.OtherTenant, { id: F.OtherTenant, clientId: 'c', displayName: 'Beta', createdAt: F.CreatedAt, ownerPrincipalId: F.Owner })
        const realms: IDesktopRealmDirectory = { For: tenantId => this.RealmOf(tenantId), Forget: () => undefined }
        this.Gate = new TenantSessionGate(this.Sessions.Store, this.Sessions.Cookie, this.Hosts, this.Directory, new TenantServiceBearer(realms, F.Tenant))
    }

    public static async Create(): Promise<ServiceFixture>
    {
        return new ServiceFixture(await FakeOidcIdp.Create(ServiceFixture.Issuer), await FakeOidcIdp.Create(ServiceFixture.OtherIssuer))
    }

    /** The console's tenant without a recorded owner (a pre-owner-tracking record: the human bridge fails open to owner). */
    public Unowned(): void
    {
        const F = ServiceFixture
        this.Tenants.set(F.Tenant, { id: F.Tenant, clientId: 'c', displayName: 'Acme', createdAt: F.CreatedAt })
    }

    /** The console's tenant re-created (its record newer than every token minted so far). */
    public Recreated(): void
    {
        const F = ServiceFixture
        this.Tenants.set(F.Tenant, { id: F.Tenant, clientId: 'c', displayName: 'Acme', createdAt: new Date(Date.now() + F.HourMs).toISOString(), ownerPrincipalId: F.Owner })
    }

    /** A service access token as the realm's client_credentials grant issues it (pragmatic-tenant-idp IssueService). */
    public async ServiceToken(overrides: Record<string, unknown> = {}, options: MintOptions = {}, idp: FakeOidcIdp = this.Idp): Promise<string>
    {
        const F = ServiceFixture
        const claims: Record<string, unknown> = {
            sub: F.ServiceSubject, aud: F.Audience, azp: F.ClientId, client_id: F.ClientId, jti: 'jti-1',
            [F.PrincipalClaim]: F.Service, roles: [TenantRoles.Admin], app_roles: { [F.Audience]: [TenantRoles.EnvironmentAdmin] },
            ...overrides,
        }
        for (const [name, value] of Object.entries(claims))
        {
            if (value === undefined)
            {
                delete claims[name]
            }
        }
        return await idp.MintIdToken(claims, { typ: F.AccessTokenType, expSecondsFromNow: 300, ...options })
    }

    /** A person's desktop access token for Plexus (azp plexus, a sign-in family, an email; no service mark). */
    public async DesktopToken(): Promise<string>
    {
        const F = ServiceFixture
        return await this.Idp.MintIdToken({ sub: F.Person, aud: F.Audience, azp: F.PlexusClient, client_id: F.PlexusClient, sid: F.SignInFamily, email: F.PersonEmail, roles: [TenantRoles.Admin] }, { typ: F.AccessTokenType })
    }

    public async Console(principal: string): Promise<string>
    {
        return (await this.Sessions.Store.Issue(principal, TenantSessionClaims.Of(ServiceFixture.Tenant, principal + '@acme.test'))).Token
    }

    public Request(host: string, bearer?: string, cookie?: string): IncomingMessage
    {
        const headers: Record<string, string> = { host }
        if (bearer !== undefined)
        {
            headers.authorization = 'Bearer ' + bearer
        }
        if (cookie !== undefined)
        {
            headers.cookie = TenantSessions.CookieName + '=' + cookie
        }
        return { headers } as unknown as IncomingMessage
    }

    public static Roles(record: SessionRecord | null): { roles: readonly string[]; appRoles: readonly string[] } | undefined
    {
        return record === null ? undefined : { roles: record.Claims.Values(TenantSessionClaims.RolesClaim), appRoles: record.Claims.Values(TenantSessionClaims.AppRolesClaim) }
    }

    private RealmOf(tenantId: string): IDesktopTenantRealm | undefined
    {
        const F = ServiceFixture
        const idp = tenantId === F.Tenant ? this.Idp : tenantId === F.OtherTenant ? this.OtherIdp : undefined
        if (idp === undefined)
        {
            return undefined
        }
        return { Realm: async () => this.Reachable ? new DesktopRealm(idp.Issuer, idp.DiscoveryUrl, new FakeOidcHttpClient(idp)) : undefined, Advert: async () => undefined }
    }
}

describe('TenantServiceBearer: the console tenant realm\'s service tokens as automation sessions', () =>
{
    it('admits a service token of the console\'s own realm: Subject agent:<id>, the console tenant, kind automation, roles from the token only, no email', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const record = await fx.Gate.Current(fx.Request(F.AcmeHost, await fx.ServiceToken()))
        assert.ok(record !== null, 'a service session')
        assert.equal(record.Subject, AutomationPrincipal.ActorFor(F.ClientId))
        assert.equal(record.Subject, 'agent:coordinator')
        assert.equal(AutomationPrincipal.IsService(record), true)
        assert.equal(TenantSessionClaims.TenantOf(record), F.Tenant)
        assert.equal(TenantSessionClaims.KindOf(record), TenantSessionKind.Automation)
        assert.equal(record.Claims.First(TenantSessionClaims.EmailClaim), undefined)
        assert.deepEqual(F.Roles(record), { roles: [TenantRoles.Admin], appRoles: [TenantRoles.EnvironmentAdmin] })
        assert.equal(TenantSessionClaims.ViewOf(record)?.kind, TenantSessionKind.Automation)
    })

    it('takes exactly the token\'s roles: a non-owner principal gets no bridged environment-admin', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const record = await fx.Gate.Current(fx.Request(F.AcmeHost, await fx.ServiceToken({ roles: [], app_roles: undefined })))
        assert.ok(record !== null)
        assert.deepEqual(F.Roles(record), { roles: [], appRoles: [] })
    })

    it('a tenant with NO recorded owner: an automation session with no mapped role holds no admin (the bridge never fails open for it)', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        fx.Unowned()
        const record = await fx.Gate.Current(fx.Request(F.AcmeHost, await fx.ServiceToken({ roles: undefined, app_roles: undefined })))
        assert.ok(record !== null, 'still a service session, with no role')
        assert.deepEqual(F.Roles(record), { roles: [], appRoles: [] })
        // The human bridge is unchanged: a person's console session on the same unowned tenant still fails open to owner.
        const human = await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, await fx.Console(F.Member)))
        assert.deepEqual(F.Roles(human), { roles: [TenantRoles.Admin], appRoles: [] })
    })

    for (const [name, make] of [
        ['a wrong audience', (fx: ServiceFixture) => fx.ServiceToken({ aud: 'pragmatic-platform-admin' })],
        ['another tenant\'s realm (its issuer, its keys)', (fx: ServiceFixture) => fx.ServiceToken({}, {}, fx.OtherIdp)],
        ['another realm\'s issuer signed with this realm\'s key', (fx: ServiceFixture) => fx.ServiceToken({}, { issuer: ServiceFixture.OtherIssuer })],
        ['a desktop (person) token: sid, azp plexus, no pragmatic_principal', (fx: ServiceFixture) => fx.DesktopToken()],
        ['a token whose pragmatic_principal is not service', (fx: ServiceFixture) => fx.ServiceToken({ [ServiceFixture.PrincipalClaim]: 'person' })],
        ['an ID token (no at+jwt typ)', (fx: ServiceFixture) => fx.ServiceToken({}, { typ: 'JWT' })],
        ['an expired token', (fx: ServiceFixture) => fx.ServiceToken({}, { expSecondsFromNow: -5 })],
        ['a token living past the longest realm lifetime', (fx: ServiceFixture) => fx.ServiceToken({}, { expSecondsFromNow: 2 * 60 * 60 })],
        ['a subject that is not the service principal of its azp', (fx: ServiceFixture) => fx.ServiceToken({ sub: 'service:someone-else' })],
        ['no azp', (fx: ServiceFixture) => fx.ServiceToken({ azp: undefined })],
        ['an unsigned token', (fx: ServiceFixture) => Promise.resolve(fx.Idp.MintRawUnsigned({ sub: ServiceFixture.ServiceSubject, aud: ServiceFixture.Audience, azp: ServiceFixture.ClientId, [ServiceFixture.PrincipalClaim]: ServiceFixture.Service }))],
        ['not a JWS', () => Promise.resolve('not-a-token')],
    ] as const)
    {
        it(`refuses ${name}: no automation session`, async () =>
        {
            const fx = await ServiceFixture.Create()
            assert.equal(await fx.Gate.Current(fx.Request(ServiceFixture.AcmeHost, await make(fx))), null)
        })
    }

    it('refuses a token issued before the tenant record was created (the incarnation rule)', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const token = await fx.ServiceToken()
        fx.Recreated()
        assert.equal(await fx.Gate.Current(fx.Request(F.AcmeHost, token)), null)
    })

    it('refuses the console\'s service token on another tenant\'s host', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        assert.equal(await fx.Gate.Current(fx.Request(F.BetaHost, await fx.ServiceToken())), null)
    })

    it('never picks the realm from the token: a beta-realm token is checked against acme\'s realm only, so it is refused even on beta\'s host', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        assert.equal(await fx.Gate.Current(fx.Request(F.BetaHost, await fx.ServiceToken({}, {}, fx.OtherIdp))), null)
    })

    it('a service-marked stored session never authenticates through the cookie path', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const claims = AutomationPrincipal.Mark(TenantSessionClaims.Of(F.Tenant, undefined).With(TenantSessionClaims.KindClaim, [TenantSessionKind.Automation]))
        const forged = await fx.Sessions.Store.Issue(AutomationPrincipal.ActorFor(F.ClientId), claims)
        assert.equal(await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, forged.Token)), null)
        const marked = await fx.Sessions.Store.Issue(F.Member, AutomationPrincipal.Mark(TenantSessionClaims.Of(F.Tenant, 'm@acme.test')))
        assert.equal(await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, marked.Token)), null)
    })

    it('a service token that is presented but refused never falls back to a cookie on the same request (no silent person session)', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const cookie = await fx.Console(F.Owner)
        for (const refused of [await fx.ServiceToken({ aud: 'pragmatic-platform-admin' }), await fx.ServiceToken({}, { expSecondsFromNow: -5 }), await fx.ServiceToken({}, {}, fx.OtherIdp)])
        {
            assert.equal(await fx.Gate.Current(fx.Request(F.AcmeHost, refused, cookie)), null)
        }
        assert.notEqual(await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, cookie)), null, 'the cookie alone still signs the person in')
    })

    it('a request without a service token falls through to the console cookie, bridged exactly as before', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const owner = await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, await fx.Console(F.Owner)))
        assert.deepEqual(F.Roles(owner), { roles: [TenantRoles.Admin], appRoles: [] })
        assert.equal(TenantSessionClaims.KindOf(owner as SessionRecord), TenantSessionKind.Console)
        const member = await fx.Gate.Current(fx.Request(F.AcmeHost, undefined, await fx.Console(F.Member)))
        assert.deepEqual(F.Roles(member), { roles: [], appRoles: [TenantRoles.EnvironmentAdmin] })
        // A desktop (person) bearer next to the cookie changes nothing: it is no service token.
        const both = await fx.Gate.Current(fx.Request(F.AcmeHost, await fx.DesktopToken(), await fx.Console(F.Owner)))
        assert.deepEqual(F.Roles(both), { roles: [TenantRoles.Admin], appRoles: [] })
    })

    it('a service token while the realm cannot be reached throws TokenVerifierUnavailableError, which the console answers 503', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        const token = await fx.ServiceToken()
        fx.Reachable = false
        await assert.rejects(fx.Gate.Current(fx.Request(F.AcmeHost, token)), TokenVerifierUnavailableError)
        let status = 0
        const res = { headersSent: false, writeHead: (s: number) => { status = s; return res }, setHeader: () => res, end: () => res }
        new TenantConsoleProblems(() => undefined).Write(res as never, new TokenVerifierUnavailableError('down'))
        assert.equal(status, 503)
    })

    it('a person token is never even verified as a service token (no realm read): an unreachable realm does not break a desktop bearer request', async () =>
    {
        const F = ServiceFixture
        const fx = await F.Create()
        fx.Reachable = false
        assert.equal(await fx.Gate.Current(fx.Request(F.AcmeHost, await fx.DesktopToken())), null)
    })
})

describe('TenantSessionClaims: the automation kind', () =>
{
    it('names an automation session\'s kind, and a stored claim set without one stays Console', () =>
    {
        const C = TenantSessionClaims
        const automation = SessionClaims.From({ [C.TenantClaim]: 'acme', [C.KindClaim]: TenantSessionKind.Automation })
        assert.equal(TenantSessionKind.Automation, 'automation')
        assert.equal(C.KindOf({ Claims: automation } as SessionRecord), TenantSessionKind.Automation)
        assert.equal(C.KindOf({ Claims: SessionClaims.From({ [C.TenantClaim]: 'acme' }) } as SessionRecord), TenantSessionKind.Console)
    })
})
