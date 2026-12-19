import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { IdpRealmSource, IdpRoleMemberKind, type IdpRealmSources, type IdpRoleMapping, type IdpSourceSettings, type TenantRecord } from '../../tenant-plane/index.js'
import type { ISeedWait } from '../initial-owner-seeder.js'
import { ParentLinkSeeder, type IParentRealm } from '../parent-link-seeder.js'

interface ConfiguredSource
{
    tenantId: string
    source: IdpRealmSource
    settings: IdpSourceSettings
}

class FlakyParentRealm implements IParentRealm
{
    public readonly Realms: Array<[string, string]> = []
    public readonly Secrets: Array<[string, string, string]> = []
    public readonly Sources: ConfiguredSource[] = []
    public readonly Mappings: Array<[string, IdpRoleMapping]> = []

    public constructor(private failures: number)
    {
    }

    public async EnsureRealm(tenantId: string, displayName: string): Promise<void>
    {
        if (this.failures > 0)
        {
            this.failures--
            throw new TypeError('fetch failed')
        }
        this.Realms.push([tenantId, displayName])
    }

    public async PutSecret(tenantId: string, name: string, value: string): Promise<void>
    {
        this.Secrets.push([tenantId, name, value])
    }

    public async ConfigureSource(tenantId: string, source: IdpRealmSource, settings: IdpSourceSettings): Promise<IdpRealmSources>
    {
        this.Sources.push({ tenantId, source, settings })
        return { realmId: tenantId, sources: ['local', source] }
    }

    public async AddRoleMapping(tenantId: string, mapping: IdpRoleMapping): Promise<void>
    {
        this.Mappings.push([tenantId, mapping])
    }
}

class CountingWait implements ISeedWait
{
    public Waits = 0

    public async Wait(): Promise<void>
    {
        this.Waits++
    }
}

class ParentFixture
{
    public static readonly Tenant: TenantRecord = { id: 'acme', clientId: 'org-1', displayName: 'Acme', createdAt: '2026-12-18T00:00:00Z' }
    public static readonly Issuer = 'https://login.pragmatic-tech.ai/realms/org-1'
    public static readonly ClientId = 'acme-broker'
    public static readonly ClientSecret = 'broker-secret-should-not-surface'
    public static readonly Group = 'org-operators'
    public static readonly TenantGroup = 'tenant-admins/acme'

    public static async InTemp(files: Record<string, string>, body: (dir: string) => Promise<void>): Promise<void>
    {
        const dir = mkdtempSync(join(tmpdir(), 'parent-link-'))
        try
        {
            for (const [name, value] of Object.entries(files))
            {
                writeFileSync(join(dir, name), value)
            }
            await body(dir)
        }
        finally
        {
            rmSync(dir, { recursive: true, force: true })
        }
    }

    public static Complete(): Record<string, string>
    {
        const F = ParentFixture
        // Two-tier: the org-admin group and this tenant's per-tenant admin group, one per line (the `groups` secret file).
        return { issuer: F.Issuer + '\n', client_id: F.ClientId, client_secret: F.ClientSecret, groups: F.Group + '\n' + F.TenantGroup + '\n' }
    }
}

describe('ParentLinkSeeder', () =>
{
    const F = ParentFixture

    it('retries, then links the realm to its parent: stores the secret, sets the parent source, maps BOTH the org group and the per-tenant group to admin', async () =>
    {
        await F.InTemp(F.Complete(), async dir =>
        {
            const realm = new FlakyParentRealm(2)
            const wait = new CountingWait()
            const lines: string[] = []
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, line => lines.push(line), wait).Run()
            assert.equal(wait.Waits, 2)
            assert.deepEqual(realm.Realms, [['acme', 'Acme']])
            assert.deepEqual(realm.Secrets, [['acme', ParentLinkSeeder.SecretName, F.ClientSecret]])
            assert.deepEqual(realm.Sources, [{
                tenantId: 'acme',
                source: IdpRealmSource.Parent,
                settings: { issuer: F.Issuer, clientId: F.ClientId, clientSecret: 'secret:realm/' + ParentLinkSeeder.SecretName },
            }])
            assert.deepEqual(realm.Mappings, [
                ['acme', { role: 'admin', member: { kind: IdpRoleMemberKind.SourceGroup, source: IdpRealmSource.Parent, value: F.Group } }],
                ['acme', { role: 'admin', member: { kind: IdpRoleMemberKind.SourceGroup, source: IdpRealmSource.Parent, value: F.TenantGroup } }],
            ])
            assert.match(lines.at(-1) ?? '', /linked/)
        })
    })

    it('never leaks the issuer, the group or the broker secret to the log', async () =>
    {
        await F.InTemp(F.Complete(), async dir =>
        {
            const realm = new FlakyParentRealm(1)
            const lines: string[] = []
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, line => lines.push(line), new CountingWait()).Run()
            assert.ok(lines.every(line => !line.includes(F.Issuer) && !line.includes(F.Group) && !line.includes(F.ClientSecret)))
        })
    })

    it('carries a non-default groups claim into the parent source settings when given', async () =>
    {
        await F.InTemp({ ...F.Complete(), groups_claim: 'roles' }, async dir =>
        {
            const realm = new FlakyParentRealm(0)
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, () => undefined, new CountingWait()).Run()
            assert.equal(realm.Sources[0]?.settings.groupsClaim, 'roles')
        })
    })

    it('hands the parent source the delivered private CA inline (a throwaway parent), and none when ca.crt is empty or absent', async () =>
    {
        const pem = '-----BEGIN CERTIFICATE-----\nMIIBTESTONLY\n-----END CERTIFICATE-----\n'
        await F.InTemp({ ...F.Complete(), 'ca.crt': pem }, async dir =>
        {
            const realm = new FlakyParentRealm(0)
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, () => undefined, new CountingWait()).Run()
            assert.equal(realm.Sources[0]?.settings.caBundle, pem.trim())
        })
        for (const files of [F.Complete(), { ...F.Complete(), 'ca.crt': '\n' }])
        {
            await F.InTemp(files, async dir =>
            {
                const realm = new FlakyParentRealm(0)
                await new ParentLinkSeeder(F.Tenant, dir, async () => realm, () => undefined, new CountingWait()).Run()
                assert.equal(Object.hasOwn(realm.Sources[0]?.settings ?? {}, 'caBundle'), false)
            })
        }
    })

    it('does nothing when no parent link is mounted (a local-only tenant)', async () =>
    {
        await F.InTemp({}, async dir =>
        {
            const realm = new FlakyParentRealm(0)
            const lines: string[] = []
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, line => lines.push(line), new CountingWait()).Run()
            assert.deepEqual(realm.Realms, [])
            assert.deepEqual(realm.Sources, [])
            assert.deepEqual(realm.Mappings, [])
            assert.match(lines[0] ?? '', /no parent link/)
        })
    })

    it('links nothing when the parent link is incomplete (a partial mount is a configuration error, not a local-only tenant)', async () =>
    {
        const { groups, ...partial } = F.Complete()
        void groups
        await F.InTemp(partial, async dir =>
        {
            const realm = new FlakyParentRealm(0)
            const lines: string[] = []
            await new ParentLinkSeeder(F.Tenant, dir, async () => realm, line => lines.push(line), new CountingWait()).Run()
            assert.deepEqual(realm.Realms, [])
            assert.deepEqual(realm.Sources, [])
            assert.match(lines[0] ?? '', /incomplete/)
        })
    })
})
