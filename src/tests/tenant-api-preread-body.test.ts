import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { PassThrough } from 'node:stream'
import { RequestContext, RouteTable } from '@pragmatic-tech-ai/pragmatic-app-host'
import { TenantApiEndpoint, type ITenantDirectory, type ITenantEmailDomains, type TenantEmailDomainsView, type TenantSession } from '../tenant-plane/index.js'
import { TenantTestSessions } from './tenant-test-sessions.js'

/**
 * Once the automation gate has buffered a service principal's body (to digest it and resolve its variant), the request
 * stream is spent: a handler must read the pre-read body through its RequestContext. These routes run with a request
 * stream that never ends, so a handler that read the raw stream would hang (the test then times out), and with a
 * pre-read body that must be what the handler acts on.
 */
class PreRead
{
    public static readonly TimeoutMs = 2000
    public static readonly EmailDomainsPath = '/tenant-api/settings/email-domains'
    public static readonly EnvironmentsPath = '/tenant-api/environments'
    public static readonly GrantsPath = '/tenant-api/environments/prod/admin/grants'
    public static readonly HiveTargetPath = '/tenant-api/hives/h1/target'
    public static readonly Tenant = 'acme'
    public static readonly Domain = 'acme-corp.test'
    public static readonly Session: TenantSession = { id: 's', tenantId: PreRead.Tenant, principalId: 'agent:coordinator', expiresAt: '2099-01-01T00:00:00Z', roles: ['admin'] }

    public readonly Saved: unknown[] = []
    public readonly Granted: unknown[] = []
    public readonly Adopted: unknown[] = []
    public readonly Directory = {
        GetTenant: () => undefined,
        GetHive: (id: string) => id === 'h1' ? { id: 'h1', tenantId: PreRead.Tenant } : undefined,
        ListHives: () => [],
    } as unknown as ITenantDirectory
    /** The tenant's one environment `prod`, whose grants the service records. */
    public readonly Service = {
        List: () => [{ name: 'prod', tenantId: PreRead.Tenant }],
        AdminGrantRole: async (name: string, mutation: unknown) => { this.Granted.push([name, mutation]) },
    }
    public readonly Rollout = { AdoptTarget: async (hive: string, version: string) => { this.Adopted.push([hive, version]) } }

    /** Runs `method path` with `body` pre-read (as the gate leaves it) over a request stream that never ends. */
    public async Run(method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }>
    {
        const domains: ITenantEmailDomains = {
            For: async () => this.View([]),
            Set: async (_tenant, list) => { this.Saved.push(list); return this.View(list as string[]) },
            Verify: async () => this.View([]),
        }
        const endpoint = new TenantApiEndpoint(this.Service as never, this.Directory, this.Rollout as never, {} as never, {} as never, domains)
        const table = new RouteTable()
        endpoint.Register(table)
        const match = table.Match(method, path)
        assert.ok(match.Route !== undefined, path)
        const req = Object.assign(new PassThrough(), { method, url: path, headers: { 'content-type': 'application/json' } }) as unknown as IncomingMessage
        let status = 0
        let text = ''
        const res = { writeHead: (s: number) => { status = s; return res }, setHeader: () => res, end: (b?: string) => { text = b ?? ''; return res }, headersSent: false } as unknown as ServerResponse
        const record = TenantTestSessions.Record(PreRead.Session)
        const ctx = new RequestContext(req, res, path, match.Params, new URLSearchParams(), record, '127.0.0.1', 1 << 20, Buffer.from(JSON.stringify(body)))
        let timer: NodeJS.Timeout | undefined
        const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('the handler read the spent request stream')), PreRead.TimeoutMs) })
        try
        {
            await Promise.race([match.Route.Definition.Handler(ctx), timeout])
        }
        finally
        {
            clearTimeout(timer)
        }
        return { status, body: text === '' ? undefined : JSON.parse(text) }
    }

    private View(domains: readonly string[]): TenantEmailDomainsView
    {
        return { emailDomains: [...domains], editable: true } as unknown as TenantEmailDomainsView
    }
}

describe('tenant API handlers read a pre-read (gate-buffered) body through the RequestContext', () =>
{
    it('PUT email-domains saves the pre-read domains', async () =>
    {
        const p = new PreRead()
        const reply = await p.Run('PUT', PreRead.EmailDomainsPath, { domains: [PreRead.Domain] })
        assert.equal(reply.status, 200)
        assert.deepEqual(p.Saved, [[PreRead.Domain]])
    })

    it('POST environments validates the pre-read body (400 for a bad template, without reading the stream)', async () =>
    {
        const reply = await new PreRead().Run('POST', PreRead.EnvironmentsPath, { name: 'dev1', template: 'nope', type: 'development' })
        assert.equal(reply.status, 400)
    })

    it('POST grants acts on the pre-read grant', async () =>
    {
        const p = new PreRead()
        const reply = await p.Run('POST', PreRead.GrantsPath, { subject: 'p', role: 'Viewer' })
        assert.equal(reply.status, 200)
        assert.deepEqual(p.Granted, [['prod', { subject: 'p', role: 'Viewer', resourceKind: undefined, resourcePath: undefined }]])
    })

    it('POST hive target adopts the pre-read version', async () =>
    {
        const p = new PreRead()
        await p.Run('POST', PreRead.HiveTargetPath, { version: '1.0.0' })
        assert.deepEqual(p.Adopted, [['h1', '1.0.0']])
    })
})
