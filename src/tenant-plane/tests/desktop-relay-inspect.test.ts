import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CypherProtocol, GraphProtocol, PragmaticAppProtocol } from '@pragmatic-tech-ai/pragmatic-protocol'
import { DesktopAction } from '../tenant-auth/desktop-targets.js'
import { DesktopRelayAllowlist } from '../tenant-auth/desktop-relay.js'

class InspectFixture
{
    /** The read-only inspect surface the relay forwards to a development environment. */
    public static readonly Admitted: readonly string[] = [
        PragmaticAppProtocol.List.method, GraphProtocol.List.method, GraphProtocol.Loaded.method, CypherProtocol.Query.method,
    ]

    /** The authoritative, hand-written wire strings: verifies the protocol constants produce exactly the intended surface (not circular). */
    public static readonly ExpectedWire: readonly string[] = [
        'application/list', 'graph/list', 'graph/loaded', 'cypher/query',
    ]

    /** Mutating or escalation methods that must never be reachable with an inspect credential, as literal wire strings. */
    public static readonly EscalationWire: readonly string[] = [
        'cypher/execute', 'graph/create', 'graph/delete', 'graph/contribute', 'application/deploy', 'data/write',
    ]

    public static readonly Denied: readonly string[] = [
        CypherProtocol.Execute.method, GraphProtocol.Create.method, GraphProtocol.Delete.method, GraphProtocol.Contribute.method,
    ]
}

test('the inspect wire value is inspect', () =>
{
    assert.equal(DesktopAction.Inspect, 'inspect')
})

test('the inspect protocol constants produce exactly the intended wire surface', () =>
{
    assert.deepEqual(new Set(InspectFixture.Admitted), new Set(InspectFixture.ExpectedWire))
})

test('the inspect relay allowlist is exactly the read-only inspect method set', () =>
{
    const allowed = DesktopRelayAllowlist.For(DesktopAction.Inspect)
    assert.deepEqual(new Set(allowed), new Set(InspectFixture.Admitted))
    for (const method of InspectFixture.Denied)
    {
        assert.equal(allowed.has(method), false, method)
    }
    for (const method of InspectFixture.EscalationWire)
    {
        assert.equal(allowed.has(method), false, method)
    }
})

test('cypher read is forwarded under inspect but cypher write is not', () =>
{
    const allowed = DesktopRelayAllowlist.For(DesktopAction.Inspect)
    assert.equal(allowed.has(CypherProtocol.Query.method), true, CypherProtocol.Query.method)
    assert.equal(allowed.has(CypherProtocol.Execute.method), false, CypherProtocol.Execute.method)
})
