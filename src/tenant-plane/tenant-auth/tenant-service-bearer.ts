import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { AutomationPrincipal, SessionClaims, SessionPolicy, SessionRecord, type IServiceTokenAuthenticator } from '@pragmatic-tech-ai/pragmatic-app-host'
import { RealmTokenVerifier, TokenVerifierUnavailableError, type IRealmTokenVerifier, type RealmTokenPrincipal } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc'
import type { DesktopRealm, IDesktopRealmDirectory } from './desktop-realm-sign-in.js'
import { TenantOidcClients } from './tenant-oidc-clients.js'
import { TenantSessionClaims, TenantSessionKind } from './tenant-sessions.js'

/** Builds the verifier of the console tenant's realm for service tokens (tests swap the clock). */
export type ServiceVerifierFactory = (realm: DesktopRealm) => IRealmTokenVerifier

/** Overrides of the service bearer's defaults (tests: a clock, a verifier). */
export interface TenantServiceBearerOptions
{
    readonly VerifierFor?: ServiceVerifierFactory
    readonly NowMs?: () => number
}

/**
 * The tenant console's service-token authenticator (agentic identities, Lane C3b): a realm service access token of THIS
 * console's tenant (a service account the tenant's admin created in the tenant's realm, B1) as an automation session.
 *
 * The realm is always the console's own (`tenantId`, ConsoleTenantId), resolved exactly as the desktop bearer resolves it
 * (the tenant's IdP connection: the issuer, discovery over the internal origin, the connection's CA); it is never picked
 * from the token. A token is checked with RealmTokenVerifier against that realm: the issuer exactly, the realm's keys,
 * audience `pragmatic-tenant-admin`, header `typ` `at+jwt`, 60 s skew, and `exp` still ahead with a lifetime no longer
 * than the realm's longest. Unlike the desktop verifier it requires no `sid` and no `azp` of `plexus` (a service token
 * has neither); instead the verified `pragmatic_principal` must be `service`, and the subject must be the service
 * principal of its `azp` (`service:<azp>`, the realm's one shape for it).
 *
 * The session it answers is transient (never stored): Subject `agent:<azp>`, marked a service principal
 * (AutomationPrincipal), the console's tenant, kind `automation`, and the `roles` / this application's `app_roles` the
 * token carries — those only: TenantSessionGate never bridges an automation session (2026-11-25 design Q14), so a
 * principal the realm maps no role to holds none. It has no email, so the audit names it `agent:<azp>`, never a person.
 * Its id is `service:` and a digest (never a stored session's bare digest), so a socket ticket of it redeems to nothing.
 *
 * Only a bearer whose (unverified) payload claims to be a service token is verified at all: a person's desktop bearer,
 * or any other bearer, is answered null without reading the realm, so an unreachable realm never troubles those requests;
 * acceptance always rests on the verified claims. A service token while the realm cannot be reached throws
 * TokenVerifierUnavailableError (the console answers 503). The token is never logged.
 */
export class TenantServiceBearer implements IServiceTokenAuthenticator
{
    public static readonly Audience = TenantOidcClients.Application
    public static readonly AccessTokenType = 'at+jwt'
    public static readonly SkewSeconds = 60
    /** The longest access token lifetime a realm may set (pragmatic-tenant-idp `tokens.accessTokenLifetime`, 1m-60m;
     *  a service token lives 300 s). */
    public static readonly MaxLifetimeMs = 60 * 60 * 1000
    /** The prefix of a service session's id (a stored session's id is a bare digest, a realm desktop one `realm:`). */
    public static readonly IdPrefix = 'service:'
    private static readonly PrincipalClaim = 'pragmatic_principal'
    private static readonly ServiceValue = 'service'
    /** The realm's subject of a service account: `service:<client id>` (pragmatic-tenant-idp). */
    private static readonly ServiceSubjectPrefix = 'service:'
    private static readonly ExpClaim = 'exp'
    private static readonly IatClaim = 'iat'
    private static readonly JtiClaim = 'jti'
    private static readonly AuthorizationHeader = 'authorization'
    private static readonly BearerPrefix = 'bearer '
    private static readonly JwsPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
    private static readonly JwsSeparator = '.'
    private static readonly PayloadIndex = 1
    private static readonly Base64Url = 'base64url'
    private static readonly Utf8 = 'utf8'
    private static readonly HashAlgorithm = 'sha256'
    private static readonly HexEncoding = 'hex'
    private static readonly MsPerSecond = 1000
    private static readonly NoValue = ''
    private static readonly UnreachableRealm = 'the console tenant realm has no IdP connection'
    private static readonly UnusableRealm = 'the console tenant realm address is not usable'

    /** The verifier of the console tenant's realm, kept per realm address (its key and discovery caches). */
    private known: { key: string; verifier: IRealmTokenVerifier } | undefined
    private readonly verifierFor: ServiceVerifierFactory
    private readonly nowMs: () => number

    public constructor(
        private readonly realms: Pick<IDesktopRealmDirectory, 'For'>,
        /** The console's one tenant: the only realm a service token is ever checked against. */
        private readonly tenantId: string,
        options: TenantServiceBearerOptions = {})
    {
        this.verifierFor = options.VerifierFor ?? (realm => TenantServiceBearer.VerifierOf(realm))
        this.nowMs = options.NowMs ?? Date.now
    }

    /** The verifier a console checks its realm's service tokens with: no `sid`, no `azp` restriction (see the class). */
    public static VerifierOf(realm: DesktopRealm, now?: () => Date): IRealmTokenVerifier
    {
        const S = TenantServiceBearer
        return new RealmTokenVerifier({
            Issuer: realm.Issuer,
            DiscoveryUrl: realm.DiscoveryUrl,
            Http: realm.Http,
            Audience: [S.Audience],
            Type: S.AccessTokenType,
            ClockSkewSeconds: S.SkewSeconds,
            Now: now,
        })
    }

    /** Whether a bearer's unverified payload claims to be a service token (only those are verified; see the class). */
    public static ClaimsService(token: string): boolean
    {
        const S = TenantServiceBearer
        if (!S.JwsPattern.test(token))
        {
            return false
        }
        try
        {
            const payload: unknown = JSON.parse(Buffer.from(token.split(S.JwsSeparator)[S.PayloadIndex] ?? S.NoValue, S.Base64Url).toString(S.Utf8))
            return typeof payload === 'object' && payload !== null && (payload as Record<string, unknown>)[S.PrincipalClaim] === S.ServiceValue
        }
        catch
        {
            return false
        }
    }

    public async Authenticate(req: IncomingMessage): Promise<SessionRecord | null>
    {
        const token = TenantServiceBearer.BearerToken(req)
        if (token === null || !TenantServiceBearer.ClaimsService(token))
        {
            return null
        }
        const tenantRealm = this.realms.For(this.tenantId)
        if (tenantRealm === undefined)
        {
            return null
        }
        const principal = await (await this.Verifier(await tenantRealm.Realm())).Verify(token)
        return principal === undefined ? null : this.RecordOf(principal)
    }

    private async Verifier(realm: DesktopRealm | undefined): Promise<IRealmTokenVerifier>
    {
        if (realm === undefined)
        {
            throw new TokenVerifierUnavailableError(TenantServiceBearer.UnreachableRealm)
        }
        if (this.known !== undefined && this.known.key === realm.Key)
        {
            return this.known.verifier
        }
        let verifier: IRealmTokenVerifier
        try
        {
            verifier = this.verifierFor(realm)
        }
        catch
        {
            // An address the verifier refuses (not https): the realm cannot be checked now.
            throw new TokenVerifierUnavailableError(TenantServiceBearer.UnusableRealm)
        }
        this.known = { key: realm.Key, verifier }
        return verifier
    }

    /** The automation session of a verified token, or null when it is not a live service token of the realm's shape. */
    private RecordOf(principal: RealmTokenPrincipal): SessionRecord | null
    {
        const S = TenantServiceBearer
        const exp = principal.Claims[S.ExpClaim]
        const iat = principal.Claims[S.IatClaim]
        const clientId = principal.AuthorizedParty
        if (principal.Claims[S.PrincipalClaim] !== S.ServiceValue
            || clientId === undefined || clientId.length === 0 || principal.Subject !== S.ServiceSubjectPrefix + clientId
            || typeof exp !== 'number' || typeof iat !== 'number'
            || exp * S.MsPerSecond <= this.nowMs() || (exp - iat) * S.MsPerSecond > S.MaxLifetimeMs)
        {
            return null
        }
        const C = TenantSessionClaims
        // The token's roles only (no bridge, no email): who the realm maps the principal to is what it holds here.
        const claims = AutomationPrincipal.Mark(SessionClaims.From({
            [C.TenantClaim]: this.tenantId,
            [C.KindClaim]: TenantSessionKind.Automation,
            [C.RolesClaim]: principal.Roles.TenantRoles,
            [C.AppRolesClaim]: principal.Roles.RolesOf(S.Audience),
        }))
        const issuedAt = new Date(iat * S.MsPerSecond)
        const expiresAt = new Date(exp * S.MsPerSecond)
        const jti = principal.Claims[S.JtiClaim]
        const id = S.IdPrefix + createHash(S.HashAlgorithm).update(JSON.stringify([this.tenantId, clientId, typeof jti === 'string' ? jti : iat])).digest(S.HexEncoding)
        return new SessionRecord(id, AutomationPrincipal.ActorFor(clientId), claims, issuedAt, expiresAt, issuedAt, new SessionPolicy(Math.max(0, expiresAt.getTime() - issuedAt.getTime())))
    }

    /** The bearer token on the `authorization` header, or null when it is absent or not a `Bearer` credential. */
    private static BearerToken(req: IncomingMessage): string | null
    {
        const S = TenantServiceBearer
        const header = req.headers[S.AuthorizationHeader]
        const value = Array.isArray(header) ? header[0] : header
        if (value === undefined || !value.toLowerCase().startsWith(S.BearerPrefix))
        {
            return null
        }
        const token = value.slice(S.BearerPrefix.length).trim()
        return token.length === 0 ? null : token
    }
}
