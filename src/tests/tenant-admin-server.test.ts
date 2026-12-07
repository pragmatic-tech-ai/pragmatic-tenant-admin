import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeOidcIdp, TlsTestRealm, type TlsTestRealmRoute } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc/testing'
import { ConsoleIntentLink } from '@pragmatic-tech-ai/pragmatic-hive-protocol'
import { InjectedIdpService } from '../injected-idp-service.js'
import { UnconfiguredIdpService } from '../unconfigured-idp-service.js'
import { TenantAdminServer, type TenantAdminComposition } from '../tenant-admin-server.js'
import { TenantAdminApprovalMail } from '../tenant-admin-approval-mail.js'
import { SeededTenantDirectory } from '../tenant-api/seeded-tenant-directory.js'
import { TenantApiEndpoint, RolloutUnavailableError, type IRolloutClient, EnvironmentPlacement, HiveOrchestratorFactory, type HiveRecord, type TenantRecord, TenantSessionClaims, TenantSessions, type TenantSession, MemoryRecordMap, RecordSlot, TenantPlaneComposer, TenantAdminEnv, ConsoleAdvertSender, ConsoleEmailDomainStore, AdvertOutcome, AdvertTrigger, ConsoleRegistration, AuditRegistry, TenantGraphAccess, DesktopRelay, DomainApprovalState, DomainVerificationRecord, DomainVerificationUnavailableError } from '../tenant-plane/index.js'
import { UnconfiguredRolloutClient } from '../tenant-api/unconfigured-rollout-client.js'
import { HttpRolloutClient } from '../tenant-api/http-rollout-client.js'
import { InClusterEnvironmentReach } from '../in-cluster-environment-reach.js'
import { InClusterServiceAccount, KubeHttpsTransport, NodeExecFile, NodeProcessSpawner } from '@pragmatic-tech-ai/pragmatic-kube'
import { PinnedImageVerifier } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import { SignedInIdentity, RouteTable, RequestContext } from '@pragmatic-tech-ai/pragmatic-app-host'
import { PgSession } from '@pragmatic-tech-ai/pragmatic-realm-adapters'
import { SqlTestSessions } from '@pragmatic-tech-ai/pragmatic-realm-adapters/testing'
import { TenantAdminDatabase, TenantAdminRegistry } from '../tenant-admin-database.js'
import { ConsoleDelivery, ConsoleSeedInvalidError, ConsoleSeedMissingError } from '../console-delivery.js'
import { TenantApiDispatch } from './tenant-test-sessions.js'
import { ConsoleOwnerResetFollower } from '../console-owner-reset-follower.js'
import { WebSocket } from 'ws'

class FakeRolloutClient implements IRolloutClient
{
    public async ManifestsFor(): Promise<never[]>
    {
        return []
    }

    public async StatusFor(): Promise<never>
    {
        throw new Error(Names.Unused)
    }

    public AdoptTarget(): Promise<void>
    {
        return Promise.resolve()
    }

    public async LedgerFor(): Promise<never[]>
    {
        return []
    }
}

class Names
{
    public static readonly DataRootVar = 'PRAGMATIC_TENANT_ADMIN_DATA_ROOT'
    public static readonly PortVar = 'PRAGMATIC_TENANT_ADMIN_PORT'
    public static readonly DomainVar = 'PRAGMATIC_TENANT_ADMIN_BASE_DOMAIN'
    public static readonly SeedFile = 'seed.json'
    public static readonly MasterKeyFile = 'master.key'
    public static readonly TenantId = 'acme'
    public static readonly TenantName = 'Acme'
    public static readonly OtherTenantId = 'other'
    public static readonly HiveId = 'h1'
    public static readonly SecondHiveId = 'h2'
    public static readonly Created = '2026-01-01T00:00:00Z'
    public static readonly Expires = '2099-01-01T00:00:00Z'
    public static readonly Domain = 'admin.example.com'
    public static readonly Port = '7100'
    public static readonly DefaultBind = '127.0.0.1'
    public static readonly DefaultScheme = 'https'
    public static readonly TempPrefix = 'tenant-admin-server-'
    public static readonly FreshDir = 'fresh'
    public static readonly Unused = 'unused'
    public static readonly HivePattern = /hive/
    public static readonly NoRolloutPattern = /No rollout client/
    public static readonly ManifestsPath = '/tenant-api/manifests'
    public static readonly RolloutPathSuffix = '/rollout'
    public static readonly HivesPathPrefix = '/tenant-api/hives/'
    public static readonly Get = 'GET'
    public static readonly KeyBytes = 32
    public static readonly Unavailable = 503
    public static readonly OwnerEmail = 'owner@acme.test'
    public static readonly PrincipalId = 'p'
    public static readonly EmailDomain = 'acme.test'
    public static readonly NewEmailDomain = 'acme-corp.test'
    public static readonly ConsoleHost = 'console-acme.localtest.me'
    public static readonly ConsoleUrl = 'https://console-acme.localtest.me'
    public static readonly FingerprintKeyName = 'fingerprint.key'
    public static readonly MountedKeyFile = '/fingerprint/fingerprint.key'
    public static readonly RolloutUrl = 'http://channel.example:7000'
    public static readonly RolloutToken = 'tok-secret'
    public static readonly RolloutTokenFilePath = '/run/secrets/pragmatic-hive-agent/token'
    public static readonly ProbeVar = 'PRAGMATIC_TENANT_ADMIN_HEALTH_PROBE_MS'
    public static readonly AdvertPath = '/agent/hives/h1/console'
    public static readonly EmailDomainsPath = '/tenant-api/settings/email-domains'
    public static readonly SettleMs = 100
    public static readonly ClientId = 'c1'
    public static readonly HiveName = 'Hive'
    public static readonly ClusterKind = 'kind'
    public static readonly RegistryKind = 'local'
    public static readonly SessionId = 's'
    public static readonly ProbeOff = '0'
    public static readonly Put = 'PUT'
    public static readonly Ok = 200
    public static readonly ContentTypeHeader = 'Content-Type'
    public static readonly JsonType = 'application/json'
    public static readonly OkBody = '{"refusedEmailDomains":[]}'
    public static readonly OtherPrincipalId = 'someone-else'
    /** A pause so a revocation's stamp is strictly later than the sessions issued before it. */
    public static readonly TickMs = 5
    public static readonly OwnerResetAt = '2026-11-04T10:00:00.000Z'
    public static readonly SendFailed = 'send failed'
    public static readonly Utf8 = 'utf8'
    public static readonly CloseEvent = 'close'
    public static readonly ConsolePath = '/desktop/console'
    public static readonly TargetsPath = '/desktop/targets'
    public static readonly BearerPrefix = 'Bearer '
    public static readonly NotAToken = 'not-a-token'
    public static readonly EmptyText = ''
    public static readonly MissingSettingCase = 'missing setting'
    public static readonly BadKeyFileCase = 'bad key file'
    public static readonly RefusedFileBody = JSON.stringify({ state: 'refused' })
    public static readonly DesktopAuditFile = 'tenant-desktop-audit.json'
    public static readonly ServiceHostVar = 'KUBERNETES_SERVICE_HOST'
    public static readonly ServiceHost = '10.0.0.1'
    public static readonly ServiceAccountDir = 'sa'
    public static readonly TokenFile = 'token'
    public static readonly CaFile = 'ca.crt'
    public static readonly ClientAddress = '127.0.0.1'
    public static readonly AuditActor = 'acme/ann@acme.test'
    public static readonly AuditMethod = 'contribute'
    public static readonly AuditPath = 'acme-dev'
    public static readonly EmptyJson = 'null'
    public static readonly Unauthorized = 401
    public static readonly Post = 'POST'
    public static readonly GraphEnvName = 'dev1'
    public static readonly GraphEnvType = 'development'
    public static readonly GraphEnvTemplate = 'dev-blank'
    public static readonly GraphEnvId = 'eid-dev1'
    public static readonly GraphEnvPort = 8101
    public static readonly GraphEnvContainer = 'c-dev1'
    public static readonly GraphEnvVolume = 'v-dev1'
    public static readonly GraphEnvBundle = '/b/dev1'
    public static readonly GraphEnvStatus = 'running'
    public static readonly GraphsPath = '/tenant-api/environments/dev1/graphs'
    public static readonly GraphName = 'sales'
    public static readonly VerifyPath = '/agent/hives/h1/console/verify-domain'
    public static readonly EmailDomainsVerifyPath = '/tenant-api/settings/email-domains/verify'
    public static readonly VerifyToken = 'A'.repeat(43)
    public static readonly NoChannelMessage = 'Domain verification is not available on this console.'
    /** The line the start-time import of a pre-A5 data root logs. */
    public static readonly ImportLinePrefix = '[tenant-admin-import]'
}

/** A fresh console database (pg-mem) per test: the composition's stores, as production opens them. */
class ConsoleDb
{
    public static Fresh(): TenantAdminDatabase
    {
        return TenantAdminDatabase.Over(new PgSession(SqlTestSessions.MemPool()))
    }

    /** Whether a registry table holds no row. */
    public static async IsEmpty(db: TenantAdminDatabase, registry: TenantAdminRegistry): Promise<boolean>
    {
        return await (await db.Map(registry)).IsEmpty()
    }

    /** The one record `key` of a registry table. */
    public static async Read(db: TenantAdminDatabase, registry: TenantAdminRegistry, key: string): Promise<unknown>
    {
        return await RecordSlot.Of<unknown>(await db.Map<unknown>(registry), key).Read()
    }
}

/**
 * Fails every outward call a composition could make (Kubernetes API over HTTPS, kubectl via execFile or spawn) and
 * records it, so a test can assert none happened. Install patches the prototypes; Restore puts them back.
 */
class NetworkTrap
{
    private static readonly NotExpected = 'no outward call is expected here'
    private static readonly Separator = ' '
    public readonly Calls: string[] = []
    private readonly send = KubeHttpsTransport.prototype.Send
    private readonly run = NodeExecFile.prototype.Run
    private readonly spawn = NodeProcessSpawner.prototype.Spawn

    public Install(): void
    {
        KubeHttpsTransport.prototype.Send = (method: string, path: string) => this.Refuse(method + NetworkTrap.Separator + path)
        NodeExecFile.prototype.Run = (file: string, args: readonly string[]) => this.Refuse(file + NetworkTrap.Separator + args.join(NetworkTrap.Separator))
        NodeProcessSpawner.prototype.Spawn = (file: string, args: readonly string[]) =>
        {
            this.Calls.push(file + NetworkTrap.Separator + args.join(NetworkTrap.Separator))
            throw new Error(NetworkTrap.NotExpected)
        }
    }

    public Restore(): void
    {
        KubeHttpsTransport.prototype.Send = this.send
        NodeExecFile.prototype.Run = this.run
        NodeProcessSpawner.prototype.Spawn = this.spawn
    }

    private Refuse(call: string): Promise<never>
    {
        this.Calls.push(call)
        return Promise.reject(new Error(NetworkTrap.NotExpected))
    }
}

/** Holds one AuditRegistry's record-map writes inside Save until Release (on an existing instance). */
class HeldWrite
{
    public Written = false
    public readonly Entered: Promise<void>
    private enter: () => void = () => undefined
    private release: () => void = () => undefined

    public constructor(audit: AuditRegistry)
    {
        this.Entered = new Promise<void>(res => { this.enter = res })
        const gate = new Promise<void>(res => { this.release = res })
        const map = (audit as unknown as { map: { Save(all: unknown, changed: unknown): Promise<void> } }).map
        const save = map.Save.bind(map)
        map.Save = async (all: unknown, changed: unknown) =>
        {
            this.enter()
            await gate
            await save(all, changed)
            this.Written = true
        }
    }

    public Release(): void
    {
        this.release()
    }
}

/** Probes a composed, listening host. */
class HostProbe
{
    private static readonly RelayQuery = '?environment=acme-dev&action=contribute'
    private static readonly UnexpectedResponse = 'unexpected-response'
    private static readonly OpenEvent = 'open'
    private static readonly ErrorEvent = 'error'

    /** True once the host's listener is gone (Address throws when nothing listens). */
    public static IsClosed(composition: TenantAdminComposition): boolean
    {
        try
        {
            composition.host.Address()
            return false
        }
        catch
        {
            return true
        }
    }

    /** Dials `/desktop/relay` with no bearer; resolves the HTTP status of the refusal (-1 when it opened or failed). */
    public static UnauthenticatedRelay(composition: TenantAdminComposition): Promise<number>
    {
        const port = composition.host.Address().port
        const ws = new WebSocket('ws://' + Names.DefaultBind + ':' + String(port) + DesktopRelay.Path + HostProbe.RelayQuery)
        return new Promise(res =>
        {
            ws.once(HostProbe.UnexpectedResponse, (_req, response) =>
            {
                res(response.statusCode ?? 0)
                ws.terminate()
            })
            ws.once(HostProbe.OpenEvent, () =>
            {
                res(-1)
                ws.terminate()
            })
            ws.once(HostProbe.ErrorEvent, () => res(-1))
        })
    }
}

/**
 * The injected IdP's realm for the console's desktop surface (pragmatic-identity-source-oidc's testing TlsTestRealm on its
 * private CA, signed by a FakeOidcIdp): discovery names the realm issuer and the public client method `none`, its keys
 * verify the realm access tokens it mints for `plexus`; the discovery reads are counted.
 */
class DesktopTestRealm
{
    public static readonly RealmsSegment = '/realms/'
    public static readonly DiscoverySuffix = '/.well-known/openid-configuration'
    public static readonly JwksPath = '/jwks'
    public static readonly PublicClientMethod = 'none'
    public static readonly PlexusClientId = 'plexus'
    public static readonly ConsoleAudience = 'pragmatic-tenant-admin'
    public static readonly AccessTokenType = 'at+jwt'
    public static readonly Subject = 'acct-1'
    public static readonly SignInFamily = 'fam-1'
    public static readonly AdminTokenFileName = 'idp-admin-token'
    public static readonly AdminToken = 'admin-token'
    public Reads = 0
    private server: TlsTestRealm | undefined
    private idp: FakeOidcIdp | undefined

    public get Origin(): string
    {
        return this.server?.Origin ?? Names.EmptyText
    }

    /** The issuer the console names: its IdP origin's realm for the tenant. */
    public get Issuer(): string
    {
        return this.Origin + DesktopTestRealm.RealmsSegment + Names.TenantId
    }

    /** Starts the realm and answers the PRAGMATIC_IDP_* variables that point the console's IdP at it. */
    public async Start(dir: string): Promise<NodeJS.ProcessEnv>
    {
        const R = DesktopTestRealm
        const routes = new Map<string, TlsTestRealmRoute>()
        const server = await TlsTestRealm.Start(routes)
        this.server = server
        const idp = await FakeOidcIdp.Create(this.Issuer)
        this.idp = idp
        routes.set(R.RealmsSegment + Names.TenantId + R.DiscoverySuffix, () =>
        {
            this.Reads++
            return { issuer: this.Issuer, jwks_uri: server.Origin + R.JwksPath, token_endpoint_auth_methods_supported: [R.PublicClientMethod] }
        })
        routes.set(R.JwksPath, () => idp.Jwks())
        const tokenFile = join(dir, R.AdminTokenFileName)
        writeFileSync(tokenFile, R.AdminToken)
        return {
            [TenantAdminEnv.IdpBrowserBaseUrl]: server.Origin,
            [TenantAdminEnv.IdpBaseUrl]: server.Origin,
            [TenantAdminEnv.IdpCaFile]: TlsTestRealm.CaFile,
            [TenantAdminEnv.IdpAdminTokenFile]: tokenFile,
        }
    }

    /** A realm access token for Plexus at this console (S2's claims). */
    public async Access(): Promise<string>
    {
        const R = DesktopTestRealm
        assert.ok(this.idp !== undefined, 'the realm is started')
        return await this.idp.MintIdToken({ sub: R.Subject, aud: R.ConsoleAudience, azp: R.PlexusClientId, client_id: R.PlexusClientId, sid: R.SignInFamily }, { typ: R.AccessTokenType })
    }

    public async Stop(): Promise<void>
    {
        await this.server?.Stop()
    }
}

/** Drives a `/desktop/*` GET through a composed plane's declared desktop routes, as Plexus would (no Origin header). */
class DesktopProbe
{
    public static async Get(composition: TenantAdminComposition, path: string, bearer?: string): Promise<{ handled: boolean; status: number; body: unknown }>
    {
        const headers = bearer === undefined ? {} : { authorization: Names.BearerPrefix + bearer }
        const req = Object.assign(Readable.from([]), { method: Names.Get, headers, socket: { remoteAddress: Names.ClientAddress } })
        let status = 0
        let text = Names.EmptyJson
        const res = { writeHead: (s: number) => { status = s }, end: (b: string) => { text = b }, setHeader: () => undefined }
        const desktop = composition.plane.desktop
        assert.ok(desktop !== undefined, 'the console plane carries the desktop surface')
        const table = new RouteTable()
        desktop.Register(table)
        const match = table.Match(Names.Get, path)
        assert.ok(match.Route !== undefined)
        await match.Route.Definition.Handler(new RequestContext(req as unknown as IncomingMessage, res as unknown as ServerResponse, path, match.Params, new URLSearchParams(), null, Names.ClientAddress, 16384))
        return { handled: true, status, body: JSON.parse(text) }
    }
}

describe('TenantAdminServer', () =>
{
    const tenant: TenantRecord = { id: Names.TenantId, clientId: Names.ClientId, displayName: Names.TenantName, createdAt: Names.Created }
    const hive: HiveRecord = {
        id: Names.HiveId, tenantId: Names.TenantId, displayName: Names.HiveName, createdAt: Names.Created,
        cluster: { kind: Names.ClusterKind } as unknown as HiveRecord['cluster'],
        registry: { kind: Names.RegistryKind } as unknown as HiveRecord['registry'],
    }
    let root = ''
    let db = ConsoleDb.Fresh()

    const env = (): NodeJS.ProcessEnv => ({ [Names.DataRootVar]: root, [Names.PortVar]: Names.Port, [Names.DomainVar]: Names.Domain })
    const writeSeedJson = (body: unknown): void => writeFileSync(join(root, Names.SeedFile), JSON.stringify(body))
    const writeSeed = (): void => writeSeedJson({ tenant, hives: [hive] })

    beforeEach(() =>
    {
        root = mkdtempSync(join(tmpdir(), Names.TempPrefix))
        db = ConsoleDb.Fresh()
    })

    afterEach(() =>
    {
        rmSync(root, { recursive: true, force: true })
    })

    it('ReadConfig parses env and applies defaults', () =>
    {
        const cfg = TenantAdminServer.ReadConfig(env())
        assert.equal(cfg.dataRoot, root)
        assert.equal(cfg.port, Number(Names.Port))
        assert.equal(cfg.baseDomain, Names.Domain)
        assert.equal(cfg.bind, Names.DefaultBind)
        assert.equal(cfg.scheme, Names.DefaultScheme)
        assert.equal(cfg.secureCookie, false)
        assert.equal(cfg.externalPort, undefined)
        assert.equal(cfg.trustedProxy, false, 'the tenant listener trusts no proxy unless told to')
    })

    it('ReadConfig reads PRAGMATIC_TENANT_ADMIN_TRUSTED_PROXY (its own flag, not the operator listener\'s)', () =>
    {
        assert.equal(TenantAdminServer.ReadConfig({ ...env(), PRAGMATIC_TENANT_ADMIN_TRUSTED_PROXY: 'true' }).trustedProxy, true)
        assert.equal(TenantAdminServer.ReadConfig({ ...env(), PRAGMATIC_ADMIN_TRUSTED_PROXY: 'true' }).trustedProxy, false)
    })

    it('ReadConfig reads PRAGMATIC_TENANT_ADMIN_DESKTOP_REALM_SIGN_IN: on unless set off (E spec S4)', () =>
    {
        assert.equal(TenantAdminServer.ReadConfig(env()).desktopRealmSignIn, true, 'unset: the in-hive console names its realm')
        assert.equal(TenantAdminServer.ReadConfig({ ...env(), [TenantAdminEnv.DesktopRealmSignIn]: '' }).desktopRealmSignIn, true)
        for (const off of ['off', 'false', '0', 'FALSE'])
        {
            assert.equal(TenantAdminServer.ReadConfig({ ...env(), [TenantAdminEnv.DesktopRealmSignIn]: off }).desktopRealmSignIn, false, off)
        }
        for (const on of ['on', 'true', '1'])
        {
            assert.equal(TenantAdminServer.ReadConfig({ ...env(), [TenantAdminEnv.DesktopRealmSignIn]: on }).desktopRealmSignIn, true, on)
        }
        assert.throws(() => TenantAdminServer.ReadConfig({ ...env(), [TenantAdminEnv.DesktopRealmSignIn]: 'sometimes' }), new RegExp(TenantAdminEnv.DesktopRealmSignIn))
    })

    it('ReadConfig reads an optional external port, validated like the other ports', () =>
    {
        const e = env()
        e['PRAGMATIC_TENANT_ADMIN_EXTERNAL_PORT'] = '7002'
        assert.equal(TenantAdminServer.ReadConfig(e).externalPort, 7002)
        e['PRAGMATIC_TENANT_ADMIN_EXTERNAL_PORT'] = ''
        assert.equal(TenantAdminServer.ReadConfig(e).externalPort, undefined)
        for (const bad of ['abc', '0', '70000', '1.5'])
        {
            e['PRAGMATIC_TENANT_ADMIN_EXTERNAL_PORT'] = bad
            assert.throws(() => TenantAdminServer.ReadConfig(e), /PRAGMATIC_TENANT_ADMIN_EXTERNAL_PORT/)
        }
    })

    it('ReadConfig reads the console host and TLS settings', () =>
    {
        const none = TenantAdminServer.ReadConfig(env())
        assert.equal(none.consoleHost, undefined)
        assert.equal(none.ingressTls, undefined)
        const cfg = TenantAdminServer.ReadConfig({
            ...env(),
            PRAGMATIC_TENANT_ADMIN_CONSOLE_HOST: 'console-acme.localtest.me',
            PRAGMATIC_TENANT_ADMIN_INGRESS_TLS_SOURCE: 'development',
        })
        assert.equal(cfg.consoleHost, 'console-acme.localtest.me')
        assert.equal(cfg.ingressTls?.source, 'development')
    })

    it('InClusterOrchestrationOf takes the identity from the seed', async () =>
    {
        writeSeed()
        const directory = await ConsoleDelivery.Seed(root, new MemoryRecordMap<unknown>())
        const account = new InClusterServiceAccount('/t', '/c')
        const setup = TenantAdminServer.InClusterOrchestrationOf(account, directory, new PinnedImageVerifier([]))
        assert.deepEqual(setup.identity, { tenantId: Names.TenantId, hiveId: Names.HiveId })
        assert.ok(setup.verifier instanceof PinnedImageVerifier)
    })

    it('Compose without a service account keeps kubectl orchestration and no reach', async () =>
    {
        writeSeed()
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, undefined, db)
        assert.equal(composition.reach, undefined)
    })

    it('Compose in a pod builds the reach', async () =>
    {
        writeSeedJson({ tenant, hives: [{ ...hive, cluster: { backend: 'local', mode: 'attach' } }] })
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const saRoot = join(root, 'sa')
        mkdirSync(saRoot)
        writeFileSync(join(saRoot, 'token'), 't')
        writeFileSync(join(saRoot, 'ca.crt'), 'c')
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient())
        const composition = await server.Compose({ ...env(), KUBERNETES_SERVICE_HOST: '10.0.0.1' }, saRoot, undefined, db)
        assert.ok(composition.reach instanceof InClusterEnvironmentReach)
    })

    /** A pod's seed (an attachable local cluster) and a temp service-account dir; returns the dir. */
    const writePod = (): string =>
    {
        writeSeedJson({ tenant, hives: [{ ...hive, cluster: { backend: 'local', mode: 'attach' } }] })
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const saRoot = join(root, Names.ServiceAccountDir)
        mkdirSync(saRoot)
        writeFileSync(join(saRoot, Names.TokenFile), Names.TokenFile)
        writeFileSync(join(saRoot, Names.CaFile), Names.CaFile)
        return saRoot
    }

    it('Compose without a service account has no relay', async () =>
    {
        writeSeed()
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        assert.ok(composition.plane.desktop !== undefined, 'sign-in and targets are still served')
        assert.equal(composition.plane.relay, undefined)
    })

    it('Compose in a pod mounts the relay over the composition\'s reach and audits into the console database', async () =>
    {
        const saRoot = writePod()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient())
        const trap = new NetworkTrap()
        trap.Install()
        let composition: TenantAdminComposition
        try
        {
            composition = await server.Compose({ ...env(), [Names.ServiceHostVar]: Names.ServiceHost }, saRoot, () => undefined, db)
            await new Promise<void>(res => setTimeout(res, Names.SettleMs))
        }
        finally
        {
            trap.Restore()
        }
        assert.deepEqual(trap.Calls, [], 'no Kubernetes API call and no kubectl process at compose')
        assert.ok(composition.reach instanceof InClusterEnvironmentReach)
        assert.ok(composition.plane.relay !== undefined)
        assert.equal(await ConsoleDb.IsEmpty(db, TenantAdminRegistry.DesktopAudit), true, 'nothing is written at compose')
        await composition.desktopAudit.Append({ actor: Names.AuditActor, method: Names.AuditMethod, path: Names.AuditPath, status: Names.Ok, at: Names.Created })
        assert.equal(await ConsoleDb.IsEmpty(db, TenantAdminRegistry.DesktopAudit), false)
        assert.equal(existsSync(join(root, Names.DesktopAuditFile)), false, 'no file in the data root')
    })

    it('closing the composed host closes the listener, then the relay, and waits for its audit writes', async () =>
    {
        const saRoot = writePod()
        const cfg = TenantAdminServer.ReadConfig({ ...env(), [Names.ProbeVar]: Names.ProbeOff })
        const composition = await new TenantAdminServer(cfg, new FakeRolloutClient()).Compose({ ...env(), [Names.ServiceHostVar]: Names.ServiceHost }, saRoot, () => undefined, db)
        const relay = composition.plane.relay
        assert.ok(relay !== undefined)
        const held = new HeldWrite(composition.desktopAudit)
        const close = relay.Close.bind(relay)
        let listenerClosedFirst: boolean | undefined
        relay.Close = async () =>
        {
            listenerClosedFirst = HostProbe.IsClosed(composition)
            await close()
        }
        await composition.host.Listen(0, Names.DefaultBind)
        try
        {
            // An unauthenticated relay upgrade is refused and audited; its file write is held.
            assert.equal(await HostProbe.UnauthenticatedRelay(composition), Names.Unauthorized)
            await held.Entered
            let closed = false
            const closing = composition.host.Close().then(() => { closed = true })
            await new Promise<void>(res => setTimeout(res, Names.SettleMs))
            assert.equal(closed, false, 'Close waits for the held audit write')
            assert.equal(listenerClosedFirst, true, 'the relay closes only after the listener has closed')
            held.Release()
            await closing
            assert.equal(held.Written, true, 'the audit write finished before Close resolved')
        }
        finally
        {
            held.Release()
            await composition.host.Close()
        }
    })

    it('a connected engine serves its intent endpoint on its own listener; the public listener has no route for its path', async () =>
    {
        const saRoot = writePod()
        // No portal bundle (an empty folder): a built tenant-portal would answer the unknown POST itself (405), not routing.
        const podEnv = { ...env(), [Names.ServiceHostVar]: Names.ServiceHost, PRAGMATIC_ENGINE_MODE: 'connected', PRAGMATIC_ENGINE_AGENT_SERVICE_ACCOUNT: 'system:serviceaccount:pragmatic-system:pragmatic-hive-h1-agent', [TenantAdminEnv.PortalDir]: root }
        const composition = await new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient()).Compose(podEnv, saRoot, () => undefined, db)
        const intents = composition.intents
        assert.ok(intents !== undefined, 'the endpoint is composed')
        await composition.host.Listen(0, Names.DefaultBind)
        await intents.Listen(0, Names.DefaultBind)
        try
        {
            // The tenant's own host, so the request passes the host guard and reaches routing.
            const publicStatus = await new Promise<number>((resolve, reject) =>
            {
                const request = httpRequest({ host: Names.DefaultBind, port: composition.host.Address().port, path: ConsoleIntentLink.Path, method: 'POST', headers: { host: Names.TenantId + '.' + Names.Domain, 'content-type': 'application/json' } }, response =>
                {
                    response.resume()
                    resolve(response.statusCode ?? 0)
                })
                request.on('error', reject)
                request.end('{}')
            })
            assert.equal(publicStatus, 404, 'the public listener has no intent route')
            assert.equal(composition.host.Routes().Match('POST', ConsoleIntentLink.Path).Route, undefined, 'the public listener has no intent route (an unknown POST is refused before routing)')
            const internalReply = await fetch('http://' + Names.DefaultBind + ':' + String(intents.Address().port) + ConsoleIntentLink.Path, { method: 'POST', body: '{}' })
            assert.equal(internalReply.status, 403, 'the internal listener refuses a caller that is not the agent')
        }
        finally
        {
            await intents.Close()
            await composition.host.Close()
        }
    })

    it('when the internal intent listener cannot bind, the public listener is closed again', async () =>
    {
        const calls: string[] = []
        const host = { Listen: async () => { calls.push('listen') }, Close: async () => { calls.push('close') } }
        const intents = { Listen: async () => { throw new Error('EADDRINUSE') } }
        await assert.rejects(TenantAdminServer.ListenBoth(host, intents, 7100, Names.DefaultBind), /EADDRINUSE/)
        assert.deepEqual(calls, ['listen', 'close'])
        calls.splice(0)
        await TenantAdminServer.ListenBoth(host, undefined, 7100, Names.DefaultBind)
        assert.deepEqual(calls, ['listen'], 'a console without the endpoint listens once')
    })

    it('Compose loads the stored desktop audit before building the plane', async () =>
    {
        const saRoot = writePod()
        const podEnv = { ...env(), [Names.ServiceHostVar]: Names.ServiceHost }
        const first = await new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient()).Compose(podEnv, saRoot, () => undefined, db)
        await first.desktopAudit.Append({ actor: Names.AuditActor, method: Names.AuditMethod, path: Names.AuditPath, status: Names.Ok, at: Names.Created })
        const second = await new TenantAdminServer(TenantAdminServer.ReadConfig(env()), new FakeRolloutClient()).Compose(podEnv, saRoot, () => undefined, db)
        assert.deepEqual(second.desktopAudit.List().map(r => r.actor), [Names.AuditActor])
    })

    for (const missing of [Names.DataRootVar, Names.PortVar, Names.DomainVar])
    {
        it(`ReadConfig throws a clear error when ${missing} is missing`, () =>
        {
            const e = env()
            delete e[missing]
            assert.throws(() => TenantAdminServer.ReadConfig(e), new RegExp(missing))
        })
    }

    for (const badPort of ['abc', '0', '70000', '1.5'])
    {
        it(`ReadConfig throws a clear error for invalid port ${badPort}`, () =>
        {
            const e = env()
            e[Names.PortVar] = badPort
            assert.throws(() => TenantAdminServer.ReadConfig(e), new RegExp(Names.PortVar))
        })
    }

    it('the delivered seed builds a SeededTenantDirectory resolving the seeded tenant and hive, and is stored', async () =>
    {
        writeSeed()
        const stored = new MemoryRecordMap<unknown>()
        const dir = await ConsoleDelivery.Seed(root, stored)
        assert.deepEqual(await RecordSlot.Of<unknown>(stored, ConsoleDelivery.SeedKey).Read(), { tenant, hives: [hive] })
        rmSync(join(root, Names.SeedFile))
        assert.equal((await ConsoleDelivery.Seed(root, stored)).GetTenant(Names.TenantId)?.displayName, Names.TenantName, 'a start without a delivery serves the stored seed')
        assert.ok(dir instanceof SeededTenantDirectory)
        assert.equal(dir.GetTenant(Names.TenantId)?.displayName, Names.TenantName)
        assert.equal(dir.GetTenant(Names.OtherTenantId), undefined)
        assert.equal(dir.ListHives(Names.TenantId).length, 1)
    })

    it('SeededTenantDirectory.ListHives() with no argument returns every seeded hive', () =>
    {
        const dir = new SeededTenantDirectory({ tenant, hives: [hive, { ...hive, id: Names.SecondHiveId }] })
        assert.deepEqual(dir.ListHives().map(h => h.id), [Names.HiveId, Names.SecondHiveId])
        assert.equal(dir.ListHives(Names.OtherTenantId).length, 0)
    })

    it('no delivered and no stored seed is a clear error naming seed.json; a malformed one is refused', async () =>
    {
        await assert.rejects(ConsoleDelivery.Seed(root, new MemoryRecordMap<unknown>()), (e: Error) => e instanceof ConsoleSeedMissingError && e.message.includes(Names.SeedFile))
        writeSeedJson({ hives: [] })
        await assert.rejects(ConsoleDelivery.Seed(root, new MemoryRecordMap<unknown>()), ConsoleSeedInvalidError)
    })

    it('a seed with malformed hive elements is refused', async () =>
    {
        writeSeedJson({ tenant, hives: [{ id: Names.HiveId }] })
        await assert.rejects(ConsoleDelivery.Seed(root, new MemoryRecordMap<unknown>()), Names.HivePattern)
        writeSeedJson({ tenant, hives: [null] })
        await assert.rejects(ConsoleDelivery.Seed(root, new MemoryRecordMap<unknown>()), Names.HivePattern)
    })

    it('Compose fails on a missing master key or seed and leaves no data dir behind', async () =>
    {
        const fresh = join(root, Names.FreshDir)
        const e = env()
        e[Names.DataRootVar] = fresh
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(e), new FakeRolloutClient())
        await assert.rejects(() => server.Compose({}, undefined, undefined, db), new RegExp(Names.MasterKeyFile))
        assert.equal(existsSync(fresh), false)
        mkdirSync(fresh)
        writeFileSync(join(fresh, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        await assert.rejects(() => server.Compose({}, undefined, undefined, db), new RegExp(Names.SeedFile))
    })

    it('Compose wires the seeded directory and injected rollout client under its own data root', async () =>
    {
        writeSeed()
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const rollout = new FakeRolloutClient()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env()), rollout)
        const composition = await server.Compose({}, undefined, undefined, db)
        assert.equal(composition.rollout, rollout)
        assert.ok(composition.directory instanceof SeededTenantDirectory)
        assert.equal(composition.directory.GetTenant(Names.TenantId)?.id, Names.TenantId)
        assert.ok(composition.plane.relyingParty)
        assert.ok(composition.plane.clients)
        assert.ok(composition.plane.api)
        assert.equal(composition.database, db)
        assert.ok(composition.host)
        assert.ok(composition.monitor)
    })
})

class Waits
{
    private static readonly PollMs = 10
    private static readonly TimeoutMs = 5000
    private static readonly TimeoutMessage = 'the condition did not hold in time'

    public static async Until(condition: () => boolean): Promise<void>
    {
        const deadline = Date.now() + Waits.TimeoutMs
        while (!condition())
        {
            if (Date.now() > deadline)
            {
                throw new Error(Waits.TimeoutMessage)
            }
            await new Promise<void>(res => setTimeout(res, Waits.PollMs))
        }
    }
}

describe('TenantAdminServer console advert', () =>
{
    const tenant: TenantRecord = {
        id: Names.TenantId, clientId: Names.ClientId, displayName: Names.TenantName, createdAt: Names.Created,
        ownerEmail: Names.OwnerEmail, ownerPrincipalId: Names.PrincipalId, emailDomains: [Names.EmailDomain],
    }
    const hive: HiveRecord = {
        id: Names.HiveId, tenantId: Names.TenantId, displayName: Names.HiveName, createdAt: Names.Created,
        cluster: { kind: Names.ClusterKind } as unknown as HiveRecord['cluster'],
        registry: { kind: Names.RegistryKind } as unknown as HiveRecord['registry'],
    }
    const session: TenantSession = { id: Names.SessionId, tenantId: Names.TenantId, principalId: Names.PrincipalId, expiresAt: Names.Expires }
    const writeConsoleSeed = (): void =>
    {
        writeFileSync(join(root, Names.SeedFile), JSON.stringify({ tenant, hives: [hive] }))
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
    }
    const runEnv = async (url: string): Promise<NodeJS.ProcessEnv> => ({ ...advertEnv(url), [Names.PortVar]: String(await freePort()), [Names.ProbeVar]: Names.ProbeOff })
    let root = ''
    let db = ConsoleDb.Fresh()
    let keyFile = ''
    let channel: Server | undefined
    let posts: Array<{ url: string | undefined; body: unknown }> = []
    /** Hanging requests whose connection the client dropped. */
    let abandoned = 0
    /** What the local agent channel answers a 200 advert with. */
    let answerBody = Names.OkBody

    const baseEnv = (): NodeJS.ProcessEnv => ({ [Names.DataRootVar]: root, [Names.PortVar]: Names.Port, [Names.DomainVar]: Names.Domain })
    const advertEnv = (rolloutUrl: string = Names.RolloutUrl): NodeJS.ProcessEnv => ({
        ...baseEnv(),
        [TenantAdminEnv.ConsoleHost]: Names.ConsoleHost,
        [TenantAdminEnv.FingerprintKeyFile]: keyFile,
        [TenantAdminEnv.RolloutUrl]: rolloutUrl,
        [TenantAdminEnv.RolloutToken]: Names.RolloutToken,
        [TenantAdminEnv.RolloutHiveId]: Names.HiveId,
    })
    const store = (): Promise<ConsoleEmailDomainStore> => ConsoleEmailDomainStore.Open(new MemoryRecordMap<unknown>(), Names.TenantId, tenant.emailDomains)

    beforeEach(() =>
    {
        root = mkdtempSync(join(tmpdir(), Names.TempPrefix))
        db = ConsoleDb.Fresh()
        keyFile = join(root, Names.FingerprintKeyName)
        writeFileSync(keyFile, randomBytes(Names.KeyBytes))
        posts = []
        abandoned = 0
        answerBody = Names.OkBody
    })

    afterEach(async () =>
    {
        const s = channel
        channel = undefined
        if (s !== undefined)
        {
            s.closeAllConnections()
            await new Promise<void>(res => s.close(() => res()))
        }
        rmSync(root, { recursive: true, force: true })
    })

    /** A local agent channel recording every advert; it answers the first `answered` posts and leaves later ones hanging. */
    const listenChannel = async (answered: number = Number.POSITIVE_INFINITY): Promise<string> =>
    {
        channel = createServer((req, res) =>
        {
            const chunks: Buffer[] = []
            req.on('data', (c: Buffer) => chunks.push(c))
            req.on('end', () =>
            {
                posts.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) })
                if (posts.length > answered)
                {
                    res.on(Names.CloseEvent, () => { abandoned++ })
                    return
                }
                res.writeHead(Names.Ok, { [Names.ContentTypeHeader]: Names.JsonType })
                res.end(answerBody)
            })
        })
        await new Promise<void>(res => channel!.listen(0, Names.DefaultBind, () => res()))
        return `http://${Names.DefaultBind}:${(channel!.address() as AddressInfo).port}`
    }

    const freePort = async (): Promise<number> =>
    {
        const probe = createServer()
        await new Promise<void>(res => probe.listen(0, Names.DefaultBind, () => res()))
        const port = (probe.address() as AddressInfo).port
        await new Promise<void>(res => probe.close(() => res()))
        return port
    }

    it('ReadConfig reads the fingerprint key file', () =>
    {
        assert.equal(TenantAdminServer.ReadConfig(baseEnv()).fingerprintKeyFile, undefined)
        assert.equal(TenantAdminServer.ReadConfig({ ...baseEnv(), [TenantAdminEnv.FingerprintKeyFile]: Names.MountedKeyFile }).fingerprintKeyFile, Names.MountedKeyFile)
    })

    it('AdvertSenderOf builds the sender when every setting is present', async () =>
    {
        const lines: string[] = []
        const env = advertEnv()
        const sender = TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line))
        assert.ok(sender instanceof ConsoleAdvertSender)
        assert.equal(sender.Body().consoleUrl, Names.ConsoleUrl)
        assert.equal(sender.Body().fingerprints.length, 1)
        assert.deepEqual(lines, [])
    })

    it('a standalone engine builds no advert sender even with every setting present', async () =>
    {
        const lines: string[] = []
        const env = { ...advertEnv(), PRAGMATIC_ENGINE_MODE: 'standalone' }
        assert.equal(TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line)), undefined)
        assert.equal(lines.length, 1)
        assert.match(lines[0], /standalone engine never contacts Pragmatic/)
    })

    for (const missing of [TenantAdminEnv.ConsoleHost, TenantAdminEnv.FingerprintKeyFile, TenantAdminEnv.RolloutUrl, TenantAdminEnv.RolloutToken, TenantAdminEnv.RolloutHiveId])
    {
        it(`AdvertSenderOf needs the console host, the fingerprint key and the agent channel (${missing})`, async () =>
        {
            const lines: string[] = []
            const env = advertEnv()
            const values = [Names.ConsoleHost, keyFile, Names.RolloutUrl, Names.RolloutToken, Names.HiveId]
            delete env[missing]
            assert.equal(TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line)), undefined)
            assert.equal(lines.length, 1)
            assert.ok(lines[0].includes(missing), lines[0])
            for (const value of values)
            {
                assert.ok(!lines[0].includes(value), 'the line carries no setting value')
            }
        })
    }

    it('the advert is enabled from RolloutUrl + RolloutTokenFile + RolloutHiveId (no static token)', async () =>
    {
        const lines: string[] = []
        const env = advertEnv()
        delete env[TenantAdminEnv.RolloutToken]
        env[TenantAdminEnv.RolloutTokenFile] = Names.RolloutTokenFilePath
        const sender = TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line))
        assert.ok(sender !== undefined)
        assert.deepEqual(lines, [])
    })

    it('with neither a token nor a token file the line names both settings and no value', async () =>
    {
        const lines: string[] = []
        const env = advertEnv()
        delete env[TenantAdminEnv.RolloutToken]
        assert.equal(TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line)), undefined)
        assert.equal(lines.length, 1)
        assert.ok(lines[0].includes(TenantAdminEnv.RolloutToken) && lines[0].includes(TenantAdminEnv.RolloutTokenFile), lines[0])
    })

    it('a key file of the wrong length turns the advert off', async () =>
    {
        writeFileSync(keyFile, randomBytes(Names.KeyBytes - 1))
        const lines: string[] = []
        const env = advertEnv()
        assert.equal(TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), line => lines.push(line)), undefined)
        assert.equal(lines.length, 1)
        assert.ok(lines[0].includes(TenantAdminEnv.FingerprintKeyFile))
        assert.ok(!lines[0].includes(keyFile))
    })

    /** Drives one request through the composed plane's tenant API as the seeded Owner. */
    const handle = async (composition: TenantAdminComposition, method: string, body?: unknown, path: string = Names.EmailDomainsPath): Promise<{ status: number; body: unknown }> =>
    {
        const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, headers: {} })
        let status = 0
        let text = ''
        const res = { writeHead: (s: number) => { status = s }, end: (b: string) => { text = b } }
        await TenantApiDispatch.Handle(composition.plane.api, req as unknown as IncomingMessage, res as unknown as ServerResponse, path, session, composition.directory)
        return { status, body: JSON.parse(text) }
    }

    it('Compose opens the email domains from the seed when no file exists', async () =>
    {
        writeConsoleSeed()
        const lines: string[] = []
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, line => lines.push(line), db)
        assert.deepEqual(composition.emailDomains.Domains, [Names.EmailDomain])
        assert.equal(await ConsoleDb.IsEmpty(db, TenantAdminRegistry.EmailDomains), true)
        assert.equal(composition.advert, undefined, 'no advert outside a configured console')
        assert.equal(lines.length, 3, 'the advert-off line, the gate-off line and the approval-email line')
        assert.equal(lines[1], TenantAdminServer.RegistrationGateOffLine)
        assert.equal(lines[2], TenantAdminApprovalMail.OffLine)
    })

    it('a console outside a pod answers 503 on the graph routes and audits to its database (a pre-A5 registry imported at start)', async () =>
    {
        writeConsoleSeed()
        const record = {
            name: Names.GraphEnvName, type: Names.GraphEnvType, template: Names.GraphEnvTemplate, environmentId: Names.GraphEnvId, tenantId: Names.TenantId,
            hiveId: Names.HiveId, hostPort: Names.GraphEnvPort, containerName: Names.GraphEnvContainer, volumeName: Names.GraphEnvVolume,
            bundleDir: Names.GraphEnvBundle, createdAt: Names.Created, status: Names.GraphEnvStatus,
        }
        writeFileSync(join(root, TenantPlaneComposer.RegistryFile), JSON.stringify({ environments: { [Names.GraphEnvName]: record } }))
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        assert.equal(composition.reach, undefined)
        const get = await handle(composition, Names.Get, undefined, Names.GraphsPath)
        assert.equal(get.status, Names.Unavailable)
        assert.deepEqual(get.body, { error: TenantGraphAccess.UnreachableMessage })
        assert.equal(composition.graphAudit.List().length, 0, 'a read is not audited')
        const post = await handle(composition, Names.Post, { name: Names.GraphName }, Names.GraphsPath)
        assert.equal(post.status, Names.Unavailable)
        assert.equal(existsSync(join(root, TenantPlaneComposer.TenantGraphAuditFile)), false)
        const reloaded = new AuditRegistry(await db.Map(TenantAdminRegistry.GraphAudit))
        await reloaded.Load()
        assert.deepEqual(reloaded.List().map(r => r.status), [Names.Unavailable])
        assert.equal(composition.graphAudit.List().length, 1)
        assert.equal(composition.graphAudit.List()[0].status, Names.Unavailable)
    })

    it('Compose mounts the email-domain route on the console plane', async () =>
    {
        writeConsoleSeed()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        assert.deepEqual(await handle(composition, Names.Get), { status: Names.Ok, body: { domains: [Names.EmailDomain], editable: true, inHive: true, pending: [], verifications: [] } })
    })

    it('Compose serves the desktop surface and its lookup, keeping the email-domain route', async () =>
    {
        writeConsoleSeed()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        assert.deepEqual(await DesktopProbe.Get(composition, Names.ConsolePath), { handled: true, status: Names.Ok, body: { tenantId: Names.TenantId, tenantName: Names.TenantName } })
        assert.deepEqual(await handle(composition, Names.Get), { status: Names.Ok, body: { domains: [Names.EmailDomain], editable: true, inHive: true, pending: [], verifications: [] } })
    })

    it('Compose names the realm in /desktop/console only while the desktop realm sign-in is on, and takes its access tokens either way (E spec S4, S5)', async () =>
    {
        writeConsoleSeed()
        for (const [setting, names] of [[undefined, true], ['true', true], ['false', false], ['off', false]] as const)
        {
            const realm = new DesktopTestRealm()
            let composition: TenantAdminComposition | undefined
            try
            {
                const idpEnv = await realm.Start(root)
                const env = { ...baseEnv(), ...idpEnv, ...(setting === undefined ? {} : { [TenantAdminEnv.DesktopRealmSignIn]: setting }) }
                composition = await new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient()).Compose(env, undefined, () => undefined, ConsoleDb.Fresh())
                const readsBefore = realm.Reads
                const lookup = { tenantId: Names.TenantId, tenantName: Names.TenantName }
                const body = names ? { ...lookup, signIn: { issuer: realm.Issuer, clientId: DesktopTestRealm.PlexusClientId } } : lookup
                assert.deepEqual(await DesktopProbe.Get(composition, Names.ConsolePath), { handled: true, status: Names.Ok, body }, String(setting))
                assert.equal(realm.Reads - readsBefore, names ? 1 : 0, 'the lookup itself read the realm discovery (on) or nothing (off): ' + String(setting))
                const targets = await DesktopProbe.Get(composition, Names.TargetsPath, await realm.Access())
                assert.equal(targets.status, Names.Ok, 'a realm access token is a desktop bearer whatever the setting: ' + String(setting))
                assert.equal((await DesktopProbe.Get(composition, Names.TargetsPath, Names.NotAToken)).status, Names.Unauthorized)
            }
            finally
            {
                await composition?.host.Close()
                await realm.Stop()
            }
        }
    })

    it('Compose opens the console registration (a pre-A5 file imported at start) and passes it to the host when the advert is configured', async () =>
    {
        writeConsoleSeed()
        writeFileSync(join(root, ConsoleRegistration.FileName), JSON.stringify({ state: 'refused' }))
        const env = advertEnv()
        const lines: string[] = []
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        const composition = await server.Compose(env, undefined, line => lines.push(line), db)
        assert.ok(composition.advert !== undefined)
        assert.equal(composition.registration.IsRefused, true)
        assert.deepEqual(lines.filter(l => !l.startsWith(Names.ImportLinePrefix)), [TenantAdminApprovalMail.OffLine], 'only the approval-email line')
        await composition.host.Listen(0, Names.DefaultBind)
        try
        {
            const { port } = composition.host.Address()
            const answer = await fetch(`http://${Names.DefaultBind}:${port}${Names.TargetsPath}`)
            assert.equal(answer.status, Names.Unavailable)
            assert.deepEqual(await answer.json(), ConsoleRegistration.RefusedBody)
        }
        finally
        {
            await composition.host.Close()
        }
    })

    for (const broken of [Names.MissingSettingCase, Names.BadKeyFileCase])
    {
        it(`Compose turns the registration gate off when there is no advert sender (${broken}): a saved Refused state leaves /desktop/* served`, async () =>
        {
            writeConsoleSeed()
            writeFileSync(join(root, ConsoleRegistration.FileName), Names.RefusedFileBody)
            const env = advertEnv()
            if (broken === Names.BadKeyFileCase)
            {
                writeFileSync(keyFile, randomBytes(Names.KeyBytes - 1))
            }
            else
            {
                delete env[TenantAdminEnv.RolloutHiveId]
            }
            const lines: string[] = []
            const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
            const composition = await server.Compose(env, undefined, line => lines.push(line), db)
            assert.equal(composition.advert, undefined)
            assert.equal(composition.registration.IsRefused, false)
            assert.deepEqual(lines.filter(l => l === TenantAdminServer.RegistrationGateOffLine), [TenantAdminServer.RegistrationGateOffLine])
            assert.equal(lines.filter(l => !l.startsWith(Names.ImportLinePrefix)).length, 3, 'the advert-off line, the gate-off line and the approval-email line')
            await composition.host.Listen(0, Names.DefaultBind)
            try
            {
                const { port } = composition.host.Address()
                const answer = await fetch(`http://${Names.DefaultBind}:${port}${Names.TargetsPath}`)
                assert.equal(answer.status, Names.Unauthorized)
                assert.notDeepEqual(await answer.json(), ConsoleRegistration.RefusedBody)
            }
            finally
            {
                await composition.host.Close()
            }
            assert.equal(readFileSync(join(root, ConsoleRegistration.FileName), Names.Utf8), Names.RefusedFileBody, 'the saved file is left alone')
            assert.equal(await ConsoleDb.Read(db, TenantAdminRegistry.Registration, ConsoleRegistration.StateKey), 'refused', 'and so is the stored state')
        })
    }

    it('Compose passes the registration to the advert sender: a 200 answer restores a Refused console', async () =>
    {
        writeConsoleSeed()
        writeFileSync(join(root, ConsoleRegistration.FileName), JSON.stringify({ state: 'refused' }))
        const env = await runEnv(await listenChannel())
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        const composition = await server.Run(env, () => undefined, db)
        try
        {
            assert.equal(posts.length, 1)
            assert.equal(composition.registration.IsRefused, false)
            assert.equal(await ConsoleDb.Read(db, TenantAdminRegistry.Registration, ConsoleRegistration.StateKey), 'registered')
        }
        finally
        {
            await server.Close()
        }
    })

    it('Compose with full advert settings attaches the agent channel as the email domains\' verify channel', async () =>
    {
        writeConsoleSeed()
        const verification = { domain: Names.EmailDomain, token: Names.VerifyToken, verified: true, state: DomainApprovalState.Verified }
        answerBody = JSON.stringify({ verification })
        const env = advertEnv(await listenChannel())
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        const composition = await server.Compose(env, undefined, () => undefined, db)
        assert.ok(composition.advert !== undefined)
        const view = await composition.emailDomains.Verify(Names.TenantId, Names.EmailDomain)
        assert.deepEqual(posts, [{ url: Names.VerifyPath, body: { domain: Names.EmailDomain } }], 'Verify reached the agent channel, not the no-channel sentence')
        assert.deepEqual(view.verifications, [DomainVerificationRecord.ViewOf(verification)])
        const routed = await handle(composition, Names.Post, { domain: Names.EmailDomain }, Names.EmailDomainsVerifyPath)
        assert.equal(routed.status, Names.Ok)
        assert.equal(posts.length, 2, 'the tenant-plane verify route goes through the same channel')
    })

    it('Compose without advert settings leaves Verify on the no-channel sentence', async () =>
    {
        writeConsoleSeed()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        await assert.rejects(() => composition.emailDomains.Verify(Names.TenantId, Names.EmailDomain),
            (e: Error) => e instanceof DomainVerificationUnavailableError && e.message === Names.NoChannelMessage)
    })

    it('AdvertSenderOf hands each outcome to the registration it is given', async () =>
    {
        const registration = await ConsoleRegistration.Open(new MemoryRecordMap<unknown>(), () => undefined)
        await registration.Observe(AdvertOutcome.Refused, AdvertTrigger.Timer)
        await registration.Observe(AdvertOutcome.Refused, AdvertTrigger.Timer)
        const env = advertEnv(await listenChannel())
        const sender = TenantAdminServer.AdvertSenderOf(env, TenantAdminServer.ReadConfig(env), tenant, await store(), () => undefined, undefined, registration)
        assert.ok(sender !== undefined)
        await sender.Start()
        try
        {
            assert.equal(registration.IsRefused, false)
        }
        finally
        {
            sender.Stop()
            await sender.Idle()
        }
    })

    it('a PUT on the console route writes the console store and its record, never the seeded record', async () =>
    {
        writeConsoleSeed()
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(baseEnv()), new FakeRolloutClient())
        const composition = await server.Compose({}, undefined, () => undefined, db)
        const answer = await handle(composition, Names.Put, { domains: [Names.NewEmailDomain] })
        assert.deepEqual(answer, { status: Names.Ok, body: { domains: [Names.NewEmailDomain], editable: true, inHive: true, pending: [], verifications: [] } })
        assert.deepEqual(composition.emailDomains.Domains, [Names.NewEmailDomain])
        assert.deepEqual(await ConsoleDb.Read(db, TenantAdminRegistry.EmailDomains, ConsoleEmailDomainStore.DomainsKey), [Names.NewEmailDomain])
        assert.deepEqual(composition.directory.Tenant.emailDomains, [Names.EmailDomain], 'the seeded record is untouched')
        assert.deepEqual((JSON.parse(readFileSync(join(root, Names.SeedFile), Names.Utf8)) as { tenant: TenantRecord }).tenant.emailDomains, [Names.EmailDomain])
    })

    it('Close after a failed Listen is a no-op', async () =>
    {
        writeConsoleSeed()
        const url = await listenChannel()
        const blocker = createServer()
        await new Promise<void>(res => blocker.listen(0, Names.DefaultBind, () => res()))
        try
        {
            const env = { ...(await runEnv(url)), [Names.PortVar]: String((blocker.address() as AddressInfo).port) }
            const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
            await assert.rejects(() => server.Run(env, () => undefined, db))
            assert.equal(posts.length, 0, 'no advert from a console that never listened')
            await server.Close()
        }
        finally
        {
            await new Promise<void>(res => blocker.close(() => res()))
        }
    })

    it('Close aborts a send in flight and waits for it, with no late log', async () =>
    {
        writeConsoleSeed()
        const url = await listenChannel(1)
        const env = await runEnv(url)
        const lines: string[] = []
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        const composition = await server.Run(env, line => lines.push(line), db)
        await composition.emailDomains.Set(Names.TenantId, [Names.NewEmailDomain])
        await Waits.Until(() => posts.length === 2)
        await server.Close()
        await Waits.Until(() => abandoned === 1)
        await new Promise<void>(res => setTimeout(res, Names.SettleMs))
        assert.deepEqual(lines.filter(l => l.includes(Names.SendFailed)), [], 'the aborted send is not reported')
    })

    it('an Owner reset in the advert answer ends the seeded Owner sessions and writes the applied marker', async () =>
    {
        writeConsoleSeed()
        // Sessions the console's own store holds before it starts: the Owner's (console and desktop) and someone else's.
        const before = new TenantSessions(await db.SessionRepositories(), false)
        const ownerConsole = (await before.Store.Issue(Names.PrincipalId, TenantSessionClaims.Of(Names.TenantId, Names.OwnerEmail))).Token
        const ownerDesktop = (await before.IssueDesktop(new SignedInIdentity(Names.PrincipalId, TenantSessionClaims.Of(Names.TenantId, Names.OwnerEmail)))).Token
        const other = (await before.Store.Issue(Names.OtherPrincipalId, TenantSessionClaims.Of(Names.TenantId, undefined))).Token
        await new Promise<void>(res => setTimeout(res, Names.TickMs))
        answerBody = JSON.stringify({ refusedEmailDomains: [], ownerResetAt: Names.OwnerResetAt })
        const url = await listenChannel()
        const env = await runEnv(url)
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        await server.Run(env, () => undefined, db)
        try
        {
            assert.equal(await ConsoleDb.Read(db, TenantAdminRegistry.OwnerResetApplied, ConsoleOwnerResetFollower.AppliedKey), Names.OwnerResetAt)
            const after = new TenantSessions(await db.SessionRepositories(), false)
            assert.equal(await after.Store.Validate(ownerConsole), null, 'the Owner console session is refused')
            assert.equal(await after.Store.Validate(ownerDesktop), null, 'the Owner desktop session is refused')
            assert.notEqual(await after.Store.Validate(other), null, 'another principal keeps its session')
        }
        finally
        {
            await server.Close()
        }
    })

    it('in a pod, an Owner reset in the advert answer closes the Owner relays of the composed relay itself', async () =>
    {
        // A pod console: the seeded hive is attachable and a service account is mounted, so the relay is composed.
        writeFileSync(join(root, Names.SeedFile), JSON.stringify({ tenant, hives: [{ ...hive, cluster: { backend: 'local', mode: 'attach' } }] }))
        writeFileSync(join(root, Names.MasterKeyFile), randomBytes(Names.KeyBytes))
        const saRoot = join(root, Names.ServiceAccountDir)
        mkdirSync(saRoot)
        writeFileSync(join(saRoot, Names.TokenFile), Names.TokenFile)
        writeFileSync(join(saRoot, Names.CaFile), Names.CaFile)
        answerBody = JSON.stringify({ refusedEmailDomains: [], ownerResetAt: Names.OwnerResetAt })
        const env = { ...(await runEnv(await listenChannel())), [Names.ServiceHostVar]: Names.ServiceHost }
        const trap = new NetworkTrap()
        trap.Install()
        const composition = await new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient()).Compose(env, saRoot, () => undefined, db)
        try
        {
            const relay = composition.plane.relay
            assert.ok(relay !== undefined, 'the pod console composes the relay')
            // The relay instance the host serves: its ClosePrincipal is what ends open relay sockets (DesktopRelay tests
            // prove each open pipe closes). Spied here, so a follower built over any other principal registry fails this.
            const closed: Array<[string, string]> = []
            const close = relay.ClosePrincipal.bind(relay)
            relay.ClosePrincipal = (tenantId: string, principalId: string) =>
            {
                closed.push([tenantId, principalId])
                return close(tenantId, principalId)
            }
            await composition.host.Listen(0, Names.DefaultBind)
            await composition.advert?.Start()
            assert.ok(composition.advert !== undefined, 'the configured console adverts')
            assert.equal(await ConsoleDb.Read(db, TenantAdminRegistry.OwnerResetApplied, ConsoleOwnerResetFollower.AppliedKey), Names.OwnerResetAt)
            assert.deepEqual(closed, [[Names.TenantId, Names.PrincipalId]], 'the Owner relays of the served relay are closed')
            assert.deepEqual(trap.Calls, [], 'no Kubernetes API call and no kubectl process')
        }
        finally
        {
            composition.advert?.Stop()
            await composition.advert?.Idle()
            await composition.host.Close()
            trap.Restore()
        }
    })

    it('Run sends the advert after listening and Close stops it', async () =>
    {
        writeConsoleSeed()
        const url = await listenChannel()
        const env = await runEnv(url)
        const server = new TenantAdminServer(TenantAdminServer.ReadConfig(env), new FakeRolloutClient())
        const composition = await server.Run(env, undefined, db)
        try
        {
            assert.ok(composition.advert instanceof ConsoleAdvertSender)
            assert.equal(posts.length, 1)
            assert.equal(posts[0].url, Names.AdvertPath)
            assert.deepEqual((posts[0].body as { emailDomains: string[] }).emailDomains, [Names.EmailDomain])
            await composition.emailDomains.Set(Names.TenantId, [Names.NewEmailDomain])
            await Waits.Until(() => posts.length === 2)
            assert.deepEqual((posts[1].body as { emailDomains: string[] }).emailDomains, [Names.NewEmailDomain], 'a domain change is sent at once')
        }
        finally
        {
            await server.Close()
        }
        await composition.emailDomains.Set(Names.TenantId, [Names.EmailDomain])
        await new Promise<void>(res => setTimeout(res, Names.SettleMs))
        assert.equal(posts.length, 2, 'nothing more after Close')
        assert.equal(composition.emailDomains.Changed.subscriberCount, 0)
    })
})

describe('UnconfiguredRolloutClient', () =>
{
    it('fails closed on every method', async () =>
    {
        const client = new UnconfiguredRolloutClient()
        await assert.rejects(() => client.ManifestsFor(Names.TenantId), RolloutUnavailableError)
        await assert.rejects(() => client.StatusFor(Names.HiveId), RolloutUnavailableError)
        await assert.rejects(() => client.AdoptTarget(Names.HiveId, Names.Unused), RolloutUnavailableError)
    })

    it('TenantApiEndpoint answers 503 with a clear message for manifests and rollout status', async () =>
    {
        const hive = { id: Names.HiveId, tenantId: Names.TenantId }
        const directory = { GetHive: () => hive, GetTenant: () => undefined, ListHives: () => [hive] } as unknown as never
        const stub = {} as unknown as never
        const endpoint = new TenantApiEndpoint(stub, directory, new UnconfiguredRolloutClient(), new HiveOrchestratorFactory(), new EnvironmentPlacement(directory))
        const session: TenantSession = { id: 's', tenantId: Names.TenantId, principalId: 'p', expiresAt: Names.Expires }
        for (const path of [Names.ManifestsPath, Names.HivesPathPrefix + Names.HiveId + Names.RolloutPathSuffix])
        {
            let status = 0
            let body = ''
            const res = { writeHead: (s: number) => { status = s }, end: (b: string) => { body = b } }
            await TenantApiDispatch.Handle(endpoint, { method: Names.Get } as unknown as IncomingMessage, res as unknown as ServerResponse, path, session, directory as unknown as { GetTenant: () => undefined })
            assert.equal(status, Names.Unavailable)
            assert.match(body, Names.NoRolloutPattern)
        }
    })
})

describe('TenantAdminServer.RolloutClientFrom', () =>
{
    it('uses the unconfigured default when no rollout URL is set', () =>
    {
        assert.ok(TenantAdminServer.RolloutClientFrom({}) instanceof UnconfiguredRolloutClient)
    })

    it('builds the HTTP client when the URL, token and hive id are set', () =>
    {
        const client = TenantAdminServer.RolloutClientFrom({
            PRAGMATIC_TENANT_ADMIN_ROLLOUT_URL: 'http://channel.example:7000',
            PRAGMATIC_TENANT_ADMIN_ROLLOUT_TOKEN: 'tok',
            PRAGMATIC_TENANT_ADMIN_ROLLOUT_HIVE_ID: 'hive-a',
        })
        assert.ok(client instanceof HttpRolloutClient)
    })

    it('fails naming the variable when the URL is set without a token', () =>
    {
        assert.throws(
            () => TenantAdminServer.RolloutClientFrom({ PRAGMATIC_TENANT_ADMIN_ROLLOUT_URL: 'http://c:1', PRAGMATIC_TENANT_ADMIN_ROLLOUT_HIVE_ID: 'h' }),
            /PRAGMATIC_TENANT_ADMIN_ROLLOUT_TOKEN/)
    })
})

describe('TenantAdminServer.BuildIdpService', () =>
{
    it('selects the injected connection-only service when the issuer env is present, else the unconfigured one', () =>
    {
        const injected = TenantAdminServer.BuildIdpService({ PRAGMATIC_IDP_BROWSER_BASE_URL: 'https://b', PRAGMATIC_IDP_BASE_URL: 'https://i', PRAGMATIC_IDP_CA_FILE: '/ca', PRAGMATIC_IDP_ADMIN_TOKEN_FILE: '/t' })
        assert.ok(injected instanceof InjectedIdpService)
        assert.ok(TenantAdminServer.BuildIdpService({}) instanceof UnconfiguredIdpService)
    })

    it('without an injected IdP knows no tenant IdP, never launches one and has nothing to tear down', async () =>
    {
        const idp = TenantAdminServer.BuildIdpService({})
        assert.equal(await idp.ConnectForTenant('acme'), undefined)
        await assert.rejects(idp.EnsureForTenant('acme', 'Acme'), /No identity provider is configured/)
        await idp.TeardownForTenant('acme')
    })
})
