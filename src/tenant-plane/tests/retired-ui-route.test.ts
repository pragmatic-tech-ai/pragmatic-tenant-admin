import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { K8sManifestBuilder } from '../k8s-manifest-builder.js'
import { EnvServerSeedSource } from '../env-server-seed.js'
import type { EnvironmentWorkload } from '../environment-workload.js'

/**
 * Guard for the retired signed-UI-artifact / in-cluster-registry app route (env-server Publish is the one route).
 * The source scan is the RED->GREEN driver (it fails while any retired symbol remains); the render assertions keep
 * the surviving env-server Publish seed path intact (Review Focus 1) and the environment to a single init container.
 */
class RetiredRouteScan
{
    /** Identifiers/paths exclusive to the retired route; none may survive in src after the cut. */
    private static readonly Forbidden: readonly string[] =
    [
        'UiUnpackImage',
        'UiDeployActuator',
        'IUiDeployActuator',
        'UiDeployContract',
        'UiDeployBundle',
        'EnvironmentUiDeployUnavailable',
        'InClusterRegistry',
        'in-cluster-registry',
        'RenderRegistry',
        'appDeployment',
        'unpackImage',
        'PRAGMATIC_UI_',
        'ui-trust',
        'UiTrust',
    ]

    private static readonly SrcFromTest = ['..', '..']
    private static readonly TsSuffix = '.ts'
    private static readonly GuardBasename = 'retired-ui-route.test.ts'
    private static readonly NodeModules = 'node_modules'
    private static readonly Utf8 = 'utf8'

    private constructor()
    {
    }

    public static SrcRoot(): string
    {
        return join(dirname(fileURLToPath(import.meta.url)), ...RetiredRouteScan.SrcFromTest)
    }

    /** Every `.ts` file under src, except this guard (it names the forbidden tokens on purpose). */
    public static Files(root: string): string[]
    {
        const out: string[] = []
        for (const entry of readdirSync(root, { withFileTypes: true }))
        {
            const full = join(root, entry.name)
            if (entry.isDirectory())
            {
                if (entry.name !== RetiredRouteScan.NodeModules)
                {
                    out.push(...RetiredRouteScan.Files(full))
                }
            }
            else if (entry.isFile() && entry.name.endsWith(RetiredRouteScan.TsSuffix) && entry.name !== RetiredRouteScan.GuardBasename)
            {
                out.push(full)
            }
        }
        return out
    }

    /** `<relative path>:<token>` for every forbidden token found in any scanned file. */
    public static Hits(): string[]
    {
        const root = RetiredRouteScan.SrcRoot()
        const hits: string[] = []
        for (const file of RetiredRouteScan.Files(root))
        {
            const text = readFileSync(file, RetiredRouteScan.Utf8)
            for (const token of RetiredRouteScan.Forbidden)
            {
                if (text.includes(token))
                {
                    hits.push(file.slice(root.length).split(sep).join('/') + ':' + token)
                }
            }
        }
        return hits
    }
}

class WorkloadFixture
{
    public static readonly DataMount = '/pragmatic/data'

    private constructor()
    {
    }

    /** A standard environment workload (env-server Publish only; no retired app-deploy fields exist any longer). */
    public static Standard(): EnvironmentWorkload
    {
        return {
            environmentName: 'dev1',
            environmentId: 'env-dev1-id',
            hiveId: 'hive-a',
            image: 'pragmatic-server:dev',
            serverPort: 8080,
            env: { PRAGMATIC_PORT: '8080' },
            secretRefs: [],
            serverDatabase: { UrlSecretName: 'dev1-database' },
        }
    }

    public static Deployment(): any
    {
        const doc = JSON.parse(new K8sManifestBuilder().Render(WorkloadFixture.Standard()))
        return doc.items.find((o: any) => o.kind === 'Deployment' && o.spec.template.spec.initContainers)
    }
}

describe('retired UI route', () =>
{
    it('no src file references a retired symbol', () =>
    {
        const hits = RetiredRouteScan.Hits()
        assert.deepEqual(hits, [], `retired-route symbols still present:\n${hits.join('\n')}`)
    })

    it('the environment Deployment renders a single init container (no ui-unpack, no in-cluster registry)', () =>
    {
        const spec = WorkloadFixture.Deployment().spec.template.spec
        assert.equal(spec.initContainers.length, 1)
        const json = JSON.stringify(spec)
        assert.ok(!json.includes('PRAGMATIC_UI_'), 'no ui-unpack env')
        assert.ok(!json.includes('ui-trust'), 'no ui-trust volume')
        assert.ok(!json.toLowerCase().includes('ui-unpack'), 'no ui-unpack container/image')
    })

    it('the env-server Publish path still mounts its seed + data (Review Focus 1)', () =>
    {
        const spec = WorkloadFixture.Deployment().spec.template.spec
        const seed = spec.initContainers[0]
        assert.equal(seed.image, WorkloadFixture.Standard().image, 'the seed init container runs the env-server image')
        const mounts = seed.volumeMounts.map((m: any) => m.mountPath)
        assert.ok(mounts.includes(WorkloadFixture.DataMount), 'the server data dir is mounted for the seed')
        assert.ok(spec.initContainers.length >= 1 && typeof EnvServerSeedSource.ApplyBundle === 'function', 'the env-server seed source survives')
    })
})
