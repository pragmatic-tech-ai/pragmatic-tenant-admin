import { randomBytes } from 'node:crypto'
import { BundleBuilder } from './seed/bundle.js'
import type { EnvironmentRecord } from './environment-record.js'
import type { HiveRecord } from './platform-records.js'
import { EnvServerSeedSource } from './env-server-seed.js'
import type { EnvironmentRealmSecrets } from './environment-realm-secrets.js'
import { InClusterRegistry } from './in-cluster-registry.js'
import type { IngressTls } from './ingress-tls.js'
import { TemplateCatalog } from './template-catalog.js'

/** A provisioned Postgres sidecar; the password is referenced by secret name only. */
export type WorkloadDatabase = {
    image: string
    user: string
    database: string
    passwordRef: string
}

/**
 * The hive's one `pragmatic-postgres` (a chart-installed management engine, C3.2): the console provisions the environment's
 * database and role on it (IEnvironmentDatabaseProvisioner) and the server reads its URL from this Secret's `database-url`
 * in the environment namespace (EnvironmentHiveDatabase). The only form an environment takes: no sidecar runs in the server's pod.
 */
export type WorkloadServerDatabase = {
    UrlSecretName: string
}

/** What a chart-installed engine runs every environment with: the release's server and unpacker images, by digest, and its IngressClass. */
export type EngineEnvironment = {
    ServerImage: string
    UiUnpackImage: string
    /** The chart's `ingress.className`; undefined: the cluster's default class. */
    IngressClass?: string
    /** The realm's secrets home the environments' servers read `secret:realm/...` from (2.5); undefined: none (file only). */
    RealmSecrets?: EnvironmentRealmSecrets
    /**
     * The host the release images are pulled from instead of `ghcr.io` (C3.5: the platform's image proxy,
     * `registry.pragmatic-tech.ai`, for an enrolled hive); only the host moves, the repository and digest stay the release's.
     * Undefined: the images as named.
     */
    ImageRegistry?: string
}

/**
 * An environment's database on the hive's Postgres: database and role `env_<name>` (dashes become underscores), its URL on
 * the `pragmatic-postgres` Service of the engine's namespace, and the Secret `<env>-database` (keys `password`,
 * `database-url`) the console writes in the environment namespace. The one home of these names.
 */
export class EnvironmentHiveDatabase
{
    public static readonly PasswordKey = 'password'
    public static readonly UrlKey = 'database-url'
    /** The hive Postgres Service of a chart-installed engine (the chart's `pragmatic-postgres` in `pragmatic-system`): its one home. */
    public static readonly ServiceHost = 'pragmatic-postgres.pragmatic-system.svc'
    public static readonly Port = 5432
    /** PostgreSQL identifiers: at most 63 bytes, starting with a letter or underscore. */
    public static readonly NamePattern = /^[a-z_][a-z0-9_]{0,62}$/
    private static readonly NamePrefix = 'env_'
    private static readonly SecretSuffix = '-database'
    private static readonly Dash = /-/g
    private static readonly Underscore = '_'
    private static readonly UrlScheme = 'postgres://'
    private static readonly UserSeparator = ':'
    private static readonly HostSeparator = '@'
    private static readonly PathSeparator = '/'
    private static readonly PasswordBytes = 24
    private static readonly PasswordEncoding = 'base64url'
    private static readonly BadNamePrefix = 'environment name does not make a PostgreSQL identifier: '

    private constructor()
    {
    }

    /** `env_<name>` (dashes to underscores), both the database and the role; refused when it is no identifier. */
    public static NameOf(environmentName: string): string
    {
        const E = EnvironmentHiveDatabase
        const name = E.NamePrefix + environmentName.replace(E.Dash, E.Underscore)
        if (!E.NamePattern.test(name))
        {
            throw new Error(E.BadNamePrefix + environmentName)
        }
        return name
    }

    /** The environment's database Secret in its namespace: `<env>-database`. */
    public static SecretNameOf(environmentName: string): string
    {
        return environmentName + EnvironmentHiveDatabase.SecretSuffix
    }

    /** The env server's URL for the role password, on the hive Postgres Service. */
    public static UrlOf(environmentName: string, password: string): string
    {
        const name = EnvironmentHiveDatabase.NameOf(environmentName)
        return EnvironmentHiveDatabase.UrlFor(name, name, password)
    }

    /** Any role's URL on the hive Postgres Service (the engine's applications and the superuser use it too): one URL form. */
    public static UrlFor(role: string, database: string, password: string): string
    {
        const E = EnvironmentHiveDatabase
        return E.UrlScheme + encodeURIComponent(role) + E.UserSeparator + encodeURIComponent(password) + E.HostSeparator + E.ServiceHost + E.UserSeparator + String(E.Port) + E.PathSeparator + encodeURIComponent(database)
    }

    /** A random role password (URL-safe). */
    public static NewPassword(): string
    {
        return randomBytes(EnvironmentHiveDatabase.PasswordBytes).toString(EnvironmentHiveDatabase.PasswordEncoding)
    }
}

/** The IngressClass an environment's Ingress names: `Name`, or none (the cluster's default class) when Name is undefined. */
export type IngressClassChoice = { Name: string | undefined }

/** In-cluster OIDC federation of a served environment: its browser host base domain and the ca.crt-only Secret it trusts the IdP through. */
export type WorkloadFederation = {
    baseDomain: string
    /** Secret holding ONLY the public CA certificate (key ca.crt); never the IdP server key. */
    caSecretName: string
    /** The console's Ingress TLS choice; absent -> the controller's default certificate. */
    ingressTls?: IngressTls
    /** The engine chart's IngressClass choice; absent: `nginx`, as the push-installed hive's console always named it. */
    ingressClass?: IngressClassChoice
}

/** The app artifact an environment's pod pulls and verifies: registry coordinates, pinned digest, and the trust Secret/key it verifies against. */
export type WorkloadAppDeployment = {
    appName: string
    appVersion: string
    registryPullBase: string
    repo: string
    artifactTag: string
    manifestDigest: string
    trustSecretName: string
    /** The hive's trust-root reference; empty when the hive has none (the actuator enforces presence). */
    trustKeyRef: string
    /** The image the `ui-unpack` init container runs (pragmatic-ui-unpack, by its ENTRYPOINT); mapped and verified like `image`. */
    unpackImage: string
}

/** Backend-neutral description of what to run for one environment. Carries secret names, never values. */
export type EnvironmentWorkload = {
    environmentName: string
    /** The id the server reads its data dir by (data/<environmentId>/); differs from the name for e.g. Demo envs. */
    environmentId: string
    hiveId: string
    image: string
    serverPort: number
    env: Readonly<Record<string, string>>
    secretRefs: readonly string[]
    /** The env server's own Postgres (always: the server keeps every record there). */
    serverDatabase: WorkloadServerDatabase
    database?: WorkloadDatabase
    federation?: WorkloadFederation
    appDeployment?: WorkloadAppDeployment
    /** The realm's secrets home the server reads through (the option's settings, a projected token or the custom mounts). */
    realmSecrets?: EnvironmentRealmSecrets
    /** The Secret the pod lists as its image pull secret (optional: absent in the namespace is fine); set for a chart-installed engine's environments. */
    imagePullSecretName?: string
    /**
     * The image proxy host the env images are rewritten to AFTER the platform-pinned reference is verified
     * (EnvironmentWorkloadFactory.ThroughProxy, called by the orchestrators); undefined: the images stay as pinned.
     */
    imageRegistry?: string
}

/**
 * An environment can only be scheduled by a chart-installed engine: its server and unpacker images and its database come from
 * the engine's environment configuration. Without it there is nothing to run the environment with, and no fallback (the
 * per-environment Postgres sidecar is retired).
 */
export class EnvironmentEngineMissingError extends Error
{
    private static readonly MessagePrefix = 'No engine environment configuration (PRAGMATIC_TENANT_ADMIN_ENV_SERVER_IMAGE and _UI_UNPACK_IMAGE): cannot schedule environment '
    private static readonly ErrorName = 'EnvironmentEngineMissingError'

    public constructor(environmentName: string)
    {
        super(EnvironmentEngineMissingError.MessagePrefix + environmentName)
        this.name = EnvironmentEngineMissingError.ErrorName
    }
}

export class EnvironmentWorkloadFactory
{
    /** The pull secret of the platform's image proxy the hive agent keeps in every environment namespace (C3.5). */
    public static readonly PullSecretName = 'pragmatic-registry'
    /** The registry the release images name. */
    public static readonly ReleaseHost = 'ghcr.io'
    private static readonly HostSeparator = '/'
    private static readonly DatabaseImage = 'postgres:16'
    /** The env server's container + Service port. */
    public static readonly ServerPort = 8080
    private static readonly NoTrustKeyRef = ''
    /** The in-cluster registry is plain HTTP; the pod-side client needs an absolute URL base. */
    private static readonly HttpScheme = 'http://'
    private static readonly PortEnvKey = 'PRAGMATIC_PORT'

    /**
     * Database presence follows the real template definition (TemplateCatalog.Resolve), so it cannot drift from the docker model.
     * The workload always runs on a chart-installed engine's images and stores on the hive's Postgres (the `<env>-database` URL
     * Secret); `engine` is required: its absence refuses (EnvironmentEngineMissingError) rather than falling back.
     */
    public static From(record: EnvironmentRecord, hive: HiveRecord, ingressTls: IngressTls | undefined, engine: EngineEnvironment | undefined): EnvironmentWorkload
    {
        if (engine === undefined)
        {
            throw new EnvironmentEngineMissingError(record.name)
        }
        const type = record.type ?? TemplateCatalog.DefaultTypeFor(record.template)
        const def = TemplateCatalog.Resolve(record.template, record.name, record.hostPort as number, type, true).def
        const secretRefs = [def.environmentId + BundleBuilder.AdminSecretSuffix]
        const workload: EnvironmentWorkload = {
            environmentName: record.name,
            environmentId: def.environmentId,
            hiveId: hive.id,
            image: engine.ServerImage,
            serverPort: EnvironmentWorkloadFactory.ServerPort,
            env: { [EnvironmentWorkloadFactory.PortEnvKey]: String(EnvironmentWorkloadFactory.ServerPort) },
            secretRefs,
            // Every environment stores on the hive's Postgres, its URL read from the console-written Secret.
            serverDatabase: { UrlSecretName: EnvironmentHiveDatabase.SecretNameOf(record.name) },
            imagePullSecretName: EnvironmentWorkloadFactory.PullSecretName,
            imageRegistry: engine.ImageRegistry,
        }
        if (engine.RealmSecrets !== undefined)
        {
            workload.realmSecrets = engine.RealmSecrets
        }
        if (def.database)
        {
            const passwordRef = BundleBuilder.DbSecretRef(def, def.database)
            secretRefs.push(passwordRef)
            workload.database = {
                image: EnvironmentWorkloadFactory.DatabaseImage,
                user: def.database.user,
                database: def.database.database,
                passwordRef,
            }
        }
        if (record.idpBaseDomain !== undefined)
        {
            workload.federation = { baseDomain: record.idpBaseDomain, caSecretName: EnvServerSeedSource.IdpCaSecretNameOf(record.name) }
            workload.federation.ingressClass = { Name: engine.IngressClass === '' ? undefined : engine.IngressClass }
            if (ingressTls !== undefined)
            {
                workload.federation.ingressTls = ingressTls
            }
        }
        if (record.appDeployment !== undefined)
        {
            workload.appDeployment = {
                appName: record.appDeployment.appName,
                appVersion: record.appDeployment.appVersion,
                registryPullBase: EnvironmentWorkloadFactory.HttpScheme + InClusterRegistry.PullBase(),
                repo: record.appDeployment.repo,
                artifactTag: record.appDeployment.artifactTag,
                manifestDigest: record.appDeployment.manifestDigest,
                trustSecretName: EnvServerSeedSource.UiTrustSecretNameOf(record.name),
                trustKeyRef: hive.trustRootRef ?? EnvironmentWorkloadFactory.NoTrustKeyRef,
                unpackImage: engine.UiUnpackImage,
            }
        }
        return workload
    }

    /** `image` read from the image proxy `registry` when given: a `ghcr.io/...` reference moves host, anything else stays. Applied after verification. */
    public static ThroughProxy(image: string, registry: string | undefined): string
    {
        const F = EnvironmentWorkloadFactory
        const prefix = F.ReleaseHost + F.HostSeparator
        return registry !== undefined && image.startsWith(prefix) ? registry + F.HostSeparator + image.slice(prefix.length) : image
    }

    /**
     * Every image the workload's pod runs from the platform: the server and, with an app
     * deployment, the UI unpacker. Each is mapped to the hive's registry, verified, signed and (on kind) loaded alike.
     */
    public static ImagesOf(workload: EnvironmentWorkload): string[]
    {
        const images = [workload.image]
        if (workload.appDeployment !== undefined)
        {
            images.push(workload.appDeployment.unpackImage)
        }
        return images
    }

    /** The workload with every platform image (ImagesOf) replaced by `map(image)`, in ImagesOf's order. */
    public static async WithImages(workload: EnvironmentWorkload, map: (image: string) => Promise<string>): Promise<EnvironmentWorkload>
    {
        const image = await map(workload.image)
        const mapped: EnvironmentWorkload = { ...workload, image }
        if (workload.appDeployment !== undefined)
        {
            mapped.appDeployment = { ...workload.appDeployment, unpackImage: await map(workload.appDeployment.unpackImage) }
        }
        return mapped
    }
}
