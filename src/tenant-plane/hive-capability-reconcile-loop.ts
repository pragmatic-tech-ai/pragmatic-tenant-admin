import type { ICapabilityReconciler } from './capability-reconcile.js'

/**
 * The hive-tier sibling of the frontdoor capability reconcile loop: a single periodic driver over a set of
 * {@link ICapabilityReconciler} (persistence today, tenant-realm identity later), running inside the in-cluster
 * tenant-admin console where the hive's backends (Postgres, the tenant realm) are reachable.
 *
 * It runs an initial pass on {@link Start} and then reconciles on a self-rescheduling `setTimeout` chain (never
 * `setInterval`, matching {@link TenantHealthMonitor} house style, so a slow pass can never pile up). Reconcilers
 * run one at a time; a reconciler that throws is isolated for that pass (swallowed, nothing logged — the error text
 * could carry a secret) without aborting the others or the loop. A loop with no reconcilers never schedules.
 *
 * Layering: this drives reconcilers through the {@link ICapabilityReconciler} seam only; it holds no Postgres,
 * kubectl or directory type of its own. Status flow-back to the frontdoor is a later increment (a new hive-report
 * field); this loop only heals, observably in the console's own process.
 */
export class HiveCapabilityReconcileLoop
{
    /** Five-minute cadence, matching the frontdoor capability reconcile loop and the hive DNS reconciler it mirrors. */
    public static readonly IntervalMs = 5 * 60_000
    private timer: ReturnType<typeof setTimeout> | undefined = undefined
    private started = false
    private running = false
    // Bumped on every Start/Stop so an in-flight pass scheduled by an earlier run cannot reschedule after a Stop
    // (or a Stop->Start restart): a pass reschedules only while its captured generation is still current.
    private generation = 0

    public constructor(
        private readonly reconcilers: readonly ICapabilityReconciler[],
        private readonly intervalMs: number = HiveCapabilityReconcileLoop.IntervalMs)
    {
    }

    /** True once at least one reconciler is registered; a loop with none is inert and callers can skip starting it. */
    public get HasWork(): boolean
    {
        return this.reconcilers.length > 0
    }

    /** Runs an initial pass and schedules the loop; a no-op if already running or if there is nothing to reconcile. */
    public Start(): void
    {
        if (this.started || !this.HasWork)
        {
            return
        }
        this.started = true
        this.generation++
        const generation = this.generation
        // Kick an immediate pass (not awaited): the console should heal on start, not only after the first interval.
        void this.RunAndReschedule(generation, true)
    }

    /** Stops the loop and clears any pending timer; safe to call repeatedly. An in-flight pass will not reschedule. */
    public Stop(): void
    {
        this.started = false
        this.generation++
        if (this.timer !== undefined)
        {
            clearTimeout(this.timer)
            this.timer = undefined
        }
    }

    private Schedule(generation: number): void
    {
        this.timer = setTimeout(() => { void this.RunAndReschedule(generation, false) }, this.intervalMs)
    }

    private async RunAndReschedule(generation: number, immediate: boolean): Promise<void>
    {
        // A timer that fired after a Stop (its callback already queued when Stop ran) belongs to a past generation: drop it.
        if (!immediate && generation !== this.generation)
        {
            return
        }
        this.timer = undefined
        await this.ReconcileAll()
        // Reschedule only while this pass's generation is still current: any Stop (or Stop->Start restart) during the
        // await bumped the generation, which both halts a plain Stop and hands the next run to the live chain.
        if (generation === this.generation)
        {
            this.Schedule(generation)
        }
    }

    /** One pass over every reconciler, one at a time; a thrower is isolated so the rest of the pass still runs. */
    private async ReconcileAll(): Promise<void>
    {
        if (this.running)
        {
            return
        }
        this.running = true
        try
        {
            for (const reconciler of this.reconcilers)
            {
                try
                {
                    await reconciler.Reconcile()
                }
                catch
                {
                    // Skip this reconciler for this pass, log nothing: the inner error text could carry a secret.
                }
            }
        }
        finally
        {
            this.running = false
        }
    }
}
