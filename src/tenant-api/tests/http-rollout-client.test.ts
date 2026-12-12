import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HttpRolloutClient } from '../http-rollout-client.js'
import { FileBearer } from '../../tenant-plane/index.js'

class Names
{
    public static readonly TempPrefix = 'http-rollout-client-'
    public static readonly HiveId = 'acme-hive'
    public static readonly TenantId = 'acme'
    public static readonly TokenFileName = 'token'
    public static readonly Token = 'tok'
    public static readonly RotatedToken = 'tok-rotated'
    public static readonly LineBreak = '\n'
    public static readonly BearerPrefix = 'Bearer '
    public static readonly Loopback = '127.0.0.1'
    public static readonly AdoptablePath = '/agent/hives/acme-hive/adoptable'
    public static readonly EmptyArray = '[]'
    public static readonly JsonType = 'application/json'
    public static readonly ContentTypeHeader = 'Content-Type'
}

describe('HttpRolloutClient', () =>
{
    let server: Server | undefined

    afterEach(() =>
    {
        server?.close()
        server = undefined
    })

    async function Listen(onRequest: (req: IncomingMessage) => void): Promise<string>
    {
        server = createServer((req, res) =>
        {
            onRequest(req)
            res.writeHead(200, { [Names.ContentTypeHeader]: Names.JsonType })
            res.end(Names.EmptyArray)
        })
        await new Promise<void>(res => server!.listen(0, Names.Loopback, () => res()))
        return `http://${Names.Loopback}:${(server!.address() as AddressInfo).port}`
    }

    it('reads the bearer from a token file on every call, so a rotated token is presented', async () =>
    {
        const dir = mkdtempSync(join(tmpdir(), Names.TempPrefix))
        try
        {
            const file = join(dir, Names.TokenFileName)
            const seen: Array<string | undefined> = []
            const url = await Listen(req => { seen.push(req.headers.authorization) })
            const client = new HttpRolloutClient(url, new FileBearer(file), Names.HiveId)
            writeFileSync(file, Names.Token + Names.LineBreak)
            await client.ManifestsFor(Names.TenantId)
            writeFileSync(file, Names.RotatedToken)
            await client.ManifestsFor(Names.TenantId)
            assert.deepEqual(seen, [Names.BearerPrefix + Names.Token, Names.BearerPrefix + Names.RotatedToken])
        }
        finally
        {
            rmSync(dir, { recursive: true, force: true })
        }
    })
})
