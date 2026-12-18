import * as https from 'node:https';

/** Non-2xx reply from the IdP admin API. Carries only status + server error code, never request data. */
export class IdpAdminError extends Error
{
    private static readonly Prefix = 'IdP admin request failed with status ';
    private static readonly ErrorName = 'IdpAdminError';
    private static readonly SafeCode = /^[\w.-]+$/;
    private static readonly CodeSeparator = ': ';

    public static IsSafe(code: string): boolean
    {
        return IdpAdminError.SafeCode.test(code);
    }

    public constructor(public readonly Status: number, public readonly Code?: string)
    {
        super(IdpAdminError.Prefix + Status + (Code === undefined ? '' : IdpAdminError.CodeSeparator + Code));
        this.name = IdpAdminError.ErrorName;
    }
}

/** Network-level failure (refused, timeout, reset). Carries only a fixed label and the Node error code. */
export class IdpAdminTransportError extends Error
{
    private static readonly Label = 'IdP admin transport failure';
    private static readonly ErrorName = 'IdpAdminTransportError';
    private static readonly Separator = ': ';
    private static readonly UnknownCode = 'UNKNOWN';

    public constructor(public readonly Code: string)
    {
        super(IdpAdminTransportError.Label + IdpAdminTransportError.Separator + Code);
        this.name = IdpAdminTransportError.ErrorName;
    }

    public static From(err: unknown): IdpAdminTransportError
    {
        const code = (err as { code?: unknown } | null)?.code;
        return new IdpAdminTransportError(typeof code === 'string' && /^[\w]+$/.test(code) ? code : IdpAdminTransportError.UnknownCode);
    }
}

export interface IdpAdminAccount
{
    email: string;
    principalId: string;
    displayName: string;
    password: string;
}

export interface IdpAdminClientRegistration
{
    clientId: string;
    redirectUris: readonly string[];
    secret: string;
}

export interface IdpAdminClientOptions
{
    baseUrl: string;
    adminToken: string;
    ca: string | Buffer;
}

/**
 * A realm identity source kind, as the IdP admin API names it on `…/sources/{kind}`. Mirrors the IdP's own source
 * kinds; a realm configures each at most once. `Pragmatic` is the central-login upstream and the federated-parent link.
 */
export enum IdpRealmSource
{
    Local = 'local',
    Google = 'google',
    Entra = 'entra',
    Oidc = 'oidc',
    Pragmatic = 'pragmatic',
    IdentityPlatform = 'identityPlatform',
    /** The federated parent link (T-A2): an OIDC upstream with a per-org issuer the tenant realm delegates human login to. */
    Parent = 'parent',
}

/** What a role mapping's member names: a local account, a single federated subject, or a federated group. */
export enum IdpRoleMemberKind
{
    Account = 'account',
    SourceUser = 'source-user',
    SourceGroup = 'source-group',
}

/** A realm role mapping: the realm role a member is granted. `source` is the source id for the federated kinds (omitted for `account`). */
export interface IdpRoleMapping
{
    role: string;
    member: { kind: IdpRoleMemberKind; source?: string; value: string };
}

/**
 * A source's settings document: the source's options object. A secret the source needs is given as a
 * `secret:realm/<name>` reference whose value is stored first with {@link IdpAdminClient.PutSecret}; the IdP validates
 * the document and resolves the references, so nothing is persisted when it does not validate.
 */
export type IdpSourceSettings = Record<string, unknown>;

/** A realm and the ids of the sources it carries after a source change. */
export interface IdpRealmSources
{
    realmId: string;
    sources: readonly string[];
}

/** Typed HTTPS client for the IdP `/_admin/` provisioning API; trusts only the supplied CA. */
export class IdpAdminClient
{
    private static readonly RealmsPath = '/_admin/realms/';
    private static readonly AccountsSuffix = '/accounts';
    private static readonly ClientsSuffix = '/clients';
    private static readonly SourcesSuffix = '/sources';
    private static readonly SecretsSuffix = '/secrets';
    private static readonly MappingsSuffix = '/role-mappings';
    private static readonly RoleField = 'role';
    private static readonly MemberField = 'member';
    private static readonly KindField = 'kind';
    private static readonly SourceField = 'source';
    private static readonly PasswordSuffix = '/password';
    private static readonly PutMethod = 'PUT';
    private static readonly PostMethod = 'POST';
    private static readonly DeleteMethod = 'DELETE';
    private static readonly PathSeparator = '/';
    private static readonly AuthorizationHeader = 'Authorization';
    private static readonly ContentTypeHeader = 'Content-Type';
    private static readonly ContentLengthHeader = 'Content-Length';
    private static readonly BearerPrefix = 'Bearer ';
    private static readonly JsonType = 'application/json';
    private static readonly Utf8 = 'utf8';
    private static readonly ErrorField = 'error';
    private static readonly ValueField = 'value';
    private static readonly RealmIdField = 'realmId';
    private static readonly SourcesField = 'sources';
    private static readonly OkMin = 200;
    private static readonly OkMax = 300;
    private static readonly DefaultPort = 443;
    private static readonly TimeoutMs = 10000;
    private static readonly TimeoutCode = 'ETIMEDOUT';

    private readonly agent: https.Agent;
    private readonly base: URL;

    public constructor(private readonly opts: IdpAdminClientOptions)
    {
        this.agent = new https.Agent({ ca: opts.ca });
        this.base = new URL(opts.baseUrl);
    }

    public async EnsureRealm(tenantId: string, displayName: string): Promise<void>
    {
        await this.Request(IdpAdminClient.PutMethod, this.RealmPath(tenantId), { displayName });
    }

    public async SeedAccount(tenantId: string, account: IdpAdminAccount): Promise<void>
    {
        await this.Request(IdpAdminClient.PostMethod, this.RealmPath(tenantId) + IdpAdminClient.AccountsSuffix,
            { email: account.email, principalId: account.principalId, displayName: account.displayName, password: account.password });
    }

    /** Replaces an account's password; IdpAdminError 404 `unknown_account` when the realm has no such principal. */
    public async ResetPassword(tenantId: string, principalId: string, password: string): Promise<void>
    {
        await this.Request(IdpAdminClient.PostMethod,
            this.RealmPath(tenantId) + IdpAdminClient.AccountsSuffix + IdpAdminClient.PathSeparator + encodeURIComponent(principalId) + IdpAdminClient.PasswordSuffix,
            { password });
    }

    public async RegisterClient(tenantId: string, client: IdpAdminClientRegistration): Promise<void>
    {
        await this.Request(IdpAdminClient.PostMethod, this.RealmPath(tenantId) + IdpAdminClient.ClientsSuffix,
            { clientId: client.clientId, redirectUris: client.redirectUris, secret: client.secret });
    }

    public async DeregisterClient(tenantId: string, clientId: string): Promise<void>
    {
        await this.Request(IdpAdminClient.DeleteMethod,
            this.RealmPath(tenantId) + IdpAdminClient.ClientsSuffix + IdpAdminClient.PathSeparator + encodeURIComponent(clientId));
    }

    /**
     * Sets a realm's identity source live, no restart (the client side of the IdP's `PUT …/sources/{kind}`): the realm
     * reopens on the merged settings and the resulting source ids are returned. Local sign-in is never silently dropped.
     * Store any secret the settings reference with {@link PutSecret} first. `IdpAdminError`: 400 `invalid_source` (the
     * settings do not validate), 409 `realm_file_configured` (the realm is configured by a file, not at runtime),
     * 503 `secrets_home_unavailable`.
     */
    public async ConfigureSource(tenantId: string, source: IdpRealmSource, settings: IdpSourceSettings): Promise<IdpRealmSources>
    {
        const body = await this.Request(IdpAdminClient.PutMethod,
            this.RealmPath(tenantId) + IdpAdminClient.SourcesSuffix + IdpAdminClient.PathSeparator + encodeURIComponent(source), settings);
        return IdpAdminClient.ParseSources(body);
    }

    /** Removes a realm's identity source live; idempotent (a source the realm does not carry simply stays absent). */
    public async RemoveSource(tenantId: string, source: IdpRealmSource): Promise<IdpRealmSources>
    {
        const body = await this.Request(IdpAdminClient.DeleteMethod,
            this.RealmPath(tenantId) + IdpAdminClient.SourcesSuffix + IdpAdminClient.PathSeparator + encodeURIComponent(source));
        return IdpAdminClient.ParseSources(body);
    }

    /** Stores one realm secret (a `secret:realm/<name>` reference a source's settings resolve to) in the realm's secrets store. */
    public async PutSecret(tenantId: string, name: string, value: string): Promise<void>
    {
        await this.Request(IdpAdminClient.PutMethod,
            this.RealmPath(tenantId) + IdpAdminClient.SecretsSuffix + IdpAdminClient.PathSeparator + encodeURIComponent(name),
            { [IdpAdminClient.ValueField]: value });
    }

    /**
     * Grants a realm role to a member (the client side of the IdP's `POST …/role-mappings`). Idempotent: a mapping the
     * realm already holds is accepted and left as it is. Used to map an org parent group to the tenant `admin` role.
     */
    public async AddRoleMapping(tenantId: string, mapping: IdpRoleMapping): Promise<void>
    {
        await this.Request(IdpAdminClient.PostMethod, this.RealmPath(tenantId) + IdpAdminClient.MappingsSuffix, {
            [IdpAdminClient.RoleField]: mapping.role,
            [IdpAdminClient.MemberField]: {
                [IdpAdminClient.KindField]: mapping.member.kind,
                [IdpAdminClient.SourceField]: mapping.member.source,
                [IdpAdminClient.ValueField]: mapping.member.value,
            },
        });
    }

    private RealmPath(tenantId: string): string
    {
        return IdpAdminClient.RealmsPath + encodeURIComponent(tenantId);
    }

    private Request(method: string, urlPath: string, body?: unknown): Promise<string>
    {
        const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), IdpAdminClient.Utf8);
        const headers: Record<string, string | number> = { [IdpAdminClient.AuthorizationHeader]: IdpAdminClient.BearerPrefix + this.opts.adminToken };
        if (payload !== undefined)
        {
            headers[IdpAdminClient.ContentTypeHeader] = IdpAdminClient.JsonType;
            headers[IdpAdminClient.ContentLengthHeader] = payload.length;
        }
        return new Promise<string>((resolve, reject) =>
        {
            const req = https.request({
                agent: this.agent,
                host: this.base.hostname,
                port: Number(this.base.port) || IdpAdminClient.DefaultPort,
                path: urlPath,
                method,
                headers
            }, res =>
            {
                const chunks: Buffer[] = [];
                res.on('data', (c: Buffer) => chunks.push(c));
                res.on('end', () =>
                {
                    const status = res.statusCode ?? 0;
                    const text = Buffer.concat(chunks).toString(IdpAdminClient.Utf8);
                    if (status >= IdpAdminClient.OkMin && status < IdpAdminClient.OkMax)
                    {
                        resolve(text);
                        return;
                    }
                    reject(new IdpAdminError(status, IdpAdminClient.ParseCode(text)));
                });
                res.on('error', err => reject(IdpAdminTransportError.From(err)));
            });
            req.setTimeout(IdpAdminClient.TimeoutMs, () =>
            {
                req.destroy();
                reject(new IdpAdminTransportError(IdpAdminClient.TimeoutCode));
            });
            req.on('error', err => reject(IdpAdminTransportError.From(err)));
            if (payload === undefined)
            {
                req.end();
            }
            else
            {
                req.end(payload);
            }
        });
    }

    private static ParseSources(text: string): IdpRealmSources
    {
        const record = IdpAdminClient.AsRecord(IdpAdminClient.ParseJson(text));
        const realmId = record?.[IdpAdminClient.RealmIdField];
        const sources = record?.[IdpAdminClient.SourcesField];
        return {
            realmId: typeof realmId === 'string' ? realmId : '',
            sources: Array.isArray(sources) ? sources.filter((s): s is string => typeof s === 'string') : []
        };
    }

    private static AsRecord(value: unknown): Record<string, unknown> | undefined
    {
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
    }

    private static ParseJson(text: string): unknown
    {
        try
        {
            return JSON.parse(text);
        }
        catch
        {
            return undefined;
        }
    }

    private static ParseCode(text: string): string | undefined
    {
        try
        {
            const parsed: unknown = JSON.parse(text);
            if (typeof parsed === 'object' && parsed !== null)
            {
                const code = (parsed as Record<string, unknown>)[IdpAdminClient.ErrorField];
                return typeof code === 'string' && IdpAdminError.IsSafe(code) ? code : undefined;
            }
        }
        catch
        {
            return undefined;
        }
        return undefined;
    }
}
