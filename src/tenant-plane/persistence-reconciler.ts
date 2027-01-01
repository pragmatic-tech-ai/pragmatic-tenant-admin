import type { IKubectl } from '@pragmatic-tech-ai/pragmatic-kube'
import { EnvironmentHiveDatabaseSecret, type IEnvironmentDatabaseProvisioner, type IEnvironmentDatabaseLister } from './environment-database-provisioner.js'
import { EnvironmentHiveDatabase } from './environment-workload.js'
import { EnvStatus, type EnvironmentRecord } from './environment-record.js'
import { HiveCapabilityKind, type CapabilityReconciliation, type ICapabilityReconciler } from './capability-reconcile.js'

/** The desired set source: the environments this console hosts, reconciled. */
export interface IReconciledEnvironments
{
    ListReconciled(): Promise<readonly EnvironmentRecord[]>
}

/**
 * The in-cluster env-database operations the persistence reconcile needs, behind one seam so the reconciler itself
 * stays free of kubectl and the Postgres session (and is unit-testable). {@link KubectlEnvironmentDatabaseOps} is the
 * console's implementation over the hive Postgres provisioner and the env Secrets.
 */
export interface IEnvironmentDatabaseOps
{
    /** The env databases that actually exist on the hive Postgres, by database name (`env_…`). */
    ListDatabases(): Promise<readonly string[]>
    /** Whether the environment has a hive database (its database Secret is present — the bring-up marker). */
    HasDatabase(environmentName: string): Promise<boolean>
    /** Re-create the environment's role and database with its stored password; idempotent, no password rotation. */
    EnsureDatabase(environmentName: string): Promise<void>
}

/** The console's in-cluster implementation: the env database Secrets + the hive Postgres provisioner. */
export class KubectlEnvironmentDatabaseOps implements IEnvironmentDatabaseOps
{
    public constructor(
        private readonly kubectl: IKubectl,
        private readonly provisioner: IEnvironmentDatabaseProvisioner & IEnvironmentDatabaseLister)
    {
    }

    public ListDatabases(): Promise<readonly string[]>
    {
        return this.provisioner.ListDatabases()
    }

    public HasDatabase(environmentName: string): Promise<boolean>
    {
        return EnvironmentHiveDatabaseSecret.HasSecret(this.kubectl, environmentName)
    }

    public EnsureDatabase(environmentName: string): Promise<void>
    {
        return EnvironmentHiveDatabaseSecret.Ensure(this.kubectl, environmentName, this.provisioner)
    }
}

/**
 * The Persistence capability's hive-tier reconciler: keeps every environment that should have a hive database
 * (evidenced by its database Secret, set at bring-up) backed by a live role + database on the hive Postgres.
 *
 * Per pass: reads the live set (ListDatabases) once, then for each non-failed environment that has a database Secret
 * whose database is MISSING, heals it with the stored password (idempotent EnsureDatabase — it re-creates the role and
 * database without rotating the Secret). A database whose environment is gone is an ORPHAN: it is reported, never
 * dropped (ENSURE-ONLY — dropping a database is destructive and outside a reconcile loop's remit, the same call made
 * for IdP realms). Never rejects: an environment whose heal throws is counted Failed and does not stop the others.
 *
 * Counts: Created = databases healed (were missing), Updated = 0 (a present database is left untouched), Deleted = 0
 * (never drops), Failed = heals that threw. Orphans are reported separately via {@link Orphans}.
 */
export class PersistenceReconciler implements ICapabilityReconciler
{
    public readonly Kind = HiveCapabilityKind.Persistence
    private lastOrphans: readonly string[] = []

    public constructor(
        private readonly environments: IReconciledEnvironments,
        private readonly databases: IEnvironmentDatabaseOps)
    {
    }

    /** The env databases found with no owning environment on the last pass (reported, never dropped). */
    public Orphans(): readonly string[]
    {
        return this.lastOrphans
    }

    public async Reconcile(): Promise<CapabilityReconciliation>
    {
        const existing = new Set(await this.databases.ListDatabases())
        const environments = await this.environments.ListReconciled()
        const desired = new Set<string>()
        let created = 0
        let failed = 0
        for (const environment of environments)
        {
            if (environment.status === EnvStatus.Failed)
            {
                continue
            }
            if (!await this.databases.HasDatabase(environment.name))
            {
                continue
            }
            const database = PersistenceReconciler.DatabaseOf(environment.name)
            if (database === undefined)
            {
                continue
            }
            desired.add(database)
            if (existing.has(database))
            {
                continue
            }
            try
            {
                await this.databases.EnsureDatabase(environment.name)
                created += 1
            }
            catch
            {
                failed += 1
            }
        }
        this.lastOrphans = [...existing].filter(database => !desired.has(database))
        return { Created: created, Updated: 0, Deleted: 0, Failed: failed }
    }

    private static DatabaseOf(environmentName: string): string | undefined
    {
        try
        {
            return EnvironmentHiveDatabase.NameOf(environmentName)
        }
        catch
        {
            return undefined
        }
    }
}
