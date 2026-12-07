import type { IApprovalNotifier } from '@pragmatic-tech-ai/pragmatic-app-host'
import { ApprovalMailNotifier, RecipientList, SmtpMailSender, SmtpSettings, type IMailSender } from '@pragmatic-tech-ai/pragmatic-mail'
import { TenantAdminEnv } from './tenant-plane/index.js'

/**
 * The console's approval email (agentic identities Lane F): the SMTP settings group read from the environment, optional
 * as a group.
 *
 * - None set: off. Nothing is mailed; the portal's badge and Agent approvals page stay the signal.
 * - Some but not all of the required settings: a startup error naming the missing settings (never a value).
 * - All set: the shared SmtpSettings (the password read once from its secret file) and RecipientList; their refusals are
 *   startup errors, and none carries the password.
 *
 * Read by TenantAdminServer.ReadConfig, so a refused group takes the console's configuration-error path (a configuration
 * the console applied to itself is put back). Email is best effort: the host sends after the 202, never on its path.
 */
export class TenantAdminApprovalMail
{
    public static readonly OffLine = 'approval email: off (no SMTP settings)'
    private static readonly OnPrefix = 'approval email: on ('
    private static readonly Separator = ', '
    private static readonly RecipientsSuffix = ' recipients'
    private static readonly NoLinkNote = ', no approval link (no console host)'
    private static readonly OnSuffix = ')'
    private static readonly ErrorPrefix = 'approval email: '
    private static readonly MissingPrefix = 'approval email: the SMTP settings are set only in part; missing: '
    private static readonly EmptyString = ''
    private static readonly TitlePrefix = 'Pragmatic tenant console ('
    private static readonly TitleSuffix = ')'
    /** Every setting the group needs (the CA is optional). */
    private static readonly Required: readonly string[] = [
        TenantAdminEnv.SmtpHost, TenantAdminEnv.SmtpPort, TenantAdminEnv.SmtpTls, TenantAdminEnv.SmtpUser,
        TenantAdminEnv.SmtpPasswordFile, TenantAdminEnv.SmtpFrom, TenantAdminEnv.ApprovalNotifyTo,
    ]

    private constructor(
        /** The relay settings; undefined when the group is off. */
        public readonly Settings: SmtpSettings | undefined,
        /** The configured recipients; undefined when the group is off. */
        public readonly Recipients: RecipientList | undefined)
    {
        Object.freeze(this)
    }

    /** Off: no SMTP settings. */
    public static Off(): TenantAdminApprovalMail
    {
        return new TenantAdminApprovalMail(undefined, undefined)
    }

    /** Reads the group. Throws (naming settings, never the password) when it is partial or a value is refused. */
    public static FromEnv(env: NodeJS.ProcessEnv): TenantAdminApprovalMail
    {
        const M = TenantAdminApprovalMail
        const present = [...M.Required, TenantAdminEnv.SmtpCaFile].filter(name => M.ValueOf(env, name) !== undefined)
        if (present.length === 0)
        {
            return M.Off()
        }
        const missing = M.Required.filter(name => M.ValueOf(env, name) === undefined)
        if (missing.length > 0)
        {
            throw new Error(M.MissingPrefix + missing.join(M.Separator))
        }
        try
        {
            const settings = SmtpSettings.FromValues({
                Host: env[TenantAdminEnv.SmtpHost]!,
                Port: env[TenantAdminEnv.SmtpPort]!,
                Tls: env[TenantAdminEnv.SmtpTls]!,
                User: env[TenantAdminEnv.SmtpUser]!,
                PasswordFile: env[TenantAdminEnv.SmtpPasswordFile]!,
                From: env[TenantAdminEnv.SmtpFrom]!,
                CaFile: M.ValueOf(env, TenantAdminEnv.SmtpCaFile),
            })
            return new TenantAdminApprovalMail(settings, RecipientList.Parse(env[TenantAdminEnv.ApprovalNotifyTo]!))
        }
        catch (err)
        {
            // The shared classes' messages name the field (a recipient by position) and never the password.
            throw new Error(M.ErrorPrefix + (err instanceof Error ? err.message : String(err)))
        }
    }

    /** The mail console title: `Pragmatic tenant console (<tenant id>)`. */
    public static TitleOf(tenantId: string): string
    {
        return TenantAdminApprovalMail.TitlePrefix + tenantId + TenantAdminApprovalMail.TitleSuffix
    }

    public get Enabled(): boolean
    {
        return this.Settings !== undefined
    }

    /**
     * The approval notifier the gate is given: the shared ApprovalMailNotifier over `sender` (default: SMTP with these
     * settings), titled for the tenant; undefined when off.
     */
    public Notifier(tenantId: string, sender?: IMailSender): IApprovalNotifier | undefined
    {
        if (this.Settings === undefined || this.Recipients === undefined)
        {
            return undefined
        }
        return new ApprovalMailNotifier(sender ?? new SmtpMailSender(this.Settings), this.Recipients, TenantAdminApprovalMail.TitleOf(tenantId))
    }

    /**
     * The one startup line: off, or on with the relay (no user, no password) and the recipient count (no addresses),
     * noting when the mails carry no approval link (`linked` false: the console has no host to link to).
     */
    public StartupLine(linked: boolean): string
    {
        const M = TenantAdminApprovalMail
        if (this.Settings === undefined || this.Recipients === undefined)
        {
            return M.OffLine
        }
        return M.OnPrefix + this.Settings.toString() + M.Separator + String(this.Recipients.Addresses.length) + M.RecipientsSuffix
            + (linked ? M.EmptyString : M.NoLinkNote) + M.OnSuffix
    }

    private static ValueOf(env: NodeJS.ProcessEnv, name: string): string | undefined
    {
        const value = env[name]
        return value === undefined || value.trim() === TenantAdminApprovalMail.EmptyString ? undefined : value
    }
}
