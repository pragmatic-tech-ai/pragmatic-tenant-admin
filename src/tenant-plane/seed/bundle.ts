import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DelegationDepth } from '@pragmatic-tech-ai/pragmatic-identity'
import { OidcSettingKeys } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc'
import { NorthwindApp } from './compile.js'

export enum EnvKind
{
    Dev = 'dev',
    Demo = 'demo',
}

/** The numeric EnvironmentPurpose serialized into environments.json (Development = 0, Runtime = 1). */
export enum EnvironmentPurposeName
{
    Development = '0',
    Runtime = '1',
}

export type EnvDatabase = { connectionName: string; host: string; port: number; database: string; user: string; password: string; hostPort: number }
/** Tenant-IdP federation input: provider settings for the generic-oidc pack plus the raw client secret stored under secretRef. */
export type EnvOidc = { issuer: string; discoveryUrl: string; clientId: string; redirectUri: string; secretRef: string; secret: string }
export type EnvDefinition = { name: string; kind: EnvKind; environmentId: string; purpose: EnvironmentPurposeName; hostPort: number; database?: EnvDatabase }

/** Generates a pragmatic-server config bundle (master key, secrets, environments, realm config, demo app) for one environment. */
export class BundleBuilder
{
    private static readonly MasterKeyFile = 'master.key'
    private static readonly SecretsFile = 'provisioned-secrets.json'
    private static readonly EnvironmentsFile = 'environments.json'
    private static readonly RealmConfigFile = 'realm-config.json'
    private static readonly ApplicationFile = 'application.json'
    public static readonly SecurityModelFile = 'security-model.json'
    public static readonly UsersFile = 'users.json'
    private static readonly DataDir = 'data'
    private static readonly SeedDir = 'seed'
    private static readonly IdentityDir = 'identity'
    private static readonly PackagesDir = 'packages'
    private static readonly ApplicationsDir = 'applications'
    public static readonly AdminSecretSuffix = '-admin-pw'
    private static readonly PrincipalSecretSuffix = '-pw'
    /** The bootstrap local admin every bundle creates (the Owner the control plane signs in as). */
    public static readonly AdminPrincipalId = 'admin'
    public static readonly AdminEmailPrefix = 'admin@'
    public static readonly AdminEmailSuffix = '.test'
    private static readonly LocalPackId = 'local'
    private static readonly GenericOidcPackId = 'generic-oidc'
    private static readonly Utf8 = 'utf8'
    private static readonly HexEncoding = 'hex'
    private static readonly Newline = '\n'
    private static readonly BadUserEntryPrefix = 'users.json entry missing principalId: '
    private static readonly SqlAdapter = 'sql'
    private static readonly PathSep = '/'
    private static readonly DbSecretSuffix = '/password'
    private static readonly KeyBytes = 32
    private static readonly SecretBytes = 24
    private static readonly FullAuthzDepth = 2
    private static readonly Indent = 2
    /** The package's environments/ folder (this module sits in src/seed/ or dist/seed/): `<env>/seed` per environment. */
    private static readonly SeedRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'environments')

    /** The seed folder of a named environment this package ships (`environments/<name>/seed`: users, security model). */
    public static SeedDirOf(name: string): string
    {
        return join(BundleBuilder.SeedRoot, name, BundleBuilder.SeedDir)
    }

    public static async Generate(def: EnvDefinition, bundleDir: string, explicitSeedDir?: string, oidc?: EnvOidc): Promise<void>
    {
        mkdirSync(bundleDir, { recursive: true })
        const seedDir = explicitSeedDir ?? BundleBuilder.SeedDirOf(def.name)
        BundleBuilder.WriteMasterKey(bundleDir)
        BundleBuilder.WriteSecrets(def, bundleDir, seedDir, oidc)
        BundleBuilder.WriteEnvironments(def, bundleDir)
        const environmentDir = join(bundleDir, BundleBuilder.DataDir, def.environmentId)
        BundleBuilder.WriteRealmConfig(def, environmentDir, seedDir, oidc)
        if (def.kind === EnvKind.Demo)
        {
            await BundleBuilder.WriteDemoApplication(environmentDir)
        }
    }

    private static WriteMasterKey(bundleDir: string): void
    {
        const path = join(bundleDir, BundleBuilder.MasterKeyFile)
        if (!existsSync(path))
        {
            writeFileSync(path, randomBytes(BundleBuilder.KeyBytes))
        }
    }

    private static WriteSecrets(def: EnvDefinition, bundleDir: string, seedDir: string, oidc?: EnvOidc): void
    {
        const path = join(bundleDir, BundleBuilder.SecretsFile)
        if (existsSync(path))
        {
            if (oidc)
            {
                const existing = JSON.parse(readFileSync(path, BundleBuilder.Utf8)) as Record<string, string>
                existing[oidc.secretRef] = oidc.secret
                BundleBuilder.WriteJson(path, existing)
            }
            return
        }
        const secrets: Record<string, string> = {}
        secrets[def.environmentId + BundleBuilder.AdminSecretSuffix] = BundleBuilder.RandomSecret()
        for (const principalId of BundleBuilder.UserPrincipals(seedDir))
        {
            secrets[principalId + BundleBuilder.PrincipalSecretSuffix] = BundleBuilder.RandomSecret()
        }
        if (def.database)
        {
            secrets[BundleBuilder.DbSecretRef(def, def.database)] = def.database.password
        }
        if (oidc)
        {
            secrets[oidc.secretRef] = oidc.secret
        }
        BundleBuilder.WriteJson(path, secrets)
    }

    public static DbSecretRef(def: EnvDefinition, db: EnvDatabase): string
    {
        return def.environmentId + BundleBuilder.PathSep + db.connectionName + BundleBuilder.DbSecretSuffix
    }

    private static UserPrincipals(seedDir: string): string[]
    {
        const path = join(seedDir, BundleBuilder.UsersFile)
        if (!existsSync(path))
        {
            return []
        }
        const list = JSON.parse(readFileSync(path, BundleBuilder.Utf8)) as { principalId?: unknown }[]
        return list.map(entry =>
        {
            if (typeof entry?.principalId !== 'string' || entry.principalId === '')
            {
                throw new Error(BundleBuilder.BadUserEntryPrefix + JSON.stringify(entry))
            }
            return entry.principalId
        })
    }

    private static WriteEnvironments(def: EnvDefinition, bundleDir: string): void
    {
        const environments: Record<string, unknown> = {}
        const environment: Record<string, unknown> = {
            displayName: def.environmentId,
            purpose: Number(def.purpose),
            bootstrap: {
                adminEmail: BundleBuilder.AdminEmailPrefix + def.environmentId + BundleBuilder.AdminEmailSuffix,
                adminPrincipalId: BundleBuilder.AdminPrincipalId,
                adminPasswordRef: def.environmentId + BundleBuilder.AdminSecretSuffix,
                ownerGrant: true,
            },
            connectorsPolicy: { adapterAllowlist: [], catalogOnly: true, allowProviderOverride: false, providerAllowlist: [] },
        }
        if (def.database)
        {
            const db = def.database
            const policy = environment.connectorsPolicy as { adapterAllowlist: string[] }
            policy.adapterAllowlist = [BundleBuilder.SqlAdapter]
            const connections: Record<string, unknown> = {}
            connections[db.connectionName] = { settings: { host: db.host, port: String(db.port), database: db.database, user: db.user }, secretRef: BundleBuilder.DbSecretRef(def, db) }
            environment.connections = connections
        }
        environments[def.environmentId] = environment
        BundleBuilder.WriteJson(join(bundleDir, BundleBuilder.EnvironmentsFile), { environments })
    }

    /** Matches FileRealmConfigStore: { configs: { <environmentId>: record } }, Map fields serialized as entry arrays. */
    private static WriteRealmConfig(def: EnvDefinition, environmentDir: string, seedDir: string, oidc?: EnvOidc): void
    {
        const identityDir = join(environmentDir, BundleBuilder.IdentityDir)
        mkdirSync(identityDir, { recursive: true })
        const record: Record<string, unknown> = {
            packId: oidc ? BundleBuilder.GenericOidcPackId : BundleBuilder.LocalPackId,
            delegationDepth: oidc ? DelegationDepth.AuthnDirectory : BundleBuilder.FullAuthzDepth,
            providerSettings: oidc ? BundleBuilder.OidcProviderSettings(oidc) : [],
            groupRoleMap: [],
            claimsMapping: [],
        }
        const modelPath = join(seedDir, BundleBuilder.SecurityModelFile)
        if (existsSync(modelPath))
        {
            record.securityModel = JSON.parse(readFileSync(modelPath, BundleBuilder.Utf8))
        }
        const configs: Record<string, unknown> = {}
        configs[def.environmentId] = record
        BundleBuilder.WriteJson(join(identityDir, BundleBuilder.RealmConfigFile), { configs })
    }

    private static OidcProviderSettings(oidc: EnvOidc): Array<[string, string]>
    {
        return [
            [OidcSettingKeys.Issuer, oidc.issuer],
            [OidcSettingKeys.DiscoveryUrl, oidc.discoveryUrl],
            [OidcSettingKeys.ClientId, oidc.clientId],
            [OidcSettingKeys.RedirectUri, oidc.redirectUri],
            [OidcSettingKeys.SecretRef, oidc.secretRef],
        ]
    }

    private static async WriteDemoApplication(environmentDir: string): Promise<void>
    {
        await NorthwindApp.Compile(join(environmentDir, BundleBuilder.PackagesDir))
        const appDir = join(environmentDir, BundleBuilder.ApplicationsDir, NorthwindApp.AppName)
        mkdirSync(appDir, { recursive: true })
        BundleBuilder.WriteJson(join(appDir, BundleBuilder.ApplicationFile), {
            name: NorthwindApp.AppName,
            version: NorthwindApp.Version,
            packages: [{ id: NorthwindApp.Id, version: NorthwindApp.Version }],
        })
    }

    private static RandomSecret(): string
    {
        return randomBytes(BundleBuilder.SecretBytes).toString(BundleBuilder.HexEncoding)
    }

    private static WriteJson(path: string, value: unknown): void
    {
        writeFileSync(path, JSON.stringify(value, null, BundleBuilder.Indent) + BundleBuilder.Newline)
    }
}
