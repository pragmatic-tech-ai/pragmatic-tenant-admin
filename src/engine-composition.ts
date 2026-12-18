import { PgSession } from '@pragmatic-tech-ai/pragmatic-realm-adapters'
import { PostgresPoolFactory } from '@pragmatic-tech-ai/pragmatic-realm-custom'
import { EnvironmentRealmSecrets, K8sManifestBuilder, type EngineEnvironment, type IIdpService, type IngressTls, type TenantRecord } from './tenant-plane/index.js'
import type { KubeApiClient } from '@pragmatic-tech-ai/pragmatic-kube'
import { IngressTlsCopies } from './ingress-tls-copies.js'
import type { ICertificateCopies } from './intents/console-certificate-renewal.js'
import { InitialOwnerSeeder } from './bootstrap/initial-owner-seeder.js'
import { ParentLinkSeeder } from './bootstrap/parent-link-seeder.js'
import { EngineEnv, EngineMode } from './engine-mode.js'
import { HivePostgresProvisioner } from './environments/hive-postgres-provisioner.js'
import { MountedRealmSecretsMaterial } from './environments/realm-secrets-database.js'

/**
 * What a chart-installed management engine adds to the console (nothing for a console the platform pushed): its mode, the
 * release images and the hive's Postgres environments run on, and the seeding of the realm's first local admin.
 */
export class EngineComposition implements ICertificateCopies
{
    private static readonly ApplicationName = 'pragmatic-tenant-admin-provisioner'
    /** The retired signed-UI-artifact / in-cluster route env: present at start -> refuse naming it, never silently ignore (C5.3 Review-Focus-1). */
    private static readonly RetiredUnpackVar = 'PRAGMATIC_TENANT_ADMIN_UI_UNPACK_IMAGE'
    private static readonly RetiredUnpackMessage = 'PRAGMATIC_TENANT_ADMIN_UI_UNPACK_IMAGE is retired: the signed-UI-artifact / in-cluster route is removed and env-server Publish is the only UI route; unset it from the engine configuration'

    private session: PgSession | undefined
    private seeder: InitialOwnerSeeder | undefined
    private parentSeeder: ParentLinkSeeder | undefined
    private copies: IngressTlsCopies | undefined

    private constructor(
        public readonly Mode: EngineMode | undefined,
        public readonly Environment: EngineEnvironment | undefined,
        private readonly hivePostgresUrlFile: string | undefined,
        private readonly ownerInitialDir: string | undefined,
        private readonly parentLinkDir: string | undefined)
    {
    }

    public static From(env: NodeJS.ProcessEnv): EngineComposition
    {
        const E = EngineEnv
        if (E.OptionalOf(env, EngineComposition.RetiredUnpackVar) !== undefined)
        {
            throw new Error(EngineComposition.RetiredUnpackMessage)
        }
        const server = E.OptionalOf(env, E.EnvServerImage)
        // The realm's secrets home the environments' servers read through (2.5): the option and identifiers the chart gives
        // this console, and for the custom home the reader material the console copies into each environment namespace.
        const realmSecrets = EnvironmentRealmSecrets.FromEnvironment(env, MountedRealmSecretsMaterial.FromEnvironment(env))
        const environment = server !== undefined ? { ServerImage: server, IngressClass: E.OptionalOf(env, E.IngressClass), ImageRegistry: E.OptionalOf(env, E.ImageRegistry), RealmSecrets: realmSecrets } : undefined
        return new EngineComposition(E.ModeOf(env), environment, E.OptionalOf(env, E.HivePostgresUrlFile), E.OptionalOf(env, E.OwnerInitialDir), E.OptionalOf(env, E.ParentLinkDir))
    }

    /** A standalone engine never dials home: no advert, no agent channel. */
    public get Standalone(): boolean
    {
        return this.Mode === EngineMode.Standalone
    }

    /** The provisioner over the hive Postgres superuser session, or undefined when the chart names no hive Postgres. */
    public async OpenProvisioner(): Promise<HivePostgresProvisioner | undefined>
    {
        if (this.hivePostgresUrlFile === undefined)
        {
            return undefined
        }
        const pool = await new PostgresPoolFactory({ UrlFile: this.hivePostgresUrlFile, ApplicationName: EngineComposition.ApplicationName }).Create()
        this.session = new PgSession(pool)
        return new HivePostgresProvisioner(this.session)
    }

    /** Starts seeding the realm and its Owner in the background (once; a no-op without the chart's initial sign-in). */
    public StartOwnerSeeding(idp: IIdpService, tenant: TenantRecord, log: (line: string) => void): void
    {
        if (this.ownerInitialDir === undefined || this.seeder !== undefined)
        {
            return
        }
        this.seeder = InitialOwnerSeeder.Over(idp, tenant, this.ownerInitialDir, log)
        void this.seeder.Run()
    }

    /**
     * Starts linking the tenant realm to its org parent in the background (once; a no-op without the chart's parent link,
     * so a local-only tenant keeps its break-glass and local accounts). Runs independently of the Owner seeding above:
     * both ensure the realm first, and every parent-link step is idempotent.
     */
    public StartParentLinkSeeding(idp: IIdpService, tenant: TenantRecord, log: (line: string) => void): void
    {
        if (this.parentLinkDir === undefined || this.parentSeeder !== undefined)
        {
            return
        }
        this.parentSeeder = ParentLinkSeeder.Over(idp, tenant, this.parentLinkDir, log)
        void this.parentSeeder.Run()
    }

    /**
     * Starts keeping the copies of the console's TLS Secret current in the sign-in service's namespace and every environment's
     * (a chart-installed engine with its own certificate Secret; a pushed console renews through the platform's install).
     */
    public StartTlsCopies(client: KubeApiClient | undefined, tenantId: string, tls: IngressTls | undefined, environments: () => readonly string[], log: (line: string) => void): void
    {
        if (this.Mode === undefined || client === undefined || tls?.secretName === undefined || this.copies !== undefined)
        {
            return
        }
        const namespaces = (): readonly string[] => [K8sManifestBuilder.IdpNameOf(tenantId), ...environments().map(name => K8sManifestBuilder.NamespaceOf(name))]
        this.copies = new IngressTlsCopies(client, K8sManifestBuilder.SystemNamespace, tls.secretName, namespaces, log)
        this.copies.Start()
    }

    /** One pass of the certificate copies now (after a renewal); nothing when the engine keeps none. */
    public async RefreshCopies(): Promise<void>
    {
        await this.copies?.Tick()
    }

    public async Close(): Promise<void>
    {
        await this.copies?.Stop()
        this.copies = undefined
        this.seeder?.Stop()
        this.parentSeeder?.Stop()
        const session = this.session
        this.session = undefined
        await session?.Dispose()
    }
}
