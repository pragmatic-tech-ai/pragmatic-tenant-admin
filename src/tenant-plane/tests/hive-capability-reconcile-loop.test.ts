import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { HiveCapabilityReconcileLoop } from '../hive-capability-reconcile-loop.js'
import { HiveCapabilityKind, type CapabilityReconciliation, type ICapabilityReconciler } from '../capability-reconcile.js'

const Nothing: CapabilityReconciliation = { Created: 0, Updated: 0, Deleted: 0, Failed: 0 }

function tick(ms = 15): Promise<void>
{
    return new Promise(resolve => setTimeout(resolve, ms))
}

class CountingReconciler implements ICapabilityReconciler
{
    public Passes = 0
    public readonly Kind = HiveCapabilityKind.Persistence

    public constructor(private readonly throws = false)
    {
    }

    public async Reconcile(): Promise<CapabilityReconciliation>
    {
        this.Passes++
        if (this.throws)
        {
            throw new Error('reconcile failed')
        }
        return Nothing
    }
}

describe('HiveCapabilityReconcileLoop', () =>
{
    it('has no work and does not schedule when there are no reconcilers', async () =>
    {
        const loop = new HiveCapabilityReconcileLoop([])
        assert.equal(loop.HasWork, false)
        loop.Start()
        await tick()
        loop.Stop()
    })

    it('runs an initial pass on Start, exactly once per Start', async () =>
    {
        const reconciler = new CountingReconciler()
        // Large interval so only the immediate initial pass runs in the test window.
        const loop = new HiveCapabilityReconcileLoop([reconciler], 60_000)
        assert.equal(loop.HasWork, true)
        loop.Start()
        loop.Start() // second Start is a no-op while already running
        await tick()
        assert.equal(reconciler.Passes, 1)
        loop.Stop()
    })

    it('reschedules on the interval until Stop', async () =>
    {
        const reconciler = new CountingReconciler()
        const loop = new HiveCapabilityReconcileLoop([reconciler], 10)
        loop.Start()
        await tick(45)
        loop.Stop()
        const afterStop = reconciler.Passes
        assert.ok(afterStop >= 3, `expected several passes, got ${afterStop}`)
        await tick(30)
        assert.equal(reconciler.Passes, afterStop) // no pass after Stop
    })

    it('isolates a throwing reconciler so the others in the pass still run', async () =>
    {
        const bad = new CountingReconciler(true)
        const good = new CountingReconciler()
        const loop = new HiveCapabilityReconcileLoop([bad, good], 60_000)
        loop.Start()
        await tick()
        assert.equal(bad.Passes, 1)
        assert.equal(good.Passes, 1)
        loop.Stop()
    })

    it('Stop before Start is safe', () =>
    {
        const loop = new HiveCapabilityReconcileLoop([new CountingReconciler()])
        assert.doesNotThrow(() => loop.Stop())
    })
})
