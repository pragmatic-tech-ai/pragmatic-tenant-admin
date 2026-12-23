import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { KubeContentType, KubeMethod, type IKubeTransport, type KubeResponse } from '@pragmatic-tech-ai/pragmatic-kube'
import {
    ComponentAtVersion, ConsoleEnvironmentListing, EnvironmentReadiness, ConsoleIntentCall, ConsoleIntentLink, ConsoleIntentOutcome, ConsoleIntentRefusal, CreateEnvironment, CreateGraph, DeleteEnvironment, EnvironmentPurpose,
    IntentFailure, IntentProgress, Repair, RepairScope, Rotate, RotationSubject, UpdateEnvironment,
} from '@pragmatic-tech-ai/pragmatic-hive-protocol'
import {
    EnvironmentExistsError, EnvStatus, EnvType, GraphExistsError, GraphNameInvalidError, Template, type EnvironmentRecord, type GraphDto, type IEnvironmentService, type IGraphService, type IRecordMap,
} from '../../tenant-plane/index.js'
import { AgentCallerCheck } from '../agent-caller-check.js'
import { EnvironmentIntentApplier, type IConsoleCertificateRenewal } from '../environment-intent-applier.js'
import { CallerReviewBudget, EnvironmentIntentEndpoint, type IAgentCallers } from '../environment-intent-endpoint.js'
import { ConsoleEnvironments } from '../console-environment-listing.js'

/** The console's environment service, standing in: records the calls. */
class FakeEnvironments implements Pick<IEnvironmentService, 'Create' | 'Delete' | 'Restart' | 'List' | 'ListReconciled'>
{
    public readonly Records: EnvironmentRecord[] = []
    public readonly Calls: unknown[][] = []
    public Fail: Error | undefined
    /** When set, Create waits on it (a create still running when the agent retries). */
    public Gate: Promise<void> | undefined

    public async Create(name: string, template: Template, type: EnvType, hostPort?: number, hiveId?: string, creatorPrincipalId?: string): Promise<EnvironmentRecord>
    {
        this.Calls.push(['create', name, template, type, hostPort, hiveId, creatorPrincipalId])
        await this.Gate
        if (this.Fail !== undefined)
        {
            throw this.Fail
        }
        const record: EnvironmentRecord = { name, type, template, environmentId: name, hiveId, createdAt: '2026-11-24T00:00:00.000Z', status: EnvStatus.Running }
        this.Records.push(record)
        return record
    }

    public async Delete(name: string): Promise<void>
    {
        this.Calls.push(['delete', name])
        this.Records.splice(this.Records.findIndex(record => record.name === name), 1)
    }

    public async Restart(name: string): Promise<EnvironmentRecord>
    {
        this.Calls.push(['restart', name])
        return this.Records.find(record => record.name === name) as EnvironmentRecord
    }

    public List(): readonly EnvironmentRecord[]
    {
        return this.Records
    }

    public async ListReconciled(): Promise<readonly EnvironmentRecord[]>
    {
        return this.Records
    }
}

/** The console's graph service, standing in: records the create calls, and can be made to fail. */
class FakeGraphs implements Pick<IGraphService, 'Create'>
{
    public readonly Calls: unknown[][] = []
    public Fail: Error | undefined

    public async Create(envName: string, name: string, description: string): Promise<GraphDto>
    {
        this.Calls.push(['create', envName, name, description])
        if (this.Fail !== undefined)
        {
            throw this.Fail
        }
        return { name, description, packageCount: 0, createdAt: '2026-11-24T00:00:00.000Z' }
    }
}

class MemoryMap implements IRecordMap<string>
{
    public readonly Location = 'memory'
    public Saved = new Map<string, string>()

    public async Load(): Promise<ReadonlyMap<string, string>>
    {
        return new Map(this.Saved)
    }

    public async Save(all: ReadonlyMap<string, string>): Promise<void>
    {
        this.Saved = new Map(all)
    }
}

class FakeCertificate implements IConsoleCertificateRenewal
{
    public Renewed = 0

    public constructor(private readonly own: boolean)
    {
    }

    public async Renew(): Promise<boolean>
    {
        this.Renewed += this.own ? 1 : 0
        return this.own
    }
}

class AllowList implements IAgentCallers
{
    public async IsAgent(authorization: string | undefined): Promise<boolean>
    {
        return authorization === 'Bearer agent-token-0123456789'
    }
}

/** TokenReview, standing in: authenticates the tokens it was given as their usernames for their audiences. */
class FakeTokenReviews implements IKubeTransport
{
    public readonly Reviews: string[] = []

    public constructor(private readonly users: ReadonlyMap<string, { Username: string, Audiences: string[] }>)
    {
    }

    public async Send(method: KubeMethod, path: string, body: string | undefined, contentType: KubeContentType): Promise<KubeResponse>
    {
        assert.equal(method, KubeMethod.Post)
        assert.equal(contentType, KubeContentType.Json)
        assert.equal(path, '/apis/authentication.k8s.io/v1/tokenreviews')
        const review = JSON.parse(body ?? '{}') as { spec: { token: string, audiences: string[] } }
        this.Reviews.push(review.spec.audiences.join(','))
        const user = this.users.get(review.spec.token)
        const status = user === undefined ? { authenticated: false } : { authenticated: true, user: { username: user.Username }, audiences: user.Audiences }
        return { status: 201, body: JSON.stringify({ status }) }
    }
}

class EndpointWorld
{
    public static readonly Agent = 'system:serviceaccount:pragmatic-system:pragmatic-hive-hvabc-agent'
    public static readonly Version = '0.1.0-early.20'
    public readonly Environments = new FakeEnvironments()
    public readonly Graphs = new FakeGraphs()
    public readonly Created = new MemoryMap()
    public readonly Certificate: FakeCertificate

    public constructor(ownCertificate: boolean = true)
    {
        this.Certificate = new FakeCertificate(ownCertificate)
    }

    public Applier(certificate: IConsoleCertificateRenewal | undefined = this.Certificate): EnvironmentIntentApplier
    {
        return new EnvironmentIntentApplier({ Service: this.Environments, Graphs: this.Graphs, HiveId: () => 'acme-hive', Creator: () => 'owner', EngineVersion: EndpointWorld.Version, Created: this.Created, Certificate: certificate })
    }

    public async Endpoint(): Promise<{ Endpoint: EnvironmentIntentEndpoint, Url: string, Events: string[] }>
    {
        const events: string[] = []
        const applier = this.Applier()
        const endpoint = new EnvironmentIntentEndpoint(applier, new ConsoleEnvironments(this.Environments, applier, () => 'acme-hive', EndpointWorld.Version), new AllowList(), { Event: (event, code) => events.push(event + (code === undefined ? '' : ':' + code)) })
        await endpoint.Listen(0, '127.0.0.1')
        return { Endpoint: endpoint, Url: 'http://127.0.0.1:' + endpoint.Address().port + ConsoleIntentLink.Path, Events: events }
    }

    public static async Post(url: string, body: unknown, token: string = 'agent-token-0123456789'): Promise<{ status: number, json: Record<string, unknown> }>
    {
        const response = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        return { status: response.status, json: await response.json() as Record<string, unknown> }
    }
}

describe('EnvironmentIntentEndpoint', () =>
{
    it('an environment intent from another service account is 403 and nothing is applied', async () =>
    {
        const world = new EndpointWorld()
        const { Endpoint, Url, Events } = await world.Endpoint()
        try
        {
            const call = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null)).ToJson()
            const refused = await EndpointWorld.Post(Url, call, 'another-token-0123456789')
            assert.equal(refused.status, 403)
            assert.deepEqual(refused.json, ConsoleIntentLink.RefusalBody(ConsoleIntentRefusal.NotAgent))
            assert.equal(world.Environments.Calls.length, 0)
            assert.ok(Events.every(event => !event.includes('token')))
            const malformed = await EndpointWorld.Post(Url, { IntentId: 'inabcdefghijkl', Action: new Repair(RepairScope.Engine, null).ToJson() })
            assert.equal(malformed.status, 400)
            assert.equal(malformed.json.code, ConsoleIntentRefusal.Malformed)
            assert.equal((await fetch(Url, { method: 'GET' })).status, 405)
            const tooLarge = await EndpointWorld.Post(Url, { IntentId: 'inabcdefghijkl', Padding: 'x'.repeat(ConsoleIntentLink.BodyLimit) })
            assert.equal(tooLarge.status, 413)
            assert.deepEqual(tooLarge.json, ConsoleIntentLink.RefusalBody(ConsoleIntentRefusal.Malformed), 'a coded refusal the agent reads')
            assert.equal((await fetch(Url.replace(ConsoleIntentLink.Path, '/internal/other'), { method: 'POST' })).status, 404)
        }
        finally
        {
            await Endpoint.Close()
        }
    })

    it('create-environment through the endpoint creates the environment as the console\'s own action does', async () =>
    {
        const world = new EndpointWorld()
        const { Endpoint, Url } = await world.Endpoint()
        try
        {
            const reply = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null)).ToJson())
            assert.equal(reply.status, 200)
            assert.deepEqual(reply.json, ConsoleIntentOutcome.Applied.ToJson())
            // RouteEnvCreate's call: name, template, type, no host port, the console's hive, and a creator, so the runtime
            // environment is seeded with its administrator as a console create is: here the tenant's Owner principal.
            assert.deepEqual(world.Environments.Calls[0], ['create', 'prod', Template.RuntimePostgres, EnvType.Runtime, undefined, 'acme-hive', 'owner'])
            const dev = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('inbbbbbbbbbbbb', new CreateEnvironment('dev', EnvironmentPurpose.Development, EndpointWorld.Version)).ToJson())
            assert.equal(dev.json.Progress, IntentProgress.Applied)
            assert.deepEqual(world.Environments.Calls[1], ['create', 'dev', Template.DevBlank, EnvType.Development, undefined, 'acme-hive', 'owner'])
        }
        finally
        {
            await Endpoint.Close()
        }
    })

    it('create-graph through the endpoint creates the graph in its environment as the console\'s own action does', async () =>
    {
        const world = new EndpointWorld()
        const { Endpoint, Url } = await world.Endpoint()
        try
        {
            const reply = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('inabcdefghijkl', new CreateGraph('dev', 'sales', 'the sales graph')).ToJson())
            assert.equal(reply.status, 200)
            assert.deepEqual(reply.json, ConsoleIntentOutcome.Applied.ToJson())
            assert.deepEqual(world.Graphs.Calls[0], ['create', 'dev', 'sales', 'the sales graph'])
            // A graph already present (a retry, or any pre-existing one of that name) is ensure-exists: still Applied.
            world.Graphs.Fail = new GraphExistsError('sales')
            const again = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('inabcdefghijkl', new CreateGraph('dev', 'sales', 'the sales graph')).ToJson())
            assert.equal(again.json.Progress, IntentProgress.Applied)
            // A name the graph store rejects is a precheck refusal; any other failure is apply-failed.
            world.Graphs.Fail = new GraphNameInvalidError('BAD')
            const bad = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('inbbbbbbbbbbbb', new CreateGraph('dev', 'g', '')).ToJson())
            assert.equal(bad.json.Progress, IntentProgress.Failed)
            assert.equal(bad.json.Failure, IntentFailure.PrecheckRefused)
            world.Graphs.Fail = new Error('environment not ready')
            const failed = await EndpointWorld.Post(Url, ConsoleIntentCall.Create('incccccccccccc', new CreateGraph('dev', 'g', '')).ToJson())
            assert.equal(failed.json.Progress, IntentProgress.Failed)
            assert.equal(failed.json.Failure, IntentFailure.ApplyFailed)
        }
        finally
        {
            await Endpoint.Close()
        }
    })
})

describe('EnvironmentIntentApplier', () =>
{
    it('a retried create is applied once; another environment of that name is environment-exists', async () =>
    {
        const world = new EndpointWorld()
        const create = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        assert.equal((await world.Applier().Apply(create)).Progress, IntentProgress.Applied)
        // A console restarted between the two: the intent's environment is found by the noted id.
        assert.equal((await world.Applier().Apply(create)).Progress, IntentProgress.Applied)
        assert.equal(world.Environments.Calls.length, 1)
        const other = ConsoleIntentCall.Create('inbbbbbbbbbbbb', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        assert.deepEqual((await world.Applier().Apply(other)).ToJson(), { Progress: IntentProgress.Failed, Failure: IntentFailure.EnvironmentExists })
        world.Environments.Fail = new EnvironmentExistsError('stage')
        assert.equal((await world.Applier().Apply(ConsoleIntentCall.Create('inhhhhhhhhhhhh', new CreateEnvironment('stage', EnvironmentPurpose.Development, null)))).Failure, IntentFailure.EnvironmentExists)
        world.Environments.Fail = new Error('quota')
        assert.equal((await world.Applier().Apply(ConsoleIntentCall.Create('indddddddddddd', new CreateEnvironment('qa', EnvironmentPurpose.Development, null)))).Failure, IntentFailure.ApplyFailed)
    })

    it('a retry while the create runs waits for the same create and answers its outcome, not environment-exists', async () =>
    {
        const world = new EndpointWorld()
        let open = (): void => undefined
        world.Environments.Gate = new Promise<void>(resolve => { open = resolve })
        const applier = world.Applier()
        const create = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        const first = applier.Apply(create)
        const retry = applier.Apply(create)
        open()
        assert.deepEqual([(await first).Progress, (await retry).Progress], [IntentProgress.Applied, IntentProgress.Applied])
        assert.equal(world.Environments.Calls.length, 1, 'one create')
    })

    it('a name taken meanwhile is environment-exists, and a later retry never takes that environment for this intent\'s', async () =>
    {
        const world = new EndpointWorld()
        const create = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        world.Environments.Fail = new EnvironmentExistsError('prod')
        assert.equal((await world.Applier().Apply(create)).Failure, IntentFailure.EnvironmentExists)
        assert.equal(world.Created.Saved.has('inabcdefghijkl'), false, 'the note is removed')
        // Someone else's environment of that name is there now.
        world.Environments.Fail = undefined
        world.Environments.Records.push({ name: 'prod', type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: 'prod', createdAt: '', status: EnvStatus.Running })
        assert.equal((await world.Applier().Apply(create)).Failure, IntentFailure.EnvironmentExists)
    })

    it('a create that failed otherwise forgets the note too: a later same-named environment is never claimed', async () =>
    {
        const world = new EndpointWorld()
        const create = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        world.Environments.Fail = new Error('quota')
        assert.equal((await world.Applier().Apply(create)).Failure, IntentFailure.ApplyFailed)
        assert.equal(world.Created.Saved.has('inabcdefghijkl'), false)
        world.Environments.Fail = undefined
        world.Environments.Records.push({ name: 'prod', type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: 'prod', createdAt: '', status: EnvStatus.Running })
        assert.equal((await world.Applier().Apply(create)).Failure, IntentFailure.EnvironmentExists)
    })

    it('a console that stopped mid-create creates again for the noted intent when nothing was registered', async () =>
    {
        const world = new EndpointWorld()
        world.Created.Saved.set('inabcdefghijkl', 'prod')
        const create = ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null))
        assert.equal((await world.Applier().Apply(create)).Progress, IntentProgress.Applied)
        assert.equal(world.Environments.Calls.length, 1)
    })

    it('a version other than the engine\'s is version-unavailable; update and repair restart the environment or find none', async () =>
    {
        const world = new EndpointWorld()
        const applier = world.Applier()
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, '9.9.9')))).Failure, IntentFailure.VersionUnavailable)
        assert.equal(world.Environments.Calls.length, 0)
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('inbbbbbbbbbbbb', new UpdateEnvironment('prod', EndpointWorld.Version)))).Failure, IntentFailure.EnvironmentNotFound)
        await applier.Apply(ConsoleIntentCall.Create('incccccccccccc', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null)))
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('indddddddddddd', new UpdateEnvironment('prod', '9.9.9')))).Failure, IntentFailure.VersionUnavailable)
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('ineeeeeeeeeeee', new UpdateEnvironment('prod', EndpointWorld.Version)))).Progress, IntentProgress.Applied)
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('inffffffffffff', new Repair(RepairScope.Environment, 'prod')))).Progress, IntentProgress.Applied)
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('ingggggggggggg', new Repair(RepairScope.Environment, 'nope')))).Failure, IntentFailure.EnvironmentNotFound)
        assert.deepEqual(world.Environments.Calls.filter(call => call[0] === 'restart'), [['restart', 'prod'], ['restart', 'prod']])
    })

    it('delete is idempotent; a failed environment reports not-ready', async () =>
    {
        const world = new EndpointWorld()
        const applier = world.Applier()
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('inabcdefghijkl', new DeleteEnvironment('prod')))).Progress, IntentProgress.Applied)
        assert.equal(world.Environments.Calls.length, 0)
        await applier.Apply(ConsoleIntentCall.Create('inbbbbbbbbbbbb', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null)))
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('incccccccccccc', new DeleteEnvironment('prod')))).Progress, IntentProgress.Applied)
        assert.deepEqual(world.Environments.Calls.at(-1), ['delete', 'prod'])
        world.Environments.Records.push({ name: 'broken', type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: 'broken', createdAt: '', status: EnvStatus.Failed })
        assert.equal((await applier.Apply(ConsoleIntentCall.Create('indddddddddddd', new Repair(RepairScope.Environment, 'broken')))).Failure, IntentFailure.NotReady)
    })

    it('the ingress rotation renews the engine\'s own certificate; an operator\'s certificate, or none, is precheck-refused', async () =>
    {
        const rotate = ConsoleIntentCall.Create('inabcdefghijkl', new Rotate(RotationSubject.IngressCertificate, null))
        const own = new EndpointWorld(true)
        assert.equal((await own.Applier().Apply(rotate)).Progress, IntentProgress.Applied)
        assert.equal(own.Certificate.Renewed, 1)
        const operator = new EndpointWorld(false)
        assert.equal((await operator.Applier().Apply(rotate)).Failure, IntentFailure.PrecheckRefused)
        assert.equal((await operator.Applier(undefined).Apply(rotate)).Failure, IntentFailure.PrecheckRefused)
        assert.equal(ConsoleIntentCall.Forwards(new ComponentAtVersion('pragmatic-tenant-admin', '0.1.15', 'sha256:' + 'a'.repeat(64), 'sha256:' + 'b'.repeat(64), null)), false)
    })
})

describe('AgentCallerCheck', () =>
{
    it('admits only the agent\'s service account for the console\'s audience', async () =>
    {
        const reviews = new FakeTokenReviews(new Map([
            ['agent-token-0123456789', { Username: EndpointWorld.Agent, Audiences: [ConsoleIntentLink.Audience] }],
            ['other-token-0123456789', { Username: 'system:serviceaccount:pragmatic-system:pragmatic-tenant-admin-acme', Audiences: [ConsoleIntentLink.Audience] }],
            ['wrong-audience-0123456', { Username: EndpointWorld.Agent, Audiences: ['https://kubernetes.default.svc'] }],
        ]))
        const check = new AgentCallerCheck(reviews, EndpointWorld.Agent)
        assert.equal(await check.IsAgent('Bearer agent-token-0123456789'), true)
        assert.equal(await check.IsAgent('Bearer other-token-0123456789'), false)
        assert.equal(await check.IsAgent('Bearer wrong-audience-0123456'), false)
        assert.equal(await check.IsAgent('Bearer unknown-token-01234567'), false)
        assert.equal(await check.IsAgent(undefined), false)
        assert.equal(await check.IsAgent('Basic abc'), false)
        assert.ok(reviews.Reviews.every(audience => audience === ConsoleIntentLink.Audience))
    })
})

describe('the intent endpoint is served only by a connected engine that names its agent', () =>
{
    it('a standalone engine, a pushed console, or one without the agent account serves no endpoint and no intent routes', async () =>
    {
        const { TenantAdminServer } = await import('../../tenant-admin-server.js')
        const { EngineComposition } = await import('../../engine-composition.js')
        const { EngineConsoleHost } = await import('../../enrolment/engine-console-host.js')
        const account = { TokenPath: '/t', CaPath: '/c' } as never
        const client = {} as never
        const none = undefined as never
        const connected = { PRAGMATIC_ENGINE_MODE: 'connected', PRAGMATIC_TENANT_ADMIN_AGENT_URL: 'http://agent:7210' }
        for (const env of [{}, { PRAGMATIC_ENGINE_MODE: 'standalone', PRAGMATIC_ENGINE_AGENT_SERVICE_ACCOUNT: EndpointWorld.Agent }, connected])
        {
            assert.equal(await TenantAdminServer.IntentEndpointOf(env, account, client, none, none, none, none, EngineComposition.From(env), none, () => undefined), undefined)
        }
        const named = { ...connected, PRAGMATIC_ENGINE_AGENT_SERVICE_ACCOUNT: EndpointWorld.Agent }
        assert.equal(await TenantAdminServer.IntentEndpointOf(named, undefined, client, none, none, none, none, EngineComposition.From(named), none, () => undefined), undefined)
        assert.equal(EngineConsoleHost.IntentRoutesOf({}), undefined)
        assert.equal(EngineConsoleHost.IntentRoutesOf({ PRAGMATIC_ENGINE_MODE: 'standalone' }), undefined)
        assert.ok(EngineConsoleHost.IntentRoutesOf(connected) !== undefined)
    })
})

describe('CallerReviewBudget', () =>
{
    it('a source past its budget is refused without a caller review until the minute is over', async () =>
    {
        let now = 1_000_000
        const budget = new CallerReviewBudget(2, () => now)
        assert.deepEqual([budget.Take('10.0.0.5'), budget.Take('10.0.0.5'), budget.Take('10.0.0.5'), budget.Take('10.0.0.6')], [true, true, false, true])
        now += 60_000
        assert.equal(budget.Take('10.0.0.5'), true)
        const world = new EndpointWorld()
        let reviews = 0
        const endpoint = new EnvironmentIntentEndpoint(world.Applier(), { List: async () => ConsoleEnvironmentListing.Of([]) }, { IsAgent: async () => { reviews += 1; return false } }, { Event: () => undefined }, new CallerReviewBudget(1))
        await endpoint.Listen(0, '127.0.0.1')
        try
        {
            const url = 'http://127.0.0.1:' + endpoint.Address().port + ConsoleIntentLink.Path
            assert.equal((await EndpointWorld.Post(url, {})).status, 403)
            const over = await EndpointWorld.Post(url, {})
            assert.equal(over.status, 503)
            assert.equal(over.json.code, ConsoleIntentRefusal.Unavailable)
            assert.equal(reviews, 1, 'no review past the budget')
        }
        finally
        {
            await endpoint.Close()
        }
    })

    it('a connected engine without the agent account logs once that the endpoint is off', async () =>
    {
        const { TenantAdminServer } = await import('../../tenant-admin-server.js')
        const { EngineComposition } = await import('../../engine-composition.js')
        const lines: string[] = []
        const env = { PRAGMATIC_ENGINE_MODE: 'connected' }
        assert.equal(await TenantAdminServer.IntentEndpointOf(env, undefined, undefined, undefined as never, undefined as never, undefined as never, undefined as never, EngineComposition.From(env), undefined as never, line => lines.push(line)), undefined)
        assert.equal(lines.length, 1)
        assert.match(lines[0] ?? '', /PRAGMATIC_ENGINE_AGENT_SERVICE_ACCOUNT is not set/)
    })
})

describe('the console\'s environments for its agent', () =>
{
    it('only the agent\'s account reads them; each with its readiness and the engine\'s version', async () =>
    {
        const world = new EndpointWorld()
        world.Environments.Records.push(
            { name: 'prod', type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: 'prod', hiveId: 'acme-hive', createdAt: '', status: EnvStatus.Running },
            { name: 'stale', type: EnvType.Development, template: Template.DevBlank, environmentId: 'stale', hiveId: 'acme-hive', createdAt: '', status: EnvStatus.Stopped },
            { name: 'broken', type: EnvType.Development, template: Template.DevBlank, environmentId: 'broken', hiveId: 'acme-hive', createdAt: '', status: EnvStatus.Failed },
            { name: 'elsewhere', type: EnvType.Development, template: Template.DevBlank, environmentId: 'elsewhere', hiveId: 'other-hive', createdAt: '', status: EnvStatus.Running },
        )
        const { Endpoint, Url } = await world.Endpoint()
        try
        {
            const url = Url.replace(ConsoleIntentLink.Path, ConsoleIntentLink.EnvironmentsPath)
            const refused = await fetch(url, { headers: { authorization: 'Bearer another-token-0123456789' } })
            assert.equal(refused.status, 403)
            assert.deepEqual(await refused.json(), ConsoleIntentLink.RefusalBody(ConsoleIntentRefusal.NotAgent))
            const reply = await fetch(url, { headers: { authorization: 'Bearer agent-token-0123456789' } })
            assert.equal(reply.status, 200)
            const listing = ConsoleEnvironmentListing.Parse(await reply.json())
            assert.deepEqual(listing.Environments.map(environment => [environment.Name, environment.Readiness, environment.Version]), [
                ['prod', EnvironmentReadiness.Ready, EndpointWorld.Version],
                ['stale', EnvironmentReadiness.NotReady, EndpointWorld.Version],
                ['broken', EnvironmentReadiness.NotReady, EndpointWorld.Version],
            ], 'another hive\'s environment is not listed')
            assert.equal((await fetch(url, { method: 'POST', headers: { authorization: 'Bearer agent-token-0123456789' } })).status, 405)
        }
        finally
        {
            await Endpoint.Close()
        }
    })

    it('an environment an intent is creating is progressing, one it is deleting is deleting; a version that is not semantic is none', async () =>
    {
        const record = { name: 'prod', type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: 'prod', createdAt: '', status: EnvStatus.Running }
        const applier = { IsCreating: (name: string) => name === 'prod', IsDeleting: () => false }
        assert.equal(new ConsoleEnvironments({ ListReconciled: async () => [record] }, applier, () => 'h', undefined).ReadinessOf(record), EnvironmentReadiness.Progressing)
        assert.equal(new ConsoleEnvironments({ ListReconciled: async () => [record] }, { IsCreating: () => false, IsDeleting: () => true }, () => 'h', undefined).ReadinessOf(record), EnvironmentReadiness.Deleting)
        const listing = await new ConsoleEnvironments({ ListReconciled: async () => [record] }, applier, () => 'h', 'latest').List()
        assert.equal(listing.Environments[0]?.Version, null)
        const world = new EndpointWorld()
        let open = (): void => undefined
        world.Environments.Gate = new Promise<void>(resolve => { open = resolve })
        const real = world.Applier()
        const running = real.Apply(ConsoleIntentCall.Create('inabcdefghijkl', new CreateEnvironment('prod', EnvironmentPurpose.Runtime, null)))
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(real.IsCreating('prod'), true)
        open()
        await running
        assert.equal(real.IsCreating('prod'), false)
    })
})
