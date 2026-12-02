import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ComponentTermination } from '@pragmatic-tech-ai/pragmatic-configuration'
import { OciRegistryClient } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import { EnvironmentEngineMissingError, EnvironmentHiveDatabase, EnvironmentWorkloadFactory, type EngineEnvironment } from '../environment-workload.js'
import { K8sManifestBuilder } from '../k8s-manifest-builder.js'
import { InClusterRegistry } from '../in-cluster-registry.js'
import { EnvServerSeedSource } from '../env-server-seed.js'
import { EnvStatus, EnvType, Template, type EnvironmentRecord } from '../environment-record.js'
import { HiveBackend, InfraMode, type HiveRecord } from '../platform-records.js'

class WorkloadFixture
{
    public static readonly HiveId = 'hive-1'
    public static readonly EnvName = 'e1'
    public static readonly PlantedValue = 'planted-secret-value-token'
    public static readonly Image = 'pragmatic-env-server:dev'
    public static readonly DbImage = 'postgres:16'
    public static readonly ServerPort = 8080
    public static readonly AppName = 'crm'
    public static readonly AppVersion = '1.2.3'
    public static readonly TrustRef = 'trust-root-1'
    public static readonly NoTrustKeyRef = ''
    public static readonly HttpScheme = 'http://'
    public static readonly UiTrustSecret = 'e1-ui-trust'
    public static readonly Engine: EngineEnvironment = { ServerImage: 'pragmatic-env-server:dev', UiUnpackImage: 'pragmatic-ui-unpack:dev' }

    public static App()
    {
        return { appName: WorkloadFixture.AppName, appVersion: WorkloadFixture.AppVersion, repo: 'apps/crm', artifactTag: 'v1.2.3', manifestDigest: 'sha256:abc' }
    }

    public static Hive(): HiveRecord
    {
        return {
            id: WorkloadFixture.HiveId, tenantId: 't1', displayName: 'h',
            cluster: { backend: HiveBackend.Local, mode: InfraMode.Attach, configRef: WorkloadFixture.PlantedValue },
            registry: { mode: InfraMode.Attach, credentialRef: WorkloadFixture.PlantedValue },
            createdAt: '2026-10-22T00:00:00Z',
        }
    }

    public static Env(template: Template, type: EnvType): EnvironmentRecord
    {
        return {
            name: WorkloadFixture.EnvName, type, template, environmentId: 't1', hiveId: WorkloadFixture.HiveId, hostPort: 8081,
            containerName: 'c', volumeName: 'v', bundleDir: WorkloadFixture.PlantedValue, createdAt: '2026-10-22T00:00:00Z', status: EnvStatus.Running,
        }
    }
}

describe('EnvironmentWorkloadFactory', () =>
{
    it('builds a database-bearing workload for runtime-postgres', () =>
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.RuntimePostgres, EnvType.Runtime), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.equal(w.environmentName, WorkloadFixture.EnvName)
        assert.equal(w.hiveId, WorkloadFixture.HiveId)
        assert.equal(w.image, WorkloadFixture.Image)
        assert.equal(w.serverPort, WorkloadFixture.ServerPort)
        assert.ok(w.database)
        assert.equal(w.database.image, WorkloadFixture.DbImage)
        assert.equal(typeof w.database.passwordRef, 'string')
        assert.ok(w.database.passwordRef.length > 0)
    })

    it('omits the database for dev-blank', () =>
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.DevBlank, EnvType.Development), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.equal(w.database, undefined)
    })

    it('carries secret names only, never values', () =>
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.RuntimePostgres, EnvType.Runtime), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.ok(w.secretRefs.length > 0)
        for (const ref of w.secretRefs)
        {
            assert.equal(typeof ref, 'string')
            assert.notEqual(ref, WorkloadFixture.PlantedValue)
        }
        assert.ok(w.database)
        assert.notEqual(w.database.passwordRef, WorkloadFixture.PlantedValue)
        assert.ok(w.secretRefs.includes(w.database.passwordRef))
        assert.ok(!JSON.stringify(w).includes(WorkloadFixture.PlantedValue))
    })

    it('federates when the record carries an idpBaseDomain, referencing the ca.crt-only Secret', () =>
    {
        const rec = { ...WorkloadFixture.Env(Template.DevBlank, EnvType.Development), idpBaseDomain: 'hive.test' }
        const w = EnvironmentWorkloadFactory.From(rec, WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.deepEqual(w.federation, { baseDomain: 'hive.test', caSecretName: EnvServerSeedSource.IdpCaSecretNameOf(WorkloadFixture.EnvName), ingressClass: { Name: undefined } })
    })

    it('has no federation when the record has no idpBaseDomain', () =>
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.DevBlank, EnvType.Development), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.equal(w.federation, undefined)
    })

    it('maps record.appDeployment into the workload with registry base, trust secret and trust key', () =>
    {
        const app = WorkloadFixture.App()
        const rec = { ...WorkloadFixture.Env(Template.DevBlank, EnvType.Development), appDeployment: app }
        const hive = { ...WorkloadFixture.Hive(), trustRootRef: WorkloadFixture.TrustRef }
        const w = EnvironmentWorkloadFactory.From(rec, hive, undefined, WorkloadFixture.Engine)
        assert.deepEqual(w.appDeployment, {
            ...app,
            registryPullBase: WorkloadFixture.HttpScheme + InClusterRegistry.PullBase(),
            trustSecretName: EnvServerSeedSource.UiTrustSecretNameOf(WorkloadFixture.EnvName),
            trustKeyRef: WorkloadFixture.TrustRef,
            unpackImage: WorkloadFixture.Engine.UiUnpackImage,
        })
        assert.deepEqual(EnvironmentWorkloadFactory.ImagesOf(w), [w.image, WorkloadFixture.Engine.UiUnpackImage])
        assert.equal(EnvServerSeedSource.UiTrustSecretNameOf(WorkloadFixture.EnvName), WorkloadFixture.UiTrustSecret)
    })

    it('registryPullBase is an absolute http URL a pod-side OciRegistryClient can use', () =>
    {
        const rec = { ...WorkloadFixture.Env(Template.DevBlank, EnvType.Development), appDeployment: WorkloadFixture.App() }
        const w = EnvironmentWorkloadFactory.From(rec, WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        const base = w.appDeployment!.registryPullBase
        assert.ok(base.startsWith(WorkloadFixture.HttpScheme))
        assert.equal(new URL(base + '/v2/').protocol, 'http:')
        assert.doesNotThrow(() => new OciRegistryClient(base))
    })

    it('falls back to the empty trust key ref when the hive has no trustRootRef', () =>
    {
        const rec = { ...WorkloadFixture.Env(Template.DevBlank, EnvType.Development), appDeployment: WorkloadFixture.App() }
        const w = EnvironmentWorkloadFactory.From(rec, WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.equal(w.appDeployment!.trustKeyRef, WorkloadFixture.NoTrustKeyRef)
    })

    it('has no appDeployment when the record has none', () =>
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.DevBlank, EnvType.Development), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        assert.equal(w.appDeployment, undefined)
        assert.deepEqual(EnvironmentWorkloadFactory.ImagesOf(w), [w.image])
    })

    it('an environment workload requires a database URL secret', () =>
    {
        for (const [template, type] of [[Template.DevBlank, EnvType.Development], [Template.RuntimePostgres, EnvType.Runtime]] as const)
        {
            const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(template, type), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
            assert.deepEqual(w.serverDatabase, { UrlSecretName: EnvironmentHiveDatabase.SecretNameOf(WorkloadFixture.EnvName) })
            assert.ok(!('image' in w.serverDatabase), 'no per-environment Postgres image: the sidecar form is retired')
            assert.ok(!EnvironmentWorkloadFactory.ImagesOf(w).includes('pragmatic-postgres:local'))
        }
    })

    it('refuses to build a workload without the engine environment configuration (never a sidecar fallback)', () =>
    {
        const rec = WorkloadFixture.Env(Template.DevBlank, EnvType.Development)
        assert.throws(() => EnvironmentWorkloadFactory.From(rec, WorkloadFixture.Hive(), undefined, undefined), (e: Error) =>
            e instanceof EnvironmentEngineMissingError && e.message.includes(WorkloadFixture.EnvName) && e.message.includes('PRAGMATIC_TENANT_ADMIN_ENV_SERVER_IMAGE'))
    })

    it('WithImages maps every platform image, in ImagesOf order, and nothing else', async () =>
    {
        const rec = { ...WorkloadFixture.Env(Template.DevBlank, EnvType.Development), appDeployment: WorkloadFixture.App() }
        const w = EnvironmentWorkloadFactory.From(rec, WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        const seen: string[] = []
        const mapped = await EnvironmentWorkloadFactory.WithImages(w, async image =>
        {
            seen.push(image)
            return 'reg/' + image
        })
        assert.deepEqual(seen, EnvironmentWorkloadFactory.ImagesOf(w))
        assert.deepEqual(EnvironmentWorkloadFactory.ImagesOf(mapped), EnvironmentWorkloadFactory.ImagesOf(w).map(i => 'reg/' + i))
        assert.deepEqual({ ...mapped, image: w.image, serverDatabase: w.serverDatabase, appDeployment: w.appDeployment }, w)
        assert.equal(w.image, WorkloadFixture.Engine.ServerImage, 'the input workload is not changed')
    })
})

class ServerDatabaseFixture
{
    public static readonly SecretName = 'e1-database'
    public static readonly UrlFile = '/run/secrets/pragmatic-env-server/database-url'
    public static readonly UrlFileVar = 'PRAGMATIC_ENV_SERVER_DATABASE_URL_FILE'
    public static readonly UrlMount = '/run/secrets/pragmatic-env-server'

    /** The rendered List's items for a runtime-postgres workload (so the template's data-source database renders beside it). */
    public static Items(): any[]
    {
        const w = EnvironmentWorkloadFactory.From(WorkloadFixture.Env(Template.RuntimePostgres, EnvType.Runtime), WorkloadFixture.Hive(), undefined, WorkloadFixture.Engine)
        return JSON.parse(new K8sManifestBuilder().Render(w)).items as any[]
    }

    public static Deployment(items: any[]): any
    {
        return items.find(i => i.kind === 'Deployment' && i.metadata.name === K8sManifestBuilder.ServerDeploymentOf(WorkloadFixture.EnvName))
    }
}

describe('the env server database', () =>
{
    it('an environment workload carries only the server container and the hive database URL file setting', () =>
    {
        const F = ServerDatabaseFixture
        const items = F.Items()
        const spec = F.Deployment(items).spec.template.spec
        assert.deepEqual(spec.containers.map((c: any) => c.name), [K8sManifestBuilder.ServerContainerName], 'no Postgres sidecar')
        const server = spec.containers[0]
        assert.ok(server.env.some((e: any) => e.name === F.UrlFileVar && e.value === F.UrlFile))
        const urlMount = server.volumeMounts.find((m: any) => m.mountPath === F.UrlMount)
        assert.equal(urlMount.readOnly, true)
        const url = spec.volumes.find((v: any) => v.name === urlMount.name).secret
        assert.equal(url.secretName, F.SecretName)
        assert.deepEqual(url.items, [{ key: 'database-url', path: 'database-url' }], 'the server sees the URL only, never the role password')
        assert.equal(K8sManifestBuilder.EnvServerDatabaseUrlFile, F.UrlFile)
        for (const name of ['postgres-secrets', 'postgres-config', 'postgres-run', 'postgres-tmp'])
        {
            assert.ok(!spec.volumes.some((v: any) => v.name === name), 'no sidecar volume ' + name)
        }
        assert.ok(!items.some(i => i.kind === 'ConfigMap' && i.metadata.name === 'e1-postgres'), 'no sidecar applications ConfigMap')
        assert.ok(items.some(i => i.kind === 'StatefulSet'), 'the template\'s data-source database stays as it is')
    })

    it('the database secret is referenced, never inlined', () =>
    {
        const items = ServerDatabaseFixture.Items()
        const yaml = JSON.stringify(items)
        assert.ok(!items.some(i => i.kind === 'Secret' && i.metadata.name === ServerDatabaseFixture.SecretName), 'the manifest never carries the Secret')
        assert.ok(!yaml.includes('postgres://'), 'no database URL value')
        const spec = ServerDatabaseFixture.Deployment(items).spec.template.spec
        for (const container of spec.containers)
        {
            for (const e of container.env ?? [])
            {
                assert.ok(!/PASSWORD/.test(e.name) || e.valueFrom !== undefined, 'no inline password variable')
            }
        }
    })

    it('the environment deployment recreates instead of rolling (one pod per ReadWriteOnce data claim)', () =>
    {
        const deployment = ServerDatabaseFixture.Deployment(ServerDatabaseFixture.Items())
        assert.deepEqual(deployment.spec.strategy, { type: 'Recreate' })
    })

    it('the environment deployment renders the termination grace period its drain limit is taken from (one constant)', () =>
    {
        const deployment = ServerDatabaseFixture.Deployment(ServerDatabaseFixture.Items())
        assert.equal(deployment.spec.template.spec.terminationGracePeriodSeconds, ComponentTermination.GracePeriodSeconds)
        assert.ok(ComponentTermination.LongestDrainMs < ComponentTermination.GracePeriodSeconds * 1000)
    })
})
