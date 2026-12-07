import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PgSession } from '@pragmatic-tech-ai/pragmatic-realm-adapters'
import { SqlTestSessions } from '@pragmatic-tech-ai/pragmatic-realm-adapters/testing'
import type { IMailSender } from '@pragmatic-tech-ai/pragmatic-mail'
import type { HiveRecord, TenantRecord } from '../tenant-plane/index.js'
import { UnconfiguredRolloutClient } from '../tenant-api/unconfigured-rollout-client.js'
import { TenantAdminDatabase } from '../tenant-admin-database.js'
import { TenantAdminServer, type TenantAdminComposition } from '../tenant-admin-server.js'

/**
 * The console composed exactly as production composes it (TenantAdminServer.Compose over a pg-mem database, a delivered
 * seed and a master key in a fresh data root), for the tests that need the whole route table or the whole listener: the
 * composed catalogue and the automation e2e. `Connected` adds a connected engine's settings, so the host is the
 * EngineConsoleHost with its enrolment and intent routes.
 */
export class ConsoleCompositionFixture
{
    public static readonly TenantId = 'acme'
    public static readonly TenantName = 'Acme'
    public static readonly HiveId = 'h1'
    public static readonly Domain = 'admin.example.com'
    public static readonly ConsoleHost = 'console-acme.localtest.me'
    public static readonly Created = '2026-01-01T00:00:00Z'
    public static readonly OwnerEmail = 'owner@acme.test'
    public static readonly OwnerPrincipalId = 'owner-1'
    private static readonly DataRootVar = 'PRAGMATIC_TENANT_ADMIN_DATA_ROOT'
    private static readonly PortVar = 'PRAGMATIC_TENANT_ADMIN_PORT'
    private static readonly DomainVar = 'PRAGMATIC_TENANT_ADMIN_BASE_DOMAIN'
    private static readonly ProbeVar = 'PRAGMATIC_TENANT_ADMIN_HEALTH_PROBE_MS'
    private static readonly ModeVar = 'PRAGMATIC_ENGINE_MODE'
    private static readonly AgentUrlVar = 'PRAGMATIC_TENANT_ADMIN_AGENT_URL'
    private static readonly AgentTokenFileVar = 'PRAGMATIC_TENANT_ADMIN_AGENT_TOKEN_FILE'
    private static readonly ConsoleHostVar = 'PRAGMATIC_TENANT_ADMIN_CONSOLE_HOST'
    private static readonly Connected = 'connected'
    private static readonly AgentUrl = 'http://127.0.0.1:9'
    private static readonly AgentTokenFileName = 'agent-token'
    private static readonly AgentToken = 'agent-token-value'
    private static readonly Port = '7100'
    private static readonly ProbeOff = '0'
    private static readonly SeedFile = 'seed.json'
    private static readonly MasterKeyFile = 'master.key'
    private static readonly KeyBytes = 32
    private static readonly TempPrefix = 'tenant-admin-composed-'
    private static readonly HiveName = 'Hive'
    private static readonly ClusterKind = 'kind'
    private static readonly RegistryKind = 'local'
    private static readonly ClientId = 'c1'

    public readonly Root: string
    public readonly Database: TenantAdminDatabase

    public constructor()
    {
        this.Root = mkdtempSync(join(tmpdir(), ConsoleCompositionFixture.TempPrefix))
        this.Database = TenantAdminDatabase.Over(new PgSession(SqlTestSessions.MemPool()))
    }

    /** The console's tenant: with its recorded owner, or (`owned` false) a pre-owner-tracking record with none. */
    public static Tenant(owned: boolean = true): TenantRecord
    {
        const F = ConsoleCompositionFixture
        const tenant: TenantRecord = { id: F.TenantId, clientId: F.ClientId, displayName: F.TenantName, createdAt: F.Created }
        return owned ? { ...tenant, ownerEmail: F.OwnerEmail, ownerPrincipalId: F.OwnerPrincipalId } : tenant
    }

    /** The host a browser reaches this console's tenant on (the resolver's `<tenant>.<base domain>`). */
    public static get TenantHost(): string
    {
        return ConsoleCompositionFixture.TenantId + '.' + ConsoleCompositionFixture.Domain
    }

    /** The base settings, plus a connected engine's when `connected` (the EngineConsoleHost with enrolment and intents). */
    public Env(connected: boolean, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv
    {
        const F = ConsoleCompositionFixture
        const env: NodeJS.ProcessEnv = { [F.DataRootVar]: this.Root, [F.PortVar]: F.Port, [F.DomainVar]: F.Domain, [F.ProbeVar]: F.ProbeOff, ...extra }
        if (!connected)
        {
            return env
        }
        const tokenFile = join(this.Root, F.AgentTokenFileName)
        writeFileSync(tokenFile, F.AgentToken)
        return { ...env, [F.ModeVar]: F.Connected, [F.AgentUrlVar]: F.AgentUrl, [F.AgentTokenFileVar]: tokenFile, [F.ConsoleHostVar]: F.ConsoleHost }
    }

    /**
     * Composes the console over this fixture's data root and database (seed: `tenant` and one hive). `mail` replaces the
     * SMTP sender of a configured approval email group (an in-process sink); `log` receives the composition's lines.
     */
    public async Compose(env: NodeJS.ProcessEnv, tenant: TenantRecord = ConsoleCompositionFixture.Tenant(), mail?: IMailSender, log: (line: string) => void = () => undefined): Promise<TenantAdminComposition>
    {
        const F = ConsoleCompositionFixture
        const hive: HiveRecord = {
            id: F.HiveId, tenantId: tenant.id, displayName: F.HiveName, createdAt: F.Created,
            cluster: { kind: F.ClusterKind } as unknown as HiveRecord['cluster'],
            registry: { kind: F.RegistryKind } as unknown as HiveRecord['registry'],
        }
        writeFileSync(join(this.Root, F.SeedFile), JSON.stringify({ tenant, hives: [hive] }))
        writeFileSync(join(this.Root, F.MasterKeyFile), randomBytes(F.KeyBytes))
        return await new TenantAdminServer(TenantAdminServer.ReadConfig(env), new UnconfiguredRolloutClient(), mail).Compose(env, undefined, log, this.Database)
    }

    public Dispose(): void
    {
        rmSync(this.Root, { recursive: true, force: true })
    }
}
