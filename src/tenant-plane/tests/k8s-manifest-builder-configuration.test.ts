import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { K8sManifestBuilder } from '../k8s-manifest-builder.js'
import { ComponentConfigurationMounts, WorkloadRoll } from '../component-configuration-mounts.js'
import type { EnvironmentWorkload } from '../environment-workload.js'

type Obj = Record<string, any>

/** The env server workload the builder renders, with the component each container runs. */
class ConfigurationFixture
{
    public static readonly HiveId = 'hive-a'
    public static readonly TenantId = 'acme'

    public static Workload(): EnvironmentWorkload
    {
        return {
            environmentName: 'dev1',
            environmentId: 'env-dev1-id',
            hiveId: ConfigurationFixture.HiveId,
            image: 'pragmatic-server:dev',
            serverPort: 8080,
            env: { PRAGMATIC_PORT: '8080' },
            secretRefs: [],
            serverDatabase: { UrlSecretName: 'dev1-database' },
            appDeployment: {
                appName: 'crm',
                appVersion: '1.2.3',
                registryPullBase: 'localhost:30500',
                repo: 'apps/crm',
                artifactTag: 'v1.2.3',
                manifestDigest: 'sha256:abc',
                trustSecretName: 'dev1-ui-trust',
                trustKeyRef: 'hive-root',
                unpackImage: 'localhost:5000/pragmatic-ui-unpack:dev',
            },
        }
    }

    public static Items(text: string): Obj[]
    {
        return JSON.parse(text).items
    }

    /** Each rendered Deployment, with the components its containers run (container name -> component). */
    public static Deployments(): Array<{ Deployment: Obj; Components: Record<string, string> }>
    {
        const builder = new K8sManifestBuilder()
        const F = ConfigurationFixture
        return [
            { Deployment: F.Items(builder.Render(F.Workload())).find(item => item.kind === 'Deployment' && item.spec.template.spec.initContainers) as Obj, Components: { server: 'pragmatic-env-server', 'ui-unpack': 'pragmatic-ui-unpack' } },
        ]
    }

    public static Container(deployment: Obj, name: string): Obj
    {
        const pod = deployment.spec.template.spec
        return [...pod.containers, ...(pod.initContainers ?? [])].find((c: Obj) => c.name === name)
    }

    public static VolumeOf(deployment: Obj, mount: Obj): Obj
    {
        return deployment.spec.template.spec.volumes.find((v: Obj) => v.name === mount.name)
    }
}

describe('K8sManifestBuilder configuration mounts', () =>
{
    it('every workload the builder renders (the env server) mounts pragmatic-config-<its component> optionally', () =>
    {
        const F = ConfigurationFixture
        for (const { Deployment, Components } of F.Deployments())
        {
            for (const [container, component] of Object.entries(Components))
            {
                const mounts: Obj[] = F.Container(Deployment, container).volumeMounts
                const config = mounts.find(m => m.mountPath === '/etc/pragmatic/configuration')
                assert.ok(config, `${component} mounts its configuration`)
                assert.equal(config.readOnly, true)
                assert.deepEqual(F.VolumeOf(Deployment, config).configMap, { name: `pragmatic-config-${component}`, optional: true }, component)
                const store = mounts.find(m => m.mountPath === `/run/secrets/pragmatic/${component}`)
                assert.ok(store, `${component} mounts its secret store`)
                assert.equal(store.readOnly, true)
                const secret = F.VolumeOf(Deployment, store).secret
                assert.equal(secret.secretName, `pragmatic-secrets-${component}`)
                assert.equal(secret.optional, true)
                assert.equal(mounts.filter(m => m.mountPath === '/etc/pragmatic/configuration').length, 1, `${component}: one configuration mount`)
            }
            const names = Deployment.spec.template.spec.volumes.map((v: Obj) => v.name)
            assert.equal(new Set(names).size, names.length, 'volume names are unique')
            assert.ok(names.every((n: string) => n.length <= 63 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(n)), 'volume names are DNS labels')
        }
    })

    it('every workload carries the component and managed-by labels, never in its selector', () =>
    {
        for (const { Deployment, Components } of ConfigurationFixture.Deployments())
        {
            const [primary] = Object.values(Components)
            for (const labels of [Deployment.metadata.labels, Deployment.spec.template.metadata.labels])
            {
                assert.equal(labels['app.kubernetes.io/component'], primary)
                assert.equal(labels['app.kubernetes.io/managed-by'], 'pragmatic-tenant-admin')
                for (const [container, component] of Object.entries(Components))
                {
                    assert.equal(labels[`component.pragmatic-tech.ai/${component}`], container, component)
                    assert.equal(ComponentConfigurationMounts.ContainerOf(labels, component), container)
                }
            }
            const selector = Deployment.spec.selector.matchLabels
            assert.ok(!Object.keys(selector).some(k => k.startsWith('app.kubernetes.io/') || k.startsWith('component.pragmatic-tech.ai/')), 'the selector is unchanged')
            for (const [key, value] of Object.entries(selector)) assert.equal(Deployment.spec.template.metadata.labels[key], value)
        }
    })

    it('the secrets tmpfs is memory-backed, per container', () =>
    {
        const F = ConfigurationFixture
        for (const { Deployment, Components } of F.Deployments())
        {
            const seen = new Set<string>()
            for (const container of Object.keys(Components))
            {
                const run = F.Container(Deployment, container).volumeMounts.find((m: Obj) => m.mountPath === '/run/pragmatic/secrets')
                assert.ok(run, container)
                assert.equal(run.readOnly, undefined, 'the start step writes there')
                assert.equal(F.VolumeOf(Deployment, run).emptyDir.medium, 'Memory')
                assert.ok(!seen.has(run.name), 'no two containers share it')
                seen.add(run.name)
            }
        }
    })

    it('the environment deployment is recreated: a single-writer data volume never gets a second writer', () =>
    {
        const [server] = ConfigurationFixture.Deployments().map(d => d.Deployment.spec.strategy)
        assert.deepEqual(server, { type: 'Recreate' })
        assert.deepEqual(ComponentConfigurationMounts.Strategy(WorkloadRoll.Recreate), server)
    })

    it('the selector of a component finds it by its component label and the console as manager', () =>
    {
        assert.equal(ComponentConfigurationMounts.SelectorOf('pragmatic-ui-unpack'), 'component.pragmatic-tech.ai/pragmatic-ui-unpack,app.kubernetes.io/managed-by=pragmatic-tenant-admin')
        assert.equal(ComponentConfigurationMounts.ContainerOf({}, 'pragmatic-ui-unpack'), undefined)
    })
})

describe('ComponentConfigurationMounts roll strategies', () =>
{
    it('surge-rolled workloads wait minReadySeconds before a new pod counts as available', () =>
    {
        const deployment: Obj = { metadata: {}, spec: { template: { metadata: {}, spec: { containers: [{ name: 'c' }] } } } }
        ComponentConfigurationMounts.Attach(deployment, [{ Container: 'c', Component: 'pragmatic-x' }], WorkloadRoll.Surge)
        assert.equal(deployment.spec.minReadySeconds, 10)
        assert.equal(ComponentConfigurationMounts.SurgeMinReadySeconds, 10)
        const recreated: Obj = { metadata: {}, spec: { template: { metadata: {}, spec: { containers: [{ name: 'c' }] } } } }
        ComponentConfigurationMounts.Attach(recreated, [{ Container: 'c', Component: 'pragmatic-x' }], WorkloadRoll.Recreate)
        assert.equal(recreated.spec.minReadySeconds, undefined)
    })

    it('attaching the configuration to a Deployment that already carries it adds nothing twice (the installer holds a live agent)', () =>
    {
        const deployment: Obj = { metadata: {}, spec: { template: { metadata: {}, spec: { containers: [{ name: 'c' }] } } } }
        ComponentConfigurationMounts.Attach(deployment, [{ Container: 'c', Component: 'pragmatic-x' }], WorkloadRoll.Surge)
        const once = JSON.stringify(deployment)
        ComponentConfigurationMounts.Attach(deployment, [{ Container: 'c', Component: 'pragmatic-x' }], WorkloadRoll.Surge)
        assert.equal(JSON.stringify(deployment), once)
    })
})
