import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { KubectlHiveOrchestrator } from '../kubectl-hive-orchestrator.js'
import { UnsupportedBackendError } from '../hive-orchestrator.js'
import { EnvNamespaceRefusedError } from '../env-namespace-guard.js'
import { K8sManifestBuilder } from '../k8s-manifest-builder.js'
import { HiveBackend, InfraMode } from '../platform-records.js'
import type { IKubectl } from '@pragmatic-tech-ai/pragmatic-kube'
import type { EffectiveRegistry } from '../effective-registry.js'
import type { IImageVerifier } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import type { EnvironmentWorkload } from '../environment-workload.js'

class FakeKubectl implements IKubectl
{
    public calls: string[][] = []
    public rejectOn = new Set<string>()
    public getResponses: string[] = []
    public found: string | undefined = undefined

    private Record(method: string, args: string[]): Promise<void>
    {
        this.calls.push([method, ...args])
        return this.rejectOn.has(method) ? Promise.reject(new Error('boom ' + method)) : Promise.resolve()
    }

    public Apply(m: string) { return this.Record('Apply', [m]) }
    public RolloutStatus(n: string, d: string) { return this.Record('RolloutStatus', [n, d]) }
    public SetImage(n: string, d: string, c: string, i: string) { return this.Record('SetImage', [n, d, c, i]) }
    public Scale(n: string, d: string, r: number) { return this.Record('Scale', [n, d, String(r)]) }
    public ScaleStatefulSet(n: string, d: string, r: number) { return this.Record('ScaleStatefulSet', [n, d, String(r)]) }
    public RolloutRestart(n: string, d: string) { return this.Record('RolloutRestart', [n, d]) }
    public RolloutRestartSelector(n: string, s: string) { return this.Record('RolloutRestartSelector', [n, s]) }
    public ApplyServerSide(m: string) { return this.Record('ApplyServerSide', [m]) }
    public async Create(m: string): Promise<boolean> { await this.Record('Create', [m]); return true }
    public DeleteManifest(m: string) { return this.Record('DeleteManifest', [m]) }
    public async Find(n: string, r: string): Promise<string | undefined> { await this.Record('Find', [n, r]); return this.found }
    public DeleteBySelector(n: string, r: string, s: string) { return this.Record('DeleteBySelector', [n, r, s]) }
    public async DeleteNamespacesBySelector(s: string, p: string): Promise<string[]> { await this.Record('DeleteNamespacesBySelector', [s, p]); return [] }
    public async ListNamespacesBySelector(s: string, p: string): Promise<string[]> { await this.Record('ListNamespacesBySelector', [s, p]); return [] }
    public async ServesResource(_g: string, _r: string): Promise<boolean> { return true }
    public async Get(n: string, r: string)
    {
        await this.Record('Get', [n, r])
        return this.getResponses.length > 1 ? this.getResponses.shift()! : this.getResponses[0]
    }
    public DeleteNamespace(n: string) { return this.Record('DeleteNamespace', [n]) }
}

class FakeRegistry
{
    public constructor(private readonly prefix: string = '')
    {
    }

    public ImageRef(baseImage: string): string
    {
        return this.prefix + baseImage
    }
}

class FakeVerifier implements IImageVerifier
{
    public verified: Array<[string, string | undefined]> = []
    public reject = false
    public rejectRef: string | undefined = undefined

    public Verify(imageRef: string, trustRootRef?: string): Promise<void>
    {
        this.verified.push([imageRef, trustRootRef])
        return this.reject || imageRef === this.rejectRef ? Promise.reject(new Error('unverified ' + imageRef)) : Promise.resolve()
    }
}

class Fixture
{
    public static readonly Trust = 'root-1'

    public static readonly Ns = 'pragmatic-env-dev1'
    public static readonly Dep = 'pragmatic-env-dev1-server'
    public static readonly FindNamespace = ['Find', 'pragmatic-env-dev1', 'namespace/pragmatic-env-dev1']

    public static Workload(withDb: boolean): EnvironmentWorkload
    {
        const w: EnvironmentWorkload = { environmentName: 'dev1', environmentId: 'dev1-id', hiveId: 'h', image: 'srv:1', serverPort: 8080, env: {}, secretRefs: ['s'], serverDatabase: { image: 'pragmatic-postgres:local', secretName: 'dev1-postgres' } }
        if (withDb)
        {
            w.database = { image: 'postgres:16', user: 'u', database: 'd', passwordRef: 'p' }
        }
        return w
    }

    /** The workload with a UI app deployment whose init container runs `unpack:1`. */
    public static WithApp(w: EnvironmentWorkload): EnvironmentWorkload
    {
        return {
            ...w,
            appDeployment: {
                appName: 'crm', appVersion: '1.0.0', registryPullBase: 'http://reg:5000', repo: 'apps/crm', artifactTag: 'v1',
                manifestDigest: 'sha256:' + 'a'.repeat(64), trustSecretName: 'dev1-ui-trust', trustKeyRef: 'root-1', unpackImage: 'unpack:1',
            },
        }
    }

    public static Deployment(ready: number, image: string): string
    {
        return JSON.stringify({
            spec: { template: { spec: { containers: [{ name: 'sidecar', image: 'x:1' }, { name: 'server', image }] } } },
            status: { readyReplicas: ready },
        })
    }

    public static Make(prefix: string = '')
    {
        const k = new FakeKubectl()
        const v = new FakeVerifier()
        const registry = new FakeRegistry(prefix) as unknown as EffectiveRegistry
        return { k, v, o: new KubectlHiveOrchestrator(k, new K8sManifestBuilder(), registry, v, Fixture.Trust, { attempts: 3, intervalMs: 1 }) }
    }
}

describe('KubectlHiveOrchestrator', () =>
{
    it('Apply verifies the pinned ref and renders the proxy ref', async () =>
    {
        const Ghcr = 'ghcr.io/pragmatic-tech-ai/pragmatic-env-server@sha256:' + 'a'.repeat(64)
        const { k, v, o } = Fixture.Make()
        await o.Apply({ ...Fixture.Workload(false), image: Ghcr, imageRegistry: 'registry.pragmatic-tech.ai' })
        assert.ok(v.verified.some(([ref]) => ref === Ghcr), 'the pinned ghcr ref is what is verified')
        assert.ok(!v.verified.some(([ref]) => ref.startsWith('registry.pragmatic-tech.ai')))
        assert.ok(String(k.calls[1]?.[1]).includes('registry.pragmatic-tech.ai/pragmatic-tech-ai/pragmatic-env-server@sha256:'))
        assert.ok(!String(k.calls[1]?.[1]).includes(Ghcr))
    })

    it('Apply sends exactly the rendered manifest', async () =>
    {
        const { k, o } = Fixture.Make()
        await o.Apply(Fixture.Workload(true))
        assert.deepEqual(k.calls, [Fixture.FindNamespace, ['Apply', new K8sManifestBuilder().Render(Fixture.Workload(true))]])
    })

    it('Apply into an existing namespace of this hive applies the manifest', async () =>
    {
        const { k, o } = Fixture.Make()
        k.found = JSON.stringify({ metadata: { name: Fixture.Ns, labels: { 'pragmatic/hive': 'h' } } })
        await o.Apply(Fixture.Workload(false))
        assert.deepEqual(k.calls.map(c => c[0]), ['Find', 'Apply'])
    })

    it('Apply refuses an existing namespace labelled for another hive or unlabelled', async () =>
    {
        for (const labels of [{ 'pragmatic/hive': 'other' }, undefined])
        {
            const { k, o } = Fixture.Make()
            k.found = JSON.stringify({ metadata: { name: Fixture.Ns, labels } })
            await assert.rejects(o.Apply(Fixture.Workload(false)), (e: unknown) =>
                e instanceof EnvNamespaceRefusedError && e.message.includes(Fixture.Ns))
            assert.deepEqual(k.calls, [Fixture.FindNamespace])
        }
    })

    it('Apply verifies the effective server and server-database images and the manifest carries them', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        await o.Apply(Fixture.Workload(true))
        assert.deepEqual(v.verified, [['localhost:5000/srv:1', Fixture.Trust], ['localhost:5000/pragmatic-postgres:local', Fixture.Trust]])
        const w = Fixture.Workload(true)
        const expected = { ...w, image: 'localhost:5000/srv:1', serverDatabase: { ...w.serverDatabase, image: 'localhost:5000/pragmatic-postgres:local' } }
        assert.deepEqual(k.calls, [Fixture.FindNamespace, ['Apply', new K8sManifestBuilder().Render(expected)]])
    })

    it('Apply never reaches kubectl when the server-database image fails verification', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        v.rejectRef = 'localhost:5000/pragmatic-postgres:local'
        await assert.rejects(o.Apply(Fixture.Workload(false)), /unverified localhost:5000\/pragmatic-postgres:local/)
        assert.deepEqual(k.calls, [])
    })

    it('Apply verifies the UI unpack image too and the manifest carries every effective image', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        const w = Fixture.WithApp(Fixture.Workload(false))
        await o.Apply(w)
        assert.deepEqual(v.verified, [['localhost:5000/srv:1', Fixture.Trust], ['localhost:5000/pragmatic-postgres:local', Fixture.Trust], ['localhost:5000/unpack:1', Fixture.Trust]])
        const expected = { ...w, image: 'localhost:5000/srv:1', serverDatabase: { ...w.serverDatabase, image: 'localhost:5000/pragmatic-postgres:local' }, appDeployment: { ...w.appDeployment!, unpackImage: 'localhost:5000/unpack:1' } }
        assert.deepEqual(k.calls, [Fixture.FindNamespace, ['Apply', new K8sManifestBuilder().Render(expected)]])
    })

    it('Apply never reaches kubectl when the UI unpack image fails verification', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        v.rejectRef = 'localhost:5000/unpack:1'
        await assert.rejects(o.Apply(Fixture.WithApp(Fixture.Workload(false))), /unverified localhost:5000\/unpack:1/)
        assert.deepEqual(k.calls, [])
    })

    it('Apply never reaches kubectl when verification rejects', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        v.reject = true
        await assert.rejects(o.Apply(Fixture.Workload(true)), /unverified localhost:5000\/srv:1/)
        assert.deepEqual(k.calls, [])
    })

    it('PrepareAgent is a no-op on an attached cluster: kubectl and the verifier are never touched', async () =>
    {
        const { k, v, o } = Fixture.Make()
        await o.PrepareAgent('pragmatic-server:dev')
        assert.deepEqual(k.calls, [])
        assert.deepEqual(v.verified, [])
    })

    it('Scale calls kubectl.Scale with the derived namespace and deployment', async () =>
    {
        const { o, k } = Fixture.Make()
        await o.Scale(Fixture.Workload(false), 0)
        assert.deepEqual(k.calls, [['Scale', Fixture.Ns, Fixture.Dep, '0']])
    })

    it('ScaleDatabase to 0 scales the StatefulSet and does not wait', async () =>
    {
        const { o, k } = Fixture.Make()
        await o.ScaleDatabase(Fixture.Workload(true), 0)
        assert.deepEqual(k.calls, [['ScaleStatefulSet', Fixture.Ns, K8sManifestBuilder.DatabaseOf('dev1'), '0']])
    })

    it('ScaleDatabase to 1 scales the StatefulSet then waits until a replica is ready', async () =>
    {
        const { o, k } = Fixture.Make()
        k.getResponses = [JSON.stringify({ status: { readyReplicas: 0 } }), JSON.stringify({ status: { readyReplicas: 1 } })]
        await o.ScaleDatabase(Fixture.Workload(true), 1)
        assert.deepEqual(k.calls.map(c => c[0]), ['ScaleStatefulSet', 'Get', 'Get'])
    })

    it('Roll verifies the effective image before SetImage', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        await o.Roll(Fixture.Workload(false), 'srv:2')
        assert.deepEqual(v.verified, [['localhost:5000/srv:2', Fixture.Trust]])
        assert.deepEqual(k.calls[0], ['SetImage', Fixture.Ns, Fixture.Dep, 'server', 'localhost:5000/srv:2'])
    })

    it('Roll never reaches SetImage when verification rejects', async () =>
    {
        const { k, v, o } = Fixture.Make('localhost:5000/')
        v.reject = true
        await assert.rejects(o.Roll(Fixture.Workload(false), 'srv:2'), /unverified/)
        assert.deepEqual(k.calls, [])
    })

    it('WaitHealthy waits for the server rollout only when no database', async () =>
    {
        const { k, o } = Fixture.Make()
        await o.WaitHealthy(Fixture.Workload(false))
        assert.deepEqual(k.calls, [['RolloutStatus', Fixture.Ns, Fixture.Dep]])
    })

    it('WaitHealthy also waits for the postgres statefulset, polling until ready', async () =>
    {
        const { k, o } = Fixture.Make()
        k.getResponses = [JSON.stringify({ status: {} }), JSON.stringify({ status: { readyReplicas: 1 } })]
        await o.WaitHealthy(Fixture.Workload(true))
        const db = ['Get', Fixture.Ns, 'statefulset/pragmatic-env-dev1-postgres']
        assert.deepEqual(k.calls, [['RolloutStatus', Fixture.Ns, Fixture.Dep], db, db])
    })

    it('WaitHealthy rejects when the database never becomes ready', async () =>
    {
        const { k, o } = Fixture.Make()
        k.getResponses = [JSON.stringify({ status: {} })]
        await assert.rejects(o.WaitHealthy(Fixture.Workload(true)), /database not ready/)
    })

    it('WaitHealthy propagates RolloutStatus rejection', async () =>
    {
        const { k, o } = Fixture.Make()
        k.rejectOn.add('RolloutStatus')
        await assert.rejects(o.WaitHealthy(Fixture.Workload(true)), /boom RolloutStatus/)
        assert.equal(k.calls.length, 1)
    })

    it('Roll sets the image then waits for rollout, in order', async () =>
    {
        const { k, o } = Fixture.Make()
        await o.Roll(Fixture.Workload(false), 'srv:2')
        assert.deepEqual(k.calls, [['SetImage', Fixture.Ns, Fixture.Dep, 'server', 'srv:2'], ['RolloutStatus', Fixture.Ns, Fixture.Dep]])
    })

    it('Roll rejects if SetImage rejects, without waiting', async () =>
    {
        const { k, o } = Fixture.Make()
        k.rejectOn.add('SetImage')
        await assert.rejects(o.Roll(Fixture.Workload(false), 'srv:2'), /boom SetImage/)
        assert.deepEqual(k.calls.map(c => c[0]), ['SetImage'])
    })

    it('Roll rejects if RolloutStatus rejects', async () =>
    {
        const { k, o } = Fixture.Make()
        k.rejectOn.add('RolloutStatus')
        await assert.rejects(o.Roll(Fixture.Workload(false), 'srv:2'), /boom RolloutStatus/)
    })

    it('Health parses ready replicas and the server container image', async () =>
    {
        const { k, o } = Fixture.Make()
        k.getResponses = [Fixture.Deployment(1, 'srv:2')]
        const h = await o.Health(Fixture.Workload(false))
        assert.deepEqual(k.calls, [['Get', Fixture.Ns, 'deployment/' + Fixture.Dep]])
        assert.equal(h.ready, true)
        assert.equal(h.runningImage, 'srv:2')
        assert.match(h.detail, /1/)
        assert.match(h.detail, /srv:2/)
    })

    it('Health reports not ready with no readyReplicas and tolerates a missing image', async () =>
    {
        const { k, o } = Fixture.Make()
        k.getResponses = [JSON.stringify({ status: {} })]
        const h = await o.Health(Fixture.Workload(false))
        assert.equal(h.ready, false)
        assert.equal(h.runningImage, undefined)
    })

    it('Teardown deletes only the environment namespace', async () =>
    {
        const { k, o } = Fixture.Make()
        await o.Teardown(Fixture.Workload(true))
        assert.deepEqual(k.calls, [['DeleteNamespace', Fixture.Ns]])
    })

    it('UnsupportedBackendError names backend and mode', () =>
    {
        const e = new UnsupportedBackendError(HiveBackend.Aks, InfraMode.Provision)
        assert.match(e.message, /aks/)
        assert.match(e.message, /provision/)
    })
})
