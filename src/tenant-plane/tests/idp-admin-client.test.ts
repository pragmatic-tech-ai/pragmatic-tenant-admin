import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { IdpAdminClient, IdpAdminError, IdpRealmSource, IdpRoleMemberKind } from '../idp-admin-client.js'

/** A self-signed `localhost` certificate used both as the test IdP's server certificate and the CA the client trusts. */
class Fixtures
{
    public static readonly Cert = readFileSync(new URL('./fixtures/idp-localhost.crt', import.meta.url))
    public static readonly Key = readFileSync(new URL('./fixtures/idp-localhost.key', import.meta.url))
    public static readonly Host = 'localhost'
    public static readonly Loopback = '127.0.0.1'
    public static readonly AdminToken = 'admin-tok'
    public static readonly BearerPrefix = 'Bearer '
    public static readonly Realm = 'acme tenant'
    public static readonly RealmEncoded = 'acme%20tenant'
    public static readonly JsonType = 'application/json'
    public static readonly ContentTypeHeader = 'Content-Type'
    public static readonly Utf8 = 'utf8'
}

/** One captured request. */
interface Captured
{
    method: string
    url: string
    authorization?: string
    body: string
}

describe('IdpAdminClient source configuration', () =>
{
    let server: Server | undefined

    afterEach(() =>
    {
        server?.close()
        server = undefined
    })

    /** Starts a test IdP that captures the request and answers with `status` and `responseBody`; returns the client and the capture. */
    async function Reach(status: number, responseBody: string): Promise<{ client: IdpAdminClient; captured: Captured }>
    {
        const captured: Captured = { method: '', url: '', body: '' }
        server = createServer({ cert: Fixtures.Cert, key: Fixtures.Key }, (req: IncomingMessage, res: ServerResponse) =>
        {
            const chunks: Buffer[] = []
            req.on('data', (c: Buffer) => chunks.push(c))
            req.on('end', () =>
            {
                captured.method = req.method ?? ''
                captured.url = req.url ?? ''
                captured.authorization = req.headers.authorization
                captured.body = Buffer.concat(chunks).toString(Fixtures.Utf8)
                res.writeHead(status, { [Fixtures.ContentTypeHeader]: Fixtures.JsonType })
                res.end(responseBody)
            })
        })
        await new Promise<void>(resolve => server!.listen(0, Fixtures.Loopback, () => resolve()))
        const port = (server!.address() as AddressInfo).port
        const client = new IdpAdminClient({ baseUrl: `https://${Fixtures.Host}:${port}`, adminToken: Fixtures.AdminToken, ca: Fixtures.Cert })
        return { client, captured }
    }

    it('ConfigureSource puts the settings to the realm source path and returns the resulting source ids', async () =>
    {
        const { client, captured } = await Reach(200, JSON.stringify({ realmId: Fixtures.Realm, sources: ['local', 'pragmatic'] }))
        const settings = { issuer: 'https://login.example/realms/org', groupsClaim: 'groups' }
        const result = await client.ConfigureSource(Fixtures.Realm, IdpRealmSource.Pragmatic, settings)
        assert.equal(captured.method, 'PUT')
        assert.equal(captured.url, `/_admin/realms/${Fixtures.RealmEncoded}/sources/pragmatic`)
        assert.equal(captured.authorization, Fixtures.BearerPrefix + Fixtures.AdminToken)
        assert.deepEqual(JSON.parse(captured.body), settings)
        assert.equal(result.realmId, Fixtures.Realm)
        assert.deepEqual(result.sources, ['local', 'pragmatic'])
    })

    it('RemoveSource deletes the realm source path and returns the remaining source ids', async () =>
    {
        const { client, captured } = await Reach(200, JSON.stringify({ realmId: Fixtures.Realm, sources: ['local'] }))
        const result = await client.RemoveSource(Fixtures.Realm, IdpRealmSource.Pragmatic)
        assert.equal(captured.method, 'DELETE')
        assert.equal(captured.url, `/_admin/realms/${Fixtures.RealmEncoded}/sources/pragmatic`)
        assert.equal(captured.body, '')
        assert.deepEqual(result.sources, ['local'])
    })

    it('PutSecret puts the value to the realm secret path', async () =>
    {
        const { client, captured } = await Reach(200, '')
        await client.PutSecret(Fixtures.Realm, 'parent-client-secret', 'top-secret')
        assert.equal(captured.method, 'PUT')
        assert.equal(captured.url, `/_admin/realms/${Fixtures.RealmEncoded}/secrets/parent-client-secret`)
        assert.deepEqual(JSON.parse(captured.body), { value: 'top-secret' })
    })

    it('AddRoleMapping posts the role and member to the realm role-mappings path', async () =>
    {
        const { client, captured } = await Reach(200, JSON.stringify({ added: true }))
        await client.AddRoleMapping(Fixtures.Realm, { role: 'admin', member: { kind: IdpRoleMemberKind.SourceGroup, source: IdpRealmSource.Parent, value: 'org-operators' } })
        assert.equal(captured.method, 'POST')
        assert.equal(captured.url, `/_admin/realms/${Fixtures.RealmEncoded}/role-mappings`)
        assert.equal(captured.authorization, Fixtures.BearerPrefix + Fixtures.AdminToken)
        assert.deepEqual(JSON.parse(captured.body), { role: 'admin', member: { kind: 'source-group', source: 'parent', value: 'org-operators' } })
    })

    it('surfaces a file-configured realm as an IdpAdminError carrying the status and server code', async () =>
    {
        const { client } = await Reach(409, JSON.stringify({ error: 'realm_file_configured' }))
        await assert.rejects(
            client.ConfigureSource(Fixtures.Realm, IdpRealmSource.Pragmatic, {}),
            (err: unknown) => err instanceof IdpAdminError && err.Status === 409 && err.Code === 'realm_file_configured')
    })
})
