import type { ActionProbe } from '@pragmatic-tech-ai/pragmatic-app-host'

/**
 * The role names an environment's grant API accepts (pragmatic-env-server `AdminEnums.Roles`, matched exactly and
 * case-sensitively there), split by what granting one hands over (agentic identities design §5.2, the staff-account
 * line): an ordinary coworker role (Editor, Viewer, Maker) is delegable under supervision; an Owner or Admin role is an
 * Owner/operator-level grant (Bucket 2), never automated. Ordinary is an explicit allow-list: nothing is ordinary by
 * default, so an unknown, mis-cased or engine-internal role (Developer), or no role at all, is neither and falls to the
 * route's most restrictive fallback.
 */
export class EnvironmentGrantRoles
{
    public static readonly Owner = 'Owner'
    public static readonly Admin = 'Admin'
    public static readonly Editor = 'Editor'
    public static readonly Viewer = 'Viewer'
    public static readonly Maker = 'Maker'
    /** The body field the grant and revoke routes name the role in. */
    public static readonly RoleField = 'role'
    public static readonly Ordinary: ReadonlySet<string> = new Set([EnvironmentGrantRoles.Editor, EnvironmentGrantRoles.Viewer, EnvironmentGrantRoles.Maker])
    public static readonly Privileged: ReadonlySet<string> = new Set([EnvironmentGrantRoles.Owner, EnvironmentGrantRoles.Admin])

    public static IsOrdinary(role: unknown): boolean
    {
        return typeof role === 'string' && EnvironmentGrantRoles.Ordinary.has(role)
    }

    public static IsPrivileged(role: unknown): boolean
    {
        return typeof role === 'string' && EnvironmentGrantRoles.Privileged.has(role)
    }

    /** The role a grant or revoke request names, as its (parsed) body carries it; undefined without a body. */
    public static RoleOf(probe: ActionProbe): unknown
    {
        return probe.Body?.[EnvironmentGrantRoles.RoleField]
    }
}
