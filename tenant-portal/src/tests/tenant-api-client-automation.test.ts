import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, AutomationPolicyRejected, TenantApiClient } from '../tenant-api-client.js'
import type { AutomationPolicyDto } from '../tenant-types.js'

type Recorded = { route: string; init: RequestInit | undefined }

// Answers every fetch with one status and body, recording each call.
class FetchStub
{
    public static readonly Original = globalThis.fetch
    public static Calls: Recorded[] = []

    public static Answer(status: number, body: unknown): void
    {
        FetchStub.Calls = []
        globalThis.fetch = (async (route: string, init?: RequestInit) =>
        {
            FetchStub.Calls.push({ route, init })
            return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
        }) as typeof fetch
    }

    public static Restore(): void
    {
        globalThis.fetch = FetchStub.Original
    }

    public static get Last(): Recorded
    {
        return FetchStub.Calls[FetchStub.Calls.length - 1] as Recorded
    }
}

const Policy: AutomationPolicyDto = { schema: 1, enabled: true, settings: [], ticketLifetimeMs: 86400000, pendingLifetimeMs: 604800000 }
const Approval = { id: 'a1', status: 'pending', action: 'tenant.environment.create', method: 'POST', path: '/tenant-api/environments', preview: '{}', submittedAt: '2026-12-06T09:00:00.000Z', expiresAt: '2026-12-13T09:00:00.000Z' }

describe('TenantApiClient agent automation', () =>
{
    afterEach(() => FetchStub.Restore())

    it('AutomationActions GETs /tenant-api/automation/actions and answers its actions list', async () =>
    {
        const action = { action: 'tenant.environment.create', method: 'POST', pattern: '/tenant-api/environments', ceiling: 'supervised', level: 'supervised' }
        FetchStub.Answer(200, { actions: [action] })
        assert.deepEqual(await new TenantApiClient().AutomationActions(), [action])
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/actions')
        assert.equal(FetchStub.Last.init?.method, 'GET')
    })

    it('AutomationPolicy GETs the policy; SaveAutomationPolicy PUTs the whole document', async () =>
    {
        FetchStub.Answer(200, Policy)
        assert.deepEqual(await new TenantApiClient().AutomationPolicy(), Policy)
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/policy')
        await new TenantApiClient().SaveAutomationPolicy({ ...Policy, enabled: false })
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/policy')
        assert.equal(FetchStub.Last.init?.method, 'PUT')
        assert.deepEqual(JSON.parse(FetchStub.Last.init?.body as string), { ...Policy, enabled: false })
    })

    it('a 400 save is AutomationPolicyRejected with every problem; another failure stays an ApiError', async () =>
    {
        FetchStub.Answer(400, { error: 'invalid_policy', problems: ['level above ceiling: x', 'unknown action: y'] })
        await assert.rejects(new TenantApiClient().SaveAutomationPolicy(Policy), (e: unknown) =>
        {
            assert.ok(e instanceof AutomationPolicyRejected)
            assert.deepEqual(e.Problems, ['level above ceiling: x', 'unknown action: y'])
            return true
        })
        FetchStub.Answer(403, { error: 'Forbidden' })
        await assert.rejects(new TenantApiClient().SaveAutomationPolicy(Policy), (e: unknown) => e instanceof ApiError && !(e instanceof AutomationPolicyRejected))
    })

    it('Approvals GETs the list (with an optional status) and answers its approvals', async () =>
    {
        FetchStub.Answer(200, { approvals: [Approval] })
        assert.deepEqual(await new TenantApiClient().Approvals(), [Approval])
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/approvals')
        await new TenantApiClient().Approvals('pending')
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/approvals?status=pending')
    })

    it('Approval GETs one; Approve and Refuse POST to it (Refuse with the reason)', async () =>
    {
        FetchStub.Answer(200, Approval)
        assert.deepEqual(await new TenantApiClient().Approval('a/1'), Approval)
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/approvals/a%2F1')
        await new TenantApiClient().ApproveApproval('a1')
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/approvals/a1/approve')
        assert.equal(FetchStub.Last.init?.method, 'POST')
        await new TenantApiClient().RefuseApproval('a1', 'not now')
        assert.equal(FetchStub.Last.route, '/tenant-api/automation/approvals/a1/refuse')
        assert.deepEqual(JSON.parse(FetchStub.Last.init?.body as string), { reason: 'not now' })
    })
})
