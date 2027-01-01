import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EnvStatus, EnvType, Template, type EnvironmentRecord } from '../environment-record.js'
import { EnvironmentHiveDatabase } from '../environment-workload.js'
import { PersistenceReconciler, type IEnvironmentDatabaseOps, type IReconciledEnvironments } from '../persistence-reconciler.js'
import { HiveCapabilityKind } from '../capability-reconcile.js'

function env(name: string, status: EnvStatus = EnvStatus.Running): EnvironmentRecord
{
    return { name, type: EnvType.Runtime, template: Template.RuntimePostgres, environmentId: name, createdAt: '2027-01-01T00:00:00Z', status }
}

class FakeEnvironments implements IReconciledEnvironments
{
    public constructor(private readonly records: readonly EnvironmentRecord[])
    {
    }

    public async ListReconciled(): Promise<readonly EnvironmentRecord[]>
    {
        return this.records
    }
}

class FakeOps implements IEnvironmentDatabaseOps
{
    public readonly Ensured: string[] = []

    public constructor(
        private readonly live: readonly string[],
        private readonly withDatabase: ReadonlySet<string>,
        private readonly failOn: ReadonlySet<string> = new Set())
    {
    }

    public async ListDatabases(): Promise<readonly string[]>
    {
        return this.live
    }

    public async HasDatabase(environmentName: string): Promise<boolean>
    {
        return this.withDatabase.has(environmentName)
    }

    public async EnsureDatabase(environmentName: string): Promise<void>
    {
        if (this.failOn.has(environmentName))
        {
            throw new Error('ensure failed')
        }
        this.Ensured.push(environmentName)
    }
}

describe('PersistenceReconciler', () =>
{
    it('is the Persistence capability', () =>
    {
        const reconciler = new PersistenceReconciler(new FakeEnvironments([]), new FakeOps([], new Set()))
        assert.equal(reconciler.Kind, HiveCapabilityKind.Persistence)
    })

    it('heals only the missing databases of environments that have one', async () =>
    {
        const envs = new FakeEnvironments([env('a'), env('b'), env('c')])
        // a: has a DB, database missing -> heal; b: has a DB, database present -> skip; c: no DB Secret -> skip.
        const ops = new FakeOps([EnvironmentHiveDatabase.NameOf('b')], new Set(['a', 'b']))
        const reconciler = new PersistenceReconciler(envs, ops)
        const result = await reconciler.Reconcile()
        assert.deepEqual(result, { Created: 1, Updated: 0, Deleted: 0, Failed: 0 })
        assert.deepEqual(ops.Ensured, ['a'])
        assert.deepEqual(reconciler.Orphans(), [])
    })

    it('reports an orphan database (no owning environment) but never drops it', async () =>
    {
        const envs = new FakeEnvironments([env('a')])
        const ops = new FakeOps([EnvironmentHiveDatabase.NameOf('a'), 'env_gone'], new Set(['a']))
        const reconciler = new PersistenceReconciler(envs, ops)
        const result = await reconciler.Reconcile()
        assert.deepEqual(result, { Created: 0, Updated: 0, Deleted: 0, Failed: 0 })
        assert.deepEqual(ops.Ensured, [])
        assert.deepEqual(reconciler.Orphans(), ['env_gone'])
    })

    it('a heal that throws is counted Failed and does not stop the others', async () =>
    {
        const envs = new FakeEnvironments([env('a'), env('b')])
        const ops = new FakeOps([], new Set(['a', 'b']), new Set(['a']))
        const reconciler = new PersistenceReconciler(envs, ops)
        const result = await reconciler.Reconcile()
        assert.equal(result.Failed, 1)
        assert.equal(result.Created, 1)
        assert.deepEqual(ops.Ensured, ['b'])
    })

    it('skips a Failed-status environment and one without a database Secret', async () =>
    {
        const envs = new FakeEnvironments([env('a', EnvStatus.Failed), env('b')])
        // a is Failed (skip); b has no DB Secret (skip).
        const ops = new FakeOps([], new Set())
        const reconciler = new PersistenceReconciler(envs, ops)
        const result = await reconciler.Reconcile()
        assert.deepEqual(result, { Created: 0, Updated: 0, Deleted: 0, Failed: 0 })
        assert.deepEqual(ops.Ensured, [])
    })
})
