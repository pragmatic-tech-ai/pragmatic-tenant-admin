import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApprovalNotice } from '@pragmatic-tech-ai/pragmatic-app-host'
import { ApprovalMailNotifier, type IMailSender, type MailMessage } from '@pragmatic-tech-ai/pragmatic-mail'
import { TenantAdminApprovalMail } from '../tenant-admin-approval-mail.js'
import { TenantAdminServer } from '../tenant-admin-server.js'
import { TenantAdminEnv } from '../tenant-plane/index.js'

/** Records every mail instead of sending it. */
class RecordingSender implements IMailSender
{
    public readonly Sent: MailMessage[] = []

    public Send(message: MailMessage): Promise<void>
    {
        this.Sent.push(message)
        return Promise.resolve()
    }
}

class MailFixture
{
    public static readonly Password = 'pw-SENTINEL-4711'
    public static readonly PasswordFileName = 'smtp-password'
    public static readonly TenantId = 'acme'
    public static readonly Title = 'Pragmatic tenant console (acme)'
    public static readonly Recipients = 'ops@acme.test, Owner@acme.test ops@acme.test'
    public static readonly TempPrefix = 'tenant-admin-approval-mail-'

    public readonly Root = mkdtempSync(join(tmpdir(), MailFixture.TempPrefix))
    public readonly PasswordFile = join(this.Root, MailFixture.PasswordFileName)

    public constructor()
    {
        writeFileSync(this.PasswordFile, MailFixture.Password + '\n')
    }

    /** Every setting of the group set (no CA). */
    public All(): NodeJS.ProcessEnv
    {
        return {
            [TenantAdminEnv.SmtpHost]: 'smtp.acme.test',
            [TenantAdminEnv.SmtpPort]: '587',
            [TenantAdminEnv.SmtpTls]: 'starttls',
            [TenantAdminEnv.SmtpUser]: 'mailer',
            [TenantAdminEnv.SmtpPasswordFile]: this.PasswordFile,
            [TenantAdminEnv.SmtpFrom]: 'Pragmatic <noreply@acme.test>',
            [TenantAdminEnv.ApprovalNotifyTo]: MailFixture.Recipients,
        }
    }

    /** The minimal settings ReadConfig requires, plus `extra`. */
    public static Base(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv
    {
        return { [TenantAdminEnv.DataRoot]: '/tmp/x', [TenantAdminEnv.Port]: '7100', [TenantAdminEnv.BaseDomain]: 'admin.example.com', ...extra }
    }

    public static Notice(link: string | undefined): ApprovalNotice
    {
        return new ApprovalNotice('apr-1', 'tenant.environment.create', 'coordinator', new Date('2026-12-07T10:00:00Z'), new Date('2026-12-14T10:00:00Z'), link, 'tenant')
    }

    public Dispose(): void
    {
        rmSync(this.Root, { recursive: true, force: true })
    }
}

describe('TenantAdminApprovalMail: the SMTP settings group (optional as a group)', () =>
{
    let f: MailFixture

    beforeEach(() => { f = new MailFixture() })
    afterEach(() => f.Dispose())

    it('none set: off, no notifier, and exactly the one startup line', () =>
    {
        const mail = TenantAdminApprovalMail.FromEnv({})
        assert.equal(mail.Enabled, false)
        assert.equal(mail.Notifier(MailFixture.TenantId, new RecordingSender()), undefined)
        assert.equal(mail.StartupLine(true), 'approval email: off (no SMTP settings)')
        assert.equal(mail.StartupLine(false), 'approval email: off (no SMTP settings)')
        assert.equal(TenantAdminApprovalMail.OffLine, 'approval email: off (no SMTP settings)')
    })

    it('an empty value counts as not set', () =>
    {
        const empty = Object.fromEntries(Object.keys(f.All()).map(k => [k, '']))
        assert.equal(TenantAdminApprovalMail.FromEnv(empty).Enabled, false)
    })

    it('partial (host set, password file missing): refuses, naming every missing setting and no value', () =>
    {
        const { [TenantAdminEnv.SmtpPasswordFile]: _file, ...partial } = f.All()
        assert.throws(() => TenantAdminApprovalMail.FromEnv(partial), (err: Error) =>
        {
            assert.match(err.message, new RegExp(TenantAdminEnv.SmtpPasswordFile))
            assert.doesNotMatch(err.message, new RegExp(TenantAdminEnv.SmtpHost + '|smtp\\.acme\\.test|mailer|' + MailFixture.Password))
            return true
        })
        assert.throws(() => TenantAdminApprovalMail.FromEnv({ [TenantAdminEnv.SmtpHost]: 'smtp.acme.test' }), (err: Error) =>
        {
            for (const name of [TenantAdminEnv.SmtpPort, TenantAdminEnv.SmtpTls, TenantAdminEnv.SmtpUser, TenantAdminEnv.SmtpPasswordFile, TenantAdminEnv.SmtpFrom, TenantAdminEnv.ApprovalNotifyTo])
            {
                assert.match(err.message, new RegExp(name), name)
            }
            return true
        })
    })

    it('only the optional CA set is still a partial group (the CA alone configures nothing)', () =>
    {
        assert.throws(() => TenantAdminApprovalMail.FromEnv({ [TenantAdminEnv.SmtpCaFile]: f.PasswordFile }), new RegExp(TenantAdminEnv.SmtpHost))
    })

    it('all set: on; the notifier is the shared ApprovalMailNotifier over the given sender, titled for the tenant', async () =>
    {
        const mail = TenantAdminApprovalMail.FromEnv(f.All())
        assert.equal(mail.Enabled, true)
        const sender = new RecordingSender()
        const notifier = mail.Notifier(MailFixture.TenantId, sender)
        assert.ok(notifier instanceof ApprovalMailNotifier)
        await notifier.Queued(MailFixture.Notice('https://console-acme.example.com/?approval=apr-1'))
        assert.equal(sender.Sent.length, 1)
        assert.deepEqual(sender.Sent[0].To, ['ops@acme.test', 'Owner@acme.test'], 'the configured recipients, duplicates collapsed')
        assert.equal(sender.Sent[0].Subject, 'Approval needed: tenant.environment.create')
        assert.match(sender.Sent[0].Text, /Pragmatic tenant console \(acme\)/)
        assert.match(sender.Sent[0].Text, /Open: https:\/\/console-acme\.example\.com\/\?approval=apr-1/)
        assert.equal(TenantAdminApprovalMail.TitleOf(MailFixture.TenantId), MailFixture.Title)
    })

    it('all set: the startup line says on, names the relay and the recipient count, never the password, user or addresses', () =>
    {
        const line = TenantAdminApprovalMail.FromEnv(f.All()).StartupLine(true)
        assert.match(line, /^approval email: on \(/)
        assert.match(line, /recipients\)$/)
        assert.doesNotMatch(line, /no approval link/)
        assert.match(line, /smtp\.acme\.test:587/)
        assert.match(line, /2 recipients/)
        for (const hidden of [MailFixture.Password, 'mailer', 'ops@acme.test', 'Owner@acme.test'])
        {
            assert.ok(!line.includes(hidden), hidden)
        }
    })

    it('on without a console host: the line says the mails carry no approval link', () =>
    {
        assert.match(TenantAdminApprovalMail.FromEnv(f.All()).StartupLine(false), /, no approval link \(no console host\)\)$/)
    })

    it('without a sender given, the notifier sends over SMTP (the shared SmtpMailSender)', () =>
    {
        assert.ok(TenantAdminApprovalMail.FromEnv(f.All()).Notifier(MailFixture.TenantId) instanceof ApprovalMailNotifier)
    })

    it('a bad value is a startup error that never carries the password', () =>
    {
        for (const [name, value] of [
            [TenantAdminEnv.SmtpTls, 'none'],
            [TenantAdminEnv.SmtpPort, '0'],
            [TenantAdminEnv.SmtpFrom, 'not an address'],
            [TenantAdminEnv.ApprovalNotifyTo, 'ops@acme.test, nope'],
            [TenantAdminEnv.SmtpPasswordFile, join(f.Root, 'missing')],
        ] as const)
        {
            assert.throws(() => TenantAdminApprovalMail.FromEnv({ ...f.All(), [name]: value }), (err: Error) =>
            {
                assert.match(err.message, /^approval email: /, name)
                assert.ok(!err.message.includes(MailFixture.Password), name)
                return true
            }, name)
        }
    })

    it('a malformed recipient is named by its position, not the list', () =>
    {
        assert.throws(() => TenantAdminApprovalMail.FromEnv({ ...f.All(), [TenantAdminEnv.ApprovalNotifyTo]: 'ops@acme.test, nope' }), (err: Error) =>
        {
            assert.match(err.message, /position 2/)
            assert.ok(!err.message.includes('ops@acme.test'))
            return true
        })
    })

    it('an empty password file refuses the start', () =>
    {
        const empty = join(f.Root, 'empty')
        writeFileSync(empty, '')
        assert.throws(() => TenantAdminApprovalMail.FromEnv({ ...f.All(), [TenantAdminEnv.SmtpPasswordFile]: empty }), /approval email: /)
    })

    it('an optional CA file is read with the rest', () =>
    {
        const ca = join(f.Root, 'ca.pem')
        writeFileSync(ca, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
        assert.equal(TenantAdminApprovalMail.FromEnv({ ...f.All(), [TenantAdminEnv.SmtpCaFile]: ca }).Enabled, true)
        assert.throws(() => TenantAdminApprovalMail.FromEnv({ ...f.All(), [TenantAdminEnv.SmtpCaFile]: join(f.Root, 'nope.pem') }), /approval email: /)
    })
})

describe('TenantAdminServer.ReadConfig reads the approval email group (the configuration-error path)', () =>
{
    let f: MailFixture

    beforeEach(() => { f = new MailFixture() })
    afterEach(() => f.Dispose())

    it('none set: approval email off', () =>
    {
        assert.equal(TenantAdminServer.ReadConfig(MailFixture.Base({})).approvalMail.Enabled, false)
    })

    it('all set: on', () =>
    {
        assert.equal(TenantAdminServer.ReadConfig(MailFixture.Base(f.All())).approvalMail.Enabled, true)
    })

    it('partial: ReadConfig refuses the start, naming the missing settings', () =>
    {
        const { [TenantAdminEnv.SmtpPasswordFile]: _file, ...partial } = f.All()
        assert.throws(() => TenantAdminServer.ReadConfig(MailFixture.Base(partial)), new RegExp(TenantAdminEnv.SmtpPasswordFile))
    })
})
