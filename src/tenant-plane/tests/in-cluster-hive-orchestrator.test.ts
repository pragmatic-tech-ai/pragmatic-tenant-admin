import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InClusterHiveOrchestrator, InvalidTlsSourceSecretError, type InClusterOrchestration } from '../in-cluster-hive-orchestrator.js'
import { EnvNamespaceRefusal, EnvNamespaceRefusedError } from '../env-namespace-guard.js'
import { PinnedImageVerifier, ImageVerificationError } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import { EffectiveRegistry } from '../effective-registry.js'
import { KubeApiClient, KubeApiError, KubeContentType, KubeMethod, type IKubeTransport, type KubeResponse, type IInstallClock } from '@pragmatic-tech-ai/pragmatic-kube'
import { K8sManifestBuilder } from '../k8s-manifest-builder.js'
import { IngressTlsSource, type IngressTls } from '../ingress-tls.js'
import { HiveBackend, InfraMode } from '../platform-records.js'
import type { EnvironmentWorkload } from '../environment-workload.js'

type SentCall = { method: KubeMethod; path: string; type: KubeContentType; body: string | undefined }

/** Answers by a scripted responder (first match wins; one-shot entries are consumed), default 200 '{}'. */
class FakeKubeTransport implements IKubeTransport
{
    public readonly Calls: SentCall[] = []
    private readonly script: Array<{ method: KubeMethod; prefix: string; response: KubeResponse; times: number }> = []

    public On(method: KubeMethod, prefix: string, response: KubeResponse, times: number = Number.POSITIVE_INFINITY): this
    {
        this.script.push({ method, prefix, response, times })
        return this
    }

    public Send(method: KubeMethod, path: string, body: string | undefined, type: KubeContentType): Promise<KubeResponse>
    {
        this.Calls.push({ method, path, type, body })
        const entry = this.script.find(e => e.method === method && path.startsWith(e.prefix) && e.times > 0)
        if (entry === undefined)
        {
            return Promise.resolve({ status: 200, body: '{}' })
        }
        entry.times--
        return Promise.resolve(entry.response)
    }

    public Paths(method: KubeMethod): string[]
    {
        return this.Calls.filter(c => c.method === method).map(c => c.path.split('?')[0])
    }
}

class ImmediateClock implements IInstallClock
{
    public Delays = 0

    public Now(): number
    {
        return 1700000000000
    }

    public Delay(): Promise<void>
    {
        this.Delays++
        return Promise.resolve()
    }
}

class OrchestratorFixture
{
    public static readonly Tenant = 'acme'
    public static readonly Hive = 'h1'
    public static readonly Ns = 'pragmatic-env-a'
    public static readonly NamespacesPath = '/api/v1/namespaces'
    public static readonly NsPath = '/api/v1/namespaces/pragmatic-env-a'
    public static readonly BindingsPath = '/apis/rbac.authorization.k8s.io/v1/namespaces/pragmatic-env-a/rolebindings'
    public static readonly Ref = 'reg:5000/srv:1'
    public static readonly DatabaseRef = 'reg:5000/pragmatic-postgres:local'

    public static Workload(ingressTls?: IngressTls): EnvironmentWorkload
    {
        const w: EnvironmentWorkload = { environmentName: 'a', environmentId: 'a-id', hiveId: OrchestratorFixture.Hive, image: 'srv:1', serverPort: 8080, env: {}, secretRefs: [], serverDatabase: { image: 'pragmatic-postgres:local', secretName: 'a-postgres' } }
        if (ingressTls !== undefined)
        {
            w.federation = { baseDomain: 'example.test', caSecretName: 'pragmatic-env-a-idp-ca', ingressTls }
        }
        return w
    }

    public static Make(verified: string[] = [OrchestratorFixture.Ref, OrchestratorFixture.DatabaseRef]): { t: FakeKubeTransport; clock: ImmediateClock; o: InClusterHiveOrchestrator }
    {
        const t = new FakeKubeTransport()
        const clock = new ImmediateClock()
        const setup: InClusterOrchestration = {
            client: new KubeApiClient(t),
            identity: { tenantId: OrchestratorFixture.Tenant, hiveId: OrchestratorFixture.Hive },
            verifier: new PinnedImageVerifier(verified.map(imageRef => ({ imageRef }))),
        }
        const registry = EffectiveRegistry.For({
            id: OrchestratorFixture.Hive, tenantId: OrchestratorFixture.Tenant, displayName: 'H',
            cluster: { backend: HiveBackend.Local, mode: InfraMode.Attach },
            registry: { mode: InfraMode.Attach, endpoint: 'reg:5000' },
            createdAt: '2026-11-04T00:00:00.000Z',
        })
        return { t, clock, o: new InClusterHiveOrchestrator(setup, registry, 'root-1', clock, { attempts: 3, intervalMs: 0 }) }
    }

    public static Json(status: number, body: object): KubeResponse
    {
        return { status, body: JSON.stringify(body) }
    }

    public static Namespace(labels: Record<string, string> | undefined): KubeResponse
    {
        return OrchestratorFixture.Json(200, { metadata: { name: OrchestratorFixture.Ns, labels } })
    }

    public static readonly OwnLabels: Record<string, string> = { 'pragmatic/hive': 'h1', 'pod-security.kubernetes.io/enforce': 'baseline' }

    public static Body(call: SentCall | undefined): any
    {
        return JSON.parse(call?.body ?? 'null')
    }
}

test('Apply creates the namespace, then the console RoleBinding, then the rest', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    await o.Apply(OrchestratorFixture.Workload())
    assert.equal(t.Calls[0].method, KubeMethod.Post)
    assert.equal(t.Calls[0].path, OrchestratorFixture.NamespacesPath)
    assert.equal(t.Calls[1].method, KubeMethod.Post)
    assert.equal(t.Calls[1].path, OrchestratorFixture.BindingsPath)
    const patches = t.Paths(KubeMethod.Patch)
    assert.ok(patches.length > 0)
    assert.ok(!patches.includes(OrchestratorFixture.NsPath))
    assert.ok(patches.every(p => p.includes('/namespaces/pragmatic-env-a/')))
    assert.ok(patches.some(p => p.endsWith('/deployments/pragmatic-env-a-server')))
})

test('a verifier pinned to the ghcr ref admits a proxied workload and the manifest runs the proxy ref', async () =>
{
    const Ghcr = 'ghcr.io/pragmatic-tech-ai/pragmatic-env-server@sha256:' + 'a'.repeat(64)
    const Proxy = 'registry.pragmatic-tech.ai/pragmatic-tech-ai/pragmatic-env-server@sha256:' + 'a'.repeat(64)
    const { t, o } = OrchestratorFixture.Make([Ghcr, OrchestratorFixture.DatabaseRef])
    await o.Apply({ ...OrchestratorFixture.Workload(), image: Ghcr, imageRegistry: 'registry.pragmatic-tech.ai' })
    const bodies = t.Calls.map(c => c.body ?? '')
    assert.ok(bodies.some(b => b.includes(Proxy)), 'the rendered manifest pulls through the proxy')
    assert.ok(!bodies.some(b => b.includes(Ghcr)), 'no ghcr ref is rendered')
})

test('a proxy host does not widen the allow-list: an unpinned ref is still refused', async () =>
{
    const { o } = OrchestratorFixture.Make([OrchestratorFixture.DatabaseRef])
    await assert.rejects(o.Apply({ ...OrchestratorFixture.Workload(), image: 'ghcr.io/x/y@sha256:' + 'c'.repeat(64), imageRegistry: 'registry.pragmatic-tech.ai' }), ImageVerificationError)
})

test('the created namespace satisfies the console admission fence', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    await o.Apply(OrchestratorFixture.Workload())
    const ns = OrchestratorFixture.Body(t.Calls[0])
    assert.equal(ns.apiVersion, 'v1')
    assert.equal(ns.kind, 'Namespace')
    assert.equal(ns.metadata.name, OrchestratorFixture.Ns)
    assert.ok(ns.metadata.name.startsWith(K8sManifestBuilder.EnvNamespacePrefix))
    assert.equal(ns.metadata.labels['pragmatic/hive'], OrchestratorFixture.Hive)
    assert.ok(['baseline', 'restricted'].includes(ns.metadata.labels['pod-security.kubernetes.io/enforce']))
})

test('RoleBinding binds the console ServiceAccount to the env ClusterRole', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    await o.Apply(OrchestratorFixture.Workload())
    const rb = OrchestratorFixture.Body(t.Calls[1])
    assert.equal(rb.metadata.name, 'pragmatic-tenant-console')
    assert.equal(rb.metadata.namespace, OrchestratorFixture.Ns)
    assert.deepEqual(rb.metadata.labels, { 'pragmatic/hive': OrchestratorFixture.Hive })
    assert.deepEqual(rb.roleRef, { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'pragmatic-tenant-admin-acme-env' })
    assert.deepEqual(rb.subjects, [{ kind: 'ServiceAccount', name: 'pragmatic-tenant-admin-acme', namespace: 'pragmatic-system' }])
})

test('Apply over an existing own namespace and binding (409) carries on without patching the namespace', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    t.On(KubeMethod.Post, OrchestratorFixture.NamespacesPath, OrchestratorFixture.Json(409, {}), 1)
    t.On(KubeMethod.Get, OrchestratorFixture.NsPath, OrchestratorFixture.Namespace(OrchestratorFixture.OwnLabels))
    t.On(KubeMethod.Post, OrchestratorFixture.BindingsPath, OrchestratorFixture.Json(409, {}))
    await o.Apply(OrchestratorFixture.Workload())
    assert.ok(t.Paths(KubeMethod.Patch).length > 0)
    assert.ok(!t.Paths(KubeMethod.Patch).includes(OrchestratorFixture.NsPath))
})

test('Apply retries a 403 right after binding', async () =>
{
    const once = OrchestratorFixture.Make()
    once.t.On(KubeMethod.Patch, '/', OrchestratorFixture.Json(403, { message: 'forbidden' }), 1)
    await once.o.Apply(OrchestratorFixture.Workload())
    assert.equal(once.clock.Delays, 1)

    const always = OrchestratorFixture.Make()
    always.t.On(KubeMethod.Patch, '/', OrchestratorFixture.Json(403, { message: 'forbidden' }))
    await assert.rejects(always.o.Apply(OrchestratorFixture.Workload()), (e: unknown) => e instanceof KubeApiError && e.Status === 403)
    assert.equal(always.t.Paths(KubeMethod.Patch).length, InClusterHiveOrchestrator.BindingRetry.attempts)
    assert.equal(always.clock.Delays, InClusterHiveOrchestrator.BindingRetry.attempts - 1)
})

test('Apply does not retry a failure other than 403', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    t.On(KubeMethod.Patch, '/', OrchestratorFixture.Json(422, { message: 'invalid' }))
    await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) => e instanceof KubeApiError && e.Status === 422)
    assert.equal(t.Paths(KubeMethod.Patch).length, 1)
})

test('Apply refuses an existing namespace not labelled for this hive', async () =>
{
    for (const labels of [{ 'pragmatic/hive': 'other' }, undefined])
    {
        const { t, o } = OrchestratorFixture.Make()
        t.On(KubeMethod.Post, OrchestratorFixture.NamespacesPath, OrchestratorFixture.Json(409, {}))
        t.On(KubeMethod.Get, OrchestratorFixture.NsPath, OrchestratorFixture.Namespace(labels))
        await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
            e instanceof EnvNamespaceRefusedError && e.Refusal === EnvNamespaceRefusal.OtherHive && e.message.includes(OrchestratorFixture.Ns))
        assert.deepEqual(t.Paths(KubeMethod.Patch), [])
        assert.deepEqual(t.Paths(KubeMethod.Post), [OrchestratorFixture.NamespacesPath])
    }
})

test('Apply refuses a workload of another hive before any API call', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    await assert.rejects(o.Apply({ ...OrchestratorFixture.Workload(), hiveId: 'other' }), (e: unknown) =>
        e instanceof EnvNamespaceRefusedError
        && e.Refusal === EnvNamespaceRefusal.WorkloadOfOtherHive
        && e.Target === 'other'
        && e.message === 'The tenant console manages only its own hive; this environment belongs to hive: other')
    assert.deepEqual(t.Calls, [])
})

test('Apply refuses to adopt an own namespace that does not enforce an admitted Pod Security level', async () =>
{
    const unadmitted: Array<Record<string, string>> = [{ 'pragmatic/hive': 'h1' }, { 'pragmatic/hive': 'h1', 'pod-security.kubernetes.io/enforce': 'privileged' }]
    for (const labels of unadmitted)
    {
        const { t, o } = OrchestratorFixture.Make()
        t.On(KubeMethod.Post, OrchestratorFixture.NamespacesPath, OrchestratorFixture.Json(409, {}))
        t.On(KubeMethod.Get, OrchestratorFixture.NsPath, OrchestratorFixture.Namespace(labels))
        await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
            e instanceof EnvNamespaceRefusedError
            && e.Refusal === EnvNamespaceRefusal.NoPodSecurity
            && e.Target === OrchestratorFixture.Ns
            && e.message.includes('Pod Security'))
        assert.deepEqual(t.Paths(KubeMethod.Post), [OrchestratorFixture.NamespacesPath])
        assert.deepEqual(t.Paths(KubeMethod.Patch), [])
    }
})

test('Apply refuses a namespace that vanished between the 409 and the read', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    t.On(KubeMethod.Post, OrchestratorFixture.NamespacesPath, OrchestratorFixture.Json(409, {}))
    t.On(KubeMethod.Get, OrchestratorFixture.NsPath, { status: 404, body: '{}' })
    await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
        e instanceof EnvNamespaceRefusedError && e.Target === OrchestratorFixture.Ns)
    assert.deepEqual(t.Paths(KubeMethod.Post), [OrchestratorFixture.NamespacesPath])
    assert.deepEqual(t.Paths(KubeMethod.Patch), [])
})

test('Apply verifies the UI unpack image too and renders it from the hive registry', async () =>
{
    const unpack = 'reg:5000/pragmatic-ui-unpack:dev'
    const w: EnvironmentWorkload = {
        ...OrchestratorFixture.Workload(),
        appDeployment: {
            appName: 'crm', appVersion: '1.0.0', registryPullBase: 'http://reg:5000', repo: 'apps/crm', artifactTag: 'v1',
            manifestDigest: 'sha256:' + 'a'.repeat(64), trustSecretName: 'a-ui-trust', trustKeyRef: 'root-1', unpackImage: 'pragmatic-ui-unpack:dev',
        },
    }
    const refused = OrchestratorFixture.Make([OrchestratorFixture.Ref, OrchestratorFixture.DatabaseRef])
    await assert.rejects(refused.o.Apply(w), (e: unknown) => e instanceof ImageVerificationError && e.ImageRef === unpack)
    assert.deepEqual(refused.t.Calls, [])
    const { t, o } = OrchestratorFixture.Make([OrchestratorFixture.Ref, OrchestratorFixture.DatabaseRef, unpack])
    await o.Apply(w)
    const deployment = t.Calls.find(c => c.method === KubeMethod.Patch && c.path.split('?')[0].endsWith('/deployments/pragmatic-env-a-server'))
    const init = OrchestratorFixture.Body(deployment).spec.template.spec.initContainers.find((c: { name: string }) => c.name === 'ui-unpack')
    assert.equal(init.image, unpack)
})

test('Apply verifies the server database sidecar image and renders it from the hive registry', async () =>
{
    const refused = OrchestratorFixture.Make([OrchestratorFixture.Ref])
    await assert.rejects(refused.o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
        e instanceof ImageVerificationError && e.ImageRef === OrchestratorFixture.DatabaseRef)
    assert.deepEqual(refused.t.Calls, [])
    const { t, o } = OrchestratorFixture.Make()
    await o.Apply(OrchestratorFixture.Workload())
    const deployment = t.Calls.find(c => c.method === KubeMethod.Patch && c.path.split('?')[0].endsWith('/deployments/pragmatic-env-a-server'))
    const containers = OrchestratorFixture.Body(deployment).spec.template.spec.containers as { name: string; image: string }[]
    assert.deepEqual(containers.map(c => c.image), [OrchestratorFixture.Ref, OrchestratorFixture.DatabaseRef])
})

test('Apply refuses an image the platform did not verify', async () =>
{
    const { t, o } = OrchestratorFixture.Make([])
    await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
        e instanceof ImageVerificationError && e.ImageRef === OrchestratorFixture.Ref)
    assert.deepEqual(t.Calls, [])
})

test('copies the TLS Secret into a federated namespace for development and existing-secret only', async () =>
{
    const source = OrchestratorFixture.Json(200, {
        metadata: { name: 'ignored', namespace: 'pragmatic-system', resourceVersion: '7' },
        type: 'kubernetes.io/tls',
        data: { 'tls.crt': 'Y2VydA==', 'tls.key': 'a2V5', 'ca.crt': 'Y2E=' },
    })
    const cases: Array<{ tls: IngressTls; from: string; to: string }> = [
        { tls: { source: IngressTlsSource.Development }, from: 'pragmatic-tenant-admin-acme-dev-tls', to: 'pragmatic-dev-tls' },
        { tls: { source: IngressTlsSource.ExistingSecret, secretName: 'acme-wildcard' }, from: 'acme-wildcard', to: 'acme-wildcard' },
    ]
    for (const c of cases)
    {
        const { t, o } = OrchestratorFixture.Make()
        const fromPath = '/api/v1/namespaces/pragmatic-system/secrets/' + c.from
        const toPath = '/api/v1/namespaces/pragmatic-env-a/secrets/' + c.to
        t.On(KubeMethod.Get, fromPath, source)
        await o.Apply(OrchestratorFixture.Workload(c.tls))
        assert.deepEqual(t.Paths(KubeMethod.Get).filter(p => p.includes('/secrets/')), [fromPath])
        const write = t.Calls.find(c2 => c2.method === KubeMethod.Patch && c2.path.split('?')[0] === toPath)
        assert.ok(write !== undefined)
        assert.equal(write.type, KubeContentType.ApplyPatch)
        const body = OrchestratorFixture.Body(write)
        assert.deepEqual(body, {
            apiVersion: 'v1',
            kind: 'Secret',
            metadata: { name: c.to, namespace: OrchestratorFixture.Ns },
            type: 'kubernetes.io/tls',
            data: { 'tls.crt': 'Y2VydA==', 'tls.key': 'a2V5' },
        })
        const getIndex = t.Calls.findIndex(c2 => c2.method === KubeMethod.Get && c2.path === fromPath)
        assert.ok(getIndex > 1)
    }

    const managed = OrchestratorFixture.Make()
    await managed.o.Apply(OrchestratorFixture.Workload({ source: IngressTlsSource.CertManager, clusterIssuer: 'letsencrypt' }))
    assert.deepEqual(managed.t.Paths(KubeMethod.Get).filter(p => p.includes('/secrets/')), [])
    assert.ok(!managed.t.Paths(KubeMethod.Patch).some(p => p.includes('/secrets/')))
})

test('refuses a TLS source Secret that is not kubernetes.io/tls', async () =>
{
    const bad: KubeResponse[] = [
        OrchestratorFixture.Json(200, { type: 'Opaque', data: { 'tls.crt': 'U0VDUkVUQ0VSVA==', 'tls.key': 'U0VDUkVUS0VZ' } }),
        OrchestratorFixture.Json(200, { type: 'kubernetes.io/tls', data: { 'tls.crt': 'U0VDUkVUQ0VSVA==' } }),
        { status: 404, body: '{}' },
    ]
    for (const response of bad)
    {
        const { t, o } = OrchestratorFixture.Make()
        t.On(KubeMethod.Get, '/api/v1/namespaces/pragmatic-system/secrets/', response)
        await assert.rejects(o.Apply(OrchestratorFixture.Workload({ source: IngressTlsSource.ExistingSecret, secretName: 'acme-wildcard' })), (e: unknown) =>
            e instanceof InvalidTlsSourceSecretError
            && e.message.includes('acme-wildcard')
            && !e.message.includes('U0VDUkVU'))
        assert.ok(!t.Paths(KubeMethod.Patch).some(p => p.includes('/secrets/')))
    }
})

test('Teardown refuses a namespace labelled for another hive', async () =>
{
    for (const labels of [{ 'pragmatic/hive': 'other' }, undefined])
    {
        const { t, o } = OrchestratorFixture.Make()
        t.On(KubeMethod.Get, OrchestratorFixture.NsPath, OrchestratorFixture.Namespace(labels))
        await assert.rejects(o.Teardown(OrchestratorFixture.Workload()), EnvNamespaceRefusedError)
        assert.deepEqual(t.Paths(KubeMethod.Delete), [])
    }
})

test('Teardown deletes its own namespace', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    t.On(KubeMethod.Get, OrchestratorFixture.NsPath, OrchestratorFixture.Namespace({ 'pragmatic/hive': OrchestratorFixture.Hive }), 1)
    t.On(KubeMethod.Get, OrchestratorFixture.NsPath, { status: 404, body: '{}' })
    await o.Teardown(OrchestratorFixture.Workload())
    assert.deepEqual(t.Paths(KubeMethod.Delete), [OrchestratorFixture.NsPath])
})

test('Teardown of an absent namespace is a no-op', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    t.On(KubeMethod.Get, OrchestratorFixture.NsPath, { status: 404, body: '{}' })
    await o.Teardown(OrchestratorFixture.Workload())
    assert.deepEqual(t.Paths(KubeMethod.Delete), [])
    assert.deepEqual(t.Calls.map(c => c.method), [KubeMethod.Get])
})

test('Kubectl is the guarded API kubectl and the other verbs go through it', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    await assert.rejects(o.Kubectl.Get('pragmatic-system', 'secret/x'), EnvNamespaceRefusedError)
    await o.Scale(OrchestratorFixture.Workload(), 0)
    assert.deepEqual(t.Paths(KubeMethod.Patch), ['/apis/apps/v1/namespaces/pragmatic-env-a/deployments/pragmatic-env-a-server/scale'])
    await o.PrepareAgent('pragmatic-server:dev')
    assert.equal(t.Calls.length, 1)
})

test('Apply fails plainly when the rendered manifest has no Namespace object', async () =>
{
    const { t, o } = OrchestratorFixture.Make()
    const stub = { Render: () => JSON.stringify({ apiVersion: 'v1', kind: 'List', items: [{ apiVersion: 'v1', kind: 'Service', metadata: { name: 's', namespace: OrchestratorFixture.Ns } }] }) }
    ;(o as unknown as { manifests: unknown }).manifests = stub
    await assert.rejects(o.Apply(OrchestratorFixture.Workload()), (e: unknown) =>
        e instanceof Error && e.message === 'The rendered environment manifest has no Namespace object for pragmatic-env-a')
    assert.deepEqual(t.Calls, [])
})

class PullSecretFixture
{
    public static readonly FromPath = '/api/v1/namespaces/pragmatic-system/secrets/pragmatic-registry'
    public static readonly ToPath = '/api/v1/namespaces/pragmatic-env-a/secrets/pragmatic-registry'
    public static readonly DockerType = 'kubernetes.io/dockerconfigjson'
    public static readonly Data = { '.dockerconfigjson': 'eyJhdXRocyI6e319' }

    public static Source(): KubeResponse
    {
        return OrchestratorFixture.Json(200, {
            metadata: { name: 'pragmatic-registry', namespace: 'pragmatic-system', resourceVersion: '9' },
            type: PullSecretFixture.DockerType,
            data: PullSecretFixture.Data,
        })
    }

    public static ProxiedWorkload(): EnvironmentWorkload
    {
        return { ...OrchestratorFixture.Workload(), imageRegistry: 'registry.pragmatic-tech.ai', imagePullSecretName: 'pragmatic-registry' }
    }

    public static Pinned(): string[]
    {
        return [OrchestratorFixture.Ref, OrchestratorFixture.DatabaseRef]
    }
}

test('Apply copies the pragmatic-registry secret from pragmatic-system into the env namespace before the workload, when the env uses the proxy', async () =>
{
    const { t, o } = OrchestratorFixture.Make(PullSecretFixture.Pinned())
    t.On(KubeMethod.Get, PullSecretFixture.FromPath, PullSecretFixture.Source())
    await o.Apply(PullSecretFixture.ProxiedWorkload())
    const copyIndex = t.Calls.findIndex(c => c.method === KubeMethod.Patch && c.path.split('?')[0] === PullSecretFixture.ToPath)
    assert.ok(copyIndex > 1, 'copied after the namespace and console binding')
    assert.deepEqual(OrchestratorFixture.Body(t.Calls[copyIndex]), {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: { name: 'pragmatic-registry', namespace: OrchestratorFixture.Ns },
        type: PullSecretFixture.DockerType,
        data: PullSecretFixture.Data,
    })
    const workloadIndex = t.Calls.findIndex(c => c.method === KubeMethod.Patch && c.path.split('?')[0].endsWith('/deployments/pragmatic-env-a-server'))
    assert.ok(workloadIndex > copyIndex, 'the secret lands before the workload is applied')
})

test('Apply tolerates an absent pragmatic-registry source (no throw) and still applies the workload', async () =>
{
    const { t, o } = OrchestratorFixture.Make(PullSecretFixture.Pinned())
    t.On(KubeMethod.Get, PullSecretFixture.FromPath, { status: 404, body: '{}' })
    await o.Apply(PullSecretFixture.ProxiedWorkload())
    assert.ok(!t.Paths(KubeMethod.Patch).includes(PullSecretFixture.ToPath))
    assert.ok(t.Paths(KubeMethod.Patch).some(p => p.endsWith('/deployments/pragmatic-env-a-server')))
})

test('Apply does not copy the pull secret when the env does not use the proxy (imageRegistry undefined)', async () =>
{
    const { t, o } = OrchestratorFixture.Make(PullSecretFixture.Pinned())
    t.On(KubeMethod.Get, PullSecretFixture.FromPath, PullSecretFixture.Source())
    await o.Apply(OrchestratorFixture.Workload())
    assert.ok(!t.Paths(KubeMethod.Get).includes(PullSecretFixture.FromPath))
    assert.ok(!t.Paths(KubeMethod.Patch).includes(PullSecretFixture.ToPath))
})
