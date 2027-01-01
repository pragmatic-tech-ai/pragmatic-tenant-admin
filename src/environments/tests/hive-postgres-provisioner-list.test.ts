import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ISqlSession, SqlRow } from '@pragmatic-tech-ai/todl'
import { HivePostgresProvisioner } from '../hive-postgres-provisioner.js'

/** Answers only the env-database list query; records the SQL it was asked. */
class ListSession
{
    public LastSql = ''

    public constructor(private readonly rows: readonly SqlRow[])
    {
    }

    public async Query(sql: string): Promise<readonly SqlRow[]>
    {
        this.LastSql = sql
        return sql.includes('LIKE') ? this.rows : []
    }

    public async Execute(): Promise<number>
    {
        return 0
    }

    public get Session(): ISqlSession
    {
        return this as unknown as ISqlSession
    }
}

describe('HivePostgresProvisioner.ListDatabases', () =>
{
    it('returns the env_ database names, filtering non-string rows', async () =>
    {
        const session = new ListSession([{ datname: 'env_a' }, { datname: 'env_b' }, { datname: 42 }] as unknown as readonly SqlRow[])
        const provisioner = new HivePostgresProvisioner(session.Session)
        const names = await provisioner.ListDatabases()
        assert.deepEqual([...names], ['env_a', 'env_b'])
        assert.match(session.LastSql, /pg_database/)
        assert.match(session.LastSql, /env/)
    })

    it('returns an empty list when no env database exists', async () =>
    {
        const provisioner = new HivePostgresProvisioner(new ListSession([]).Session)
        assert.deepEqual([...await provisioner.ListDatabases()], [])
    })
})
