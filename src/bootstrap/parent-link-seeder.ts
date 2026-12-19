import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IdpAdminClient, IdpRealmSource, IdpRoleMemberKind, type IdpRealmSources, type IdpRoleMapping, type IdpSourceSettings, type IIdpService, type TenantRecord } from '../tenant-plane/index.js'
import { TenantRoles } from '../tenant-plane/tenant-auth/tenant-roles.js'
import { TimerSeedWait, type ISeedWait } from './initial-owner-seeder.js'

/** The parent link the provisioner minted for this tenant and delivered through the chart (mounted Secret). */
export interface ParentLink
{
    /** The org parent realm's OIDC issuer the tenant realm delegates human sign-in to. */
    issuer: string
    /** The broker client registered for this tenant at the parent. */
    clientId: string
    /** The broker client's secret (minted at the parent). */
    clientSecret: string
    /** The parent groups whose members get operator (`admin`) access to this tenant: the org-admin group (shared by every
     *  tenant of the org) and this tenant's own per-tenant admin group (two-tier). At least one. */
    groups: string[]
    /** The claim on the parent token that carries group names, when the parent does not use the default. */
    groupsClaim: string | undefined
    /** The PEM CA the parent's TLS chains to, delivered only for a throwaway parent of a test tenant: the sign-in service
     *  trusts it for this parent source only (the source's `caBundle` setting). Undefined for a parent on a public root. */
    ca: string | undefined
}

/** Whether a parent link is mounted for this tenant, and whether it is complete. */
enum ParentLinkState
{
    /** No parent link is mounted (an absent or empty directory): the tenant is local-only. */
    None,
    /** Some but not all required files are present: a configuration error, nothing is linked. */
    Partial,
    /** Every required file is present: the link is applied. */
    Present,
}

/** The realm calls the parent-link seeder makes (IdpAdminClient in the pod; a recorder in tests). */
export interface IParentRealm
{
    EnsureRealm(tenantId: string, displayName: string): Promise<void>
    PutSecret(tenantId: string, name: string, value: string): Promise<void>
    ConfigureSource(tenantId: string, source: IdpRealmSource, settings: IdpSourceSettings): Promise<IdpRealmSources>
    AddRoleMapping(tenantId: string, mapping: IdpRoleMapping): Promise<void>
}

/**
 * Wires a chart-installed engine's tenant realm to its org parent at enrolment, when the provisioner delivered a parent
 * link (the mounted `pragmatic-parent-link` Secret; a no-op when none, so a local-only / small-client tenant is left on
 * its break-glass and local accounts). It stores the broker secret, sets the realm's `parent` source live (so human
 * sign-in delegates to the org parent, local accounts coexisting), and maps each parent operator group to the tenant
 * `admin` role (two-tier: the org-admin group and this tenant's own per-tenant admin group). Every step is idempotent, so seeding again at each start never undoes a later change; retried in the
 * background until the sign-in service answers. The log names steps, never the issuer, the group or the secret.
 */
export class ParentLinkSeeder
{
    public static readonly IssuerFile = 'issuer'
    public static readonly ClientIdFile = 'client_id'
    public static readonly ClientSecretFile = 'client_secret'
    /** The operator groups file: one group path per line (the org-admin group and this tenant's per-tenant admin group). */
    public static readonly GroupsFile = 'groups'
    public static readonly GroupsClaimFile = 'groups_claim'
    /** The parent's private CA (PEM), delivered only for a throwaway parent; absent or empty for a parent on a public root. */
    public static readonly CaFile = 'ca.crt'
    private static readonly GroupSeparator = '\n'
    /** The realm secret the parent source's `clientSecret` reference resolves to (`secret:realm/parent`). */
    public static readonly SecretName = 'parent'
    public static readonly RetryMs = 5000
    private static readonly Utf8 = 'utf8'
    private static readonly SecretRef = 'secret:realm/' + ParentLinkSeeder.SecretName
    private static readonly IssuerSetting = 'issuer'
    private static readonly ClientIdSetting = 'clientId'
    private static readonly ClientSecretSetting = 'clientSecret'
    private static readonly GroupsClaimSetting = 'groupsClaim'
    private static readonly CaBundleSetting = 'caBundle'
    private static readonly SeededLine = '[parent] the tenant realm is linked to its org parent'
    private static readonly RetryPrefix = '[parent] linking the tenant realm to its parent failed, retrying: '
    private static readonly NothingLine = '[parent] no parent link is configured; the realm keeps local accounts only'
    private static readonly UnreadableLine = '[parent] the parent link is incomplete; nothing linked'

    private stopped = false

    public constructor(
        private readonly tenant: TenantRecord,
        private readonly directory: string,
        private readonly realm: () => Promise<IParentRealm>,
        private readonly log: (line: string) => void,
        private readonly wait: ISeedWait = new TimerSeedWait())
    {
    }

    /** The seeder over the console's injected sign-in service (its admin token and CA). */
    public static Over(idp: IIdpService, tenant: TenantRecord, directory: string, log: (line: string) => void): ParentLinkSeeder
    {
        return new ParentLinkSeeder(tenant, directory, async () => new IdpAdminClient(await idp.EnsureForTenant(tenant.id, tenant.displayName)), log)
    }

    /** Links once it can; resolves when linked, when there is nothing to link, when the link is incomplete, or when stopped. */
    public async Run(): Promise<void>
    {
        const S = ParentLinkSeeder
        const read = this.ReadLink()
        if (read.state === ParentLinkState.None)
        {
            this.log(S.NothingLine)
            return
        }
        if (read.state === ParentLinkState.Partial)
        {
            this.log(S.UnreadableLine)
            return
        }
        const link = read.link
        while (!this.stopped)
        {
            try
            {
                const realm = await this.realm()
                await realm.EnsureRealm(this.tenant.id, this.tenant.displayName)
                await realm.PutSecret(this.tenant.id, S.SecretName, link.clientSecret)
                await realm.ConfigureSource(this.tenant.id, IdpRealmSource.Parent, S.SettingsOf(link))
                // Each delivered group maps to `admin`: the org-admin group (members are admin on any of the org's tenants)
                // and this tenant's own per-tenant admin group (members are admin on this tenant only). Idempotent per group.
                for (const group of link.groups)
                {
                    await realm.AddRoleMapping(this.tenant.id, {
                        role: TenantRoles.Admin,
                        member: { kind: IdpRoleMemberKind.SourceGroup, source: IdpRealmSource.Parent, value: group },
                    })
                }
                this.log(S.SeededLine)
                return
            }
            catch (error)
            {
                this.log(S.RetryPrefix + (error instanceof Error ? error.name : typeof error))
                await this.wait.Wait(S.RetryMs)
            }
        }
    }

    public Stop(): void
    {
        this.stopped = true
    }

    private static SettingsOf(link: ParentLink): IdpSourceSettings
    {
        const S = ParentLinkSeeder
        const settings: Record<string, unknown> = {
            [S.IssuerSetting]: link.issuer,
            [S.ClientIdSetting]: link.clientId,
            [S.ClientSecretSetting]: S.SecretRef,
        }
        if (link.groupsClaim !== undefined)
        {
            settings[S.GroupsClaimSetting] = link.groupsClaim
        }
        if (link.ca !== undefined)
        {
            // Trusted besides the public roots, for this parent source only (never the realm's other sources or the process).
            // A certificate, not a secret: it rides the source settings inline, so the sign-in service (another pod) needs no mount.
            settings[S.CaBundleSetting] = link.ca
        }
        return settings
    }

    /** None when no required file is mounted, Partial when some are missing, Present with the link when all are read. */
    private ReadLink(): { state: ParentLinkState.None } | { state: ParentLinkState.Partial } | { state: ParentLinkState.Present; link: ParentLink }
    {
        const S = ParentLinkSeeder
        const issuer = this.ReadFile(S.IssuerFile)
        const clientId = this.ReadFile(S.ClientIdFile)
        const clientSecret = this.ReadFile(S.ClientSecretFile)
        const groupsRaw = this.ReadFile(S.GroupsFile)
        if (issuer === undefined && clientId === undefined && clientSecret === undefined && groupsRaw === undefined)
        {
            return { state: ParentLinkState.None }
        }
        // One group path per line; blanks dropped. A groups file present but empty of real entries is an incomplete link.
        const groups = groupsRaw === undefined ? [] : groupsRaw.split(S.GroupSeparator).map(line => line.trim()).filter(line => line.length > 0)
        if (issuer === undefined || clientId === undefined || clientSecret === undefined || groups.length === 0)
        {
            return { state: ParentLinkState.Partial }
        }
        return { state: ParentLinkState.Present, link: { issuer, clientId, clientSecret, groups, groupsClaim: this.ReadFile(S.GroupsClaimFile), ca: this.ReadFile(S.CaFile) } }
    }

    private ReadFile(name: string): string | undefined
    {
        const S = ParentLinkSeeder
        try
        {
            const value = readFileSync(join(this.directory, name), S.Utf8).trim()
            return value === '' ? undefined : value
        }
        catch
        {
            return undefined
        }
    }
}
