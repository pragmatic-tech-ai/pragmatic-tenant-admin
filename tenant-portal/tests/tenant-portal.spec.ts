import { test, expect, type Locator, type Page } from '@playwright/test'
import { TenantEventType } from '../src/tenant-types.js'
import { FakeTenantControlPlane } from './fake-tenant-control-plane.js'

// GATED: run via `npm run test:e2e` (playwright test); needs `npm run build`
// (dist/) and Playwright browsers. Not part of the default tsx --test unit run.
// Drives the Mural markup app against the fake tenant control plane.

// The app's visible text, as its .mu markup spells it.
class TenantText
{
    public static readonly OverviewSubtitle = 'Everything running in your hive, Example Hive, for the Example Tenant tenant.'
    public static readonly EnvironmentsSubtitle = 'Running workspaces in your hive. Each serves Capability Maps at its own address.'
    public static readonly ReleasesSubtitle = 'Versions Pragmatic has offered to your hive. Adopting is always your choice.'
    public static readonly CreateEnvironment = 'Create environment'
    public static readonly NameHelp = 'Lowercase letters, digits and hyphens.'
    public static readonly Cancel = 'Cancel'
    public static readonly Back = 'Back'
    public static readonly Stop = 'Stop'
    public static readonly HealthTab = 'Health & activity'
    public static readonly RightNow = 'Right now'
    public static readonly RolesTab = 'Roles & permissions'
    public static readonly AccessLevels = 'Access levels'
    public static readonly BasicUserRole = 'BasicUser · 0 direct'
    public static readonly UserGlyph = '◔'
    public static readonly BusinessUnitGlyph = '◑'
    public static readonly SaveButton = 'Save'
    public static readonly TokensTab = 'Tokens'
    public static readonly IssueToken = 'Issue token'
    public static readonly PrincipalPlaceholder = 'e.g. ci-bot'
    public static readonly ScopesPlaceholder = 'e.g. read write'
    public static readonly TokenIssued = 'API token issued'
    public static readonly Saved = "I've saved it"
    public static readonly Done = 'Done'
    public static readonly Adopt = 'Adopt...'
    public static readonly ChooseVersion = 'Choose a version'
    public static readonly LogOut = 'Log out'
    public static readonly ChangePassword = 'Change password'
    public static readonly SignIn = 'Sign in'
    public static readonly UnreachablePrefix = "Can't reach Tenant Admin: "
    public static readonly ServiceUnavailable = 503
    public static readonly ActivityOne = 'Activity (1)'
    public static readonly ActivityCreated = 'Environment gamma-env was created'
    public static readonly HiveDomainTab = 'Hive & domain'
    public static readonly HiveName = 'Production Hive'
    public static readonly Connected = 'Pragmatic is reachable from your hive.'
    public static readonly IssuedPrincipal = 'ci-bot'
    public static readonly IssuedScope = 'read'
    public static readonly CreatedEnvironment = 'gamma-env'
    public static readonly Favicon = '/favicon.ico'
    // Each rail section's page title (its H3), in RailEntry order.
    public static readonly SectionTitles: readonly string[] = [
        'Overview', 'Environments', 'Users & Access', 'Releases', 'Settings', 'Configuration', 'Connection status', 'Approvals',
        'Agent approvals', 'Automation',
    ]
    // Agent automation (Lane C3b).
    public static readonly AgentApprovalsSubtitle = 'Requests your agents queued for a supervised action in this console. Review each one, then approve or refuse it; an approved request runs once, when the agent sends it again.'
    public static readonly Approve = 'Approve'
    public static readonly Refuse = 'Refuse'
    public static readonly RefuseReasonPlaceholder = 'e.g. not during the release freeze'
    // The approval deep link and the pending badge (Lane F2).
    public static readonly ApprovalLinkPath = '/?approval=' + FakeTenantControlPlane.AgentApprovalId
    public static readonly UnknownApprovalLinkPath = '/?approval=no-such-approval'
    public static readonly PreviewCaption = 'Preview (secrets redacted)'
    public static readonly PreviewText = '{"name":"dev1","template":"dev-blank","type":"development"}'
    public static readonly OneAgentApproval = '1 agent approval'
    public static readonly AgentApprovalBadgeWord = 'agent approval'
    public static readonly NotFoundNotice = 'That agent request was not found. It may have been removed, or the link is incomplete.'
    public static readonly PendingQuery = '?status=pending'
    public static readonly NoQuery = ''
    public static readonly RefuseReason = 'not during the freeze'
    public static readonly ApprovedStatus = 'approved'
    public static readonly TurnOff = 'Turn off'
    public static readonly TurnOn = 'Turn on'
    public static readonly KillSwitchDialogStart = /^Turn automation off\?/
    public static readonly DefaultSetting = 'Default (= ceiling)'
    public static readonly NoneLevel = 'None'
    public static readonly NoneValue = 'none'
    public static readonly StarPrincipal = '*'
    public static readonly Post = 'POST'
    public static readonly Get = 'GET'
    public static readonly Put = 'PUT'
    public static readonly PathSeparator = '/'
    // Text a template shows only when a binding or a label formatter failed.
    public static readonly BrokenBinding = /undefined|\[object Object\]|NaN/
}

// The rail's entries, in the order app.mu lists the section modules.
enum RailEntry
{
    Overview,
    Environments,
    UsersAccess,
    Releases,
    Settings,
    Configuration,
    Connection,
    Approvals,
    AgentApprovals,
    Automation,
}

// Mural renders the app as SVG, except TextBoxes, which are native <input>s
// (typed into by their placeholder attribute); each control's hit rect sits
// over its text, so clicks are forced through it. The
// rail is icon-only (names are tooltips), so an entry is clicked at its
// position; every click then asserts the entry's page title, so a layout drift
// fails loudly.
class TenantSteps
{
    // The rail's geometry in CSS px at the default viewport (Mural's
    // ActivityBarRail: 48 wide, items 40 apart, the first centred at y=97).
    private static readonly RailCenterX = 24
    private static readonly RailFirstCenterY = 97
    private static readonly RailPitch = 40
    private static readonly InputByPlaceholder = 'input[placeholder="{placeholder}"]'
    private static readonly PlaceholderToken = '{placeholder}'
    // From a Checkbox's label back to the middle of the box before it.
    private static readonly BoxOffset = 16
    private static readonly NoLabelBox = 'no layout box for label: '

    public static Text(page: Page, text: string): Locator
    {
        return page.getByText(text, { exact: true })
    }

    // The first visible exact match (tooltips and offscreen copies excluded).
    public static Visible(page: Page, text: string): Locator
    {
        return TenantSteps.Text(page, text).filter({ visible: true }).first()
    }

    public static async Click(page: Page, text: string): Promise<void>
    {
        await TenantSteps.Visible(page, text).click({ force: true })
    }

    // Ticks the Checkbox laid out just before a label (the label itself is a
    // separate TextBlock, not part of the box's hit area).
    public static async ClickBoxBefore(page: Page, label: string): Promise<void>
    {
        const box = await TenantSteps.Visible(page, label).boundingBox()
        if (box === null)
        {
            throw new Error(TenantSteps.NoLabelBox + label)
        }
        await page.mouse.click(box.x - TenantSteps.BoxOffset, box.y + box.height / 2)
    }

    // TextBoxes are native inputs (UsesNativeInput): the placeholder is the
    // input's own attribute, so the field is found by it, then clicked and
    // typed into as a person would (fill() would bypass a box that cannot be
    // clicked, e.g. one under a dialog's hit-test-transparent container).
    public static async TypeInto(page: Page, placeholder: string, text: string): Promise<void>
    {
        const input = page.locator(TenantSteps.InputByPlaceholder.replace(TenantSteps.PlaceholderToken, placeholder)).last()
        await input.click()
        await page.keyboard.type(text)
        await expect(input).toHaveValue(text)
    }

    // Clicks the rail where `entry` sits in the full rail (whatever, if anything, is there now).
    public static async ClickRailSlot(page: Page, entry: RailEntry): Promise<void>
    {
        await page.mouse.click(TenantSteps.RailCenterX, TenantSteps.RailFirstCenterY + TenantSteps.RailPitch * entry)
    }

    public static async OpenSection(page: Page, entry: RailEntry): Promise<void>
    {
        await TenantSteps.ClickRailSlot(page, entry)
        await expect(TenantSteps.Visible(page, TenantText.SectionTitles[entry]!)).toBeVisible()
    }

    // Clicks the lowest visible exact match at its centre, as a person would (a dialog's button sits below the row's
    // button of the same name).
    public static async ClickLowest(page: Page, text: string): Promise<void>
    {
        const matches = TenantSteps.Text(page, text).filter({ visible: true })
        let lowest: { x: number; y: number; width: number; height: number } | null = null
        for (let i = 0; i < await matches.count(); i++)
        {
            const box = await matches.nth(i).boundingBox()
            if (box !== null && (lowest === null || box.y > lowest.y))
            {
                lowest = box
            }
        }
        if (lowest === null)
        {
            throw new Error(TenantSteps.NoLabelBox + text)
        }
        await page.mouse.click(lowest.x + lowest.width / 2, lowest.y + lowest.height / 2)
    }

    public static async Boot(page: Page, base: string): Promise<void>
    {
        await page.goto(base)
        await expect(TenantSteps.Text(page, TenantText.OverviewSubtitle)).toBeVisible()
    }

    public static async ExpectNoBrokenText(page: Page): Promise<void>
    {
        await expect(page.getByText(TenantText.BrokenBinding)).toHaveCount(0)
    }
}

test.describe('tenant admin portal', () =>
{
    let fake = new FakeTenantControlPlane()
    let base = ''

    test.beforeEach(async () =>
    {
        fake = new FakeTenantControlPlane()
        base = await fake.Start()
    })
    test.afterEach(async () =>
    {
        expect(fake.NotFound.filter(p => p !== TenantText.Favicon)).toEqual([])
        await fake.Stop()
    })

    test('boots into the Overview with the theme fonts served', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.EnvOneName)).toBeVisible()
        await expect(TenantSteps.Visible(page, TenantText.Connected)).toBeVisible()
        await expect.poll(() => fake.FontsServed.length).toBeGreaterThan(0)
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('every rail entry opens its section', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        for (const entry of [RailEntry.Environments, RailEntry.UsersAccess, RailEntry.Releases, RailEntry.Settings,
            RailEntry.Connection, RailEntry.AgentApprovals, RailEntry.Automation, RailEntry.Overview])
        {
            await TenantSteps.OpenSection(page, entry)
            await TenantSteps.ExpectNoBrokenText(page)
        }
        await TenantSteps.OpenSection(page, RailEntry.Settings)
        await TenantSteps.Click(page, TenantText.HiveDomainTab)
        await expect(TenantSteps.Visible(page, TenantText.HiveName)).toBeVisible()
    })

    test('Environments: a row opens the detail with its tabs, and Back returns to the list', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.Environments)
        await TenantSteps.Click(page, FakeTenantControlPlane.EnvOneName)
        await expect(TenantSteps.Visible(page, TenantText.Stop)).toBeVisible()
        await TenantSteps.Click(page, TenantText.HealthTab)
        await expect(TenantSteps.Visible(page, TenantText.RightNow)).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
        await TenantSteps.Click(page, TenantText.Back)
        await expect(TenantSteps.Visible(page, TenantText.EnvironmentsSubtitle)).toBeVisible()
        expect(fake.LifecycleCalls).toEqual([])
    })

    test('Environments: Create environment opens the dialog and Cancel closes it', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.Environments)
        await TenantSteps.Click(page, TenantText.CreateEnvironment)
        await expect(TenantSteps.Visible(page, TenantText.NameHelp)).toBeVisible()
        await TenantSteps.Click(page, TenantText.Cancel)
        await expect(TenantSteps.Text(page, TenantText.NameHelp).filter({ visible: true })).toHaveCount(0)
        expect(fake.CreatedEnvironments).toEqual([])
    })

    test('Users & Access: tabs show the security model and the tokens', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.UsersAccess)
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.UserEmail)).toBeVisible()
        await TenantSteps.Click(page, TenantText.RolesTab)
        await TenantSteps.Click(page, TenantText.BasicUserRole)
        await expect(TenantSteps.Visible(page, TenantText.AccessLevels)).toBeVisible()
        await TenantSteps.Click(page, TenantText.TokensTab)
        await expect(TenantSteps.Visible(page, 'ref-1')).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('Users & Access: a role override saved on a Runtime environment persists across a reload', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.UsersAccess)
        await TenantSteps.Click(page, TenantText.RolesTab)
        await TenantSteps.Click(page, TenantText.BasicUserRole)
        await expect(TenantSteps.Visible(page, TenantText.UserGlyph)).toBeVisible()
        await TenantSteps.Click(page, TenantText.UserGlyph)
        await expect(TenantSteps.Visible(page, TenantText.BusinessUnitGlyph)).toBeVisible()
        await TenantSteps.Click(page, TenantText.SaveButton)
        await expect.poll(() => fake.SecurityModel.roleOverrides.length).toBe(1)
        await page.reload()
        await expect(TenantSteps.Text(page, TenantText.OverviewSubtitle)).toBeVisible()
        await TenantSteps.OpenSection(page, RailEntry.UsersAccess)
        await TenantSteps.Click(page, TenantText.RolesTab)
        await TenantSteps.Click(page, TenantText.BasicUserRole)
        await expect(TenantSteps.Visible(page, TenantText.BusinessUnitGlyph)).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('Users & Access: an issued token is shown once and Done needs "I\'ve saved it"', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.UsersAccess)
        await TenantSteps.Click(page, TenantText.TokensTab)
        await TenantSteps.Click(page, TenantText.IssueToken)
        await TenantSteps.TypeInto(page, TenantText.PrincipalPlaceholder, TenantText.IssuedPrincipal)
        await TenantSteps.TypeInto(page, TenantText.ScopesPlaceholder, TenantText.IssuedScope)
        await TenantSteps.Text(page, TenantText.IssueToken).last().click({ force: true })
        await expect(TenantSteps.Visible(page, TenantText.TokenIssued)).toBeVisible()
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.IssuedTokenValue)).toBeVisible()
        // Done does nothing until the operator confirms saving the value.
        await TenantSteps.Click(page, TenantText.Done)
        await expect(TenantSteps.Visible(page, TenantText.TokenIssued)).toBeVisible()
        await TenantSteps.ClickBoxBefore(page, TenantText.Saved)
        await TenantSteps.Click(page, TenantText.Done)
        await expect(TenantSteps.Text(page, FakeTenantControlPlane.IssuedTokenValue).filter({ visible: true })).toHaveCount(0)
        await expect(TenantSteps.Visible(page, 'ref-2')).toBeVisible()
    })

    test('Releases: Adopt opens the adopt wizard', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.Releases)
        await expect(TenantSteps.Visible(page, TenantText.ReleasesSubtitle)).toBeVisible()
        await TenantSteps.Click(page, TenantText.Adopt)
        await expect(TenantSteps.Visible(page, TenantText.ChooseVersion)).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
        await TenantSteps.Click(page, TenantText.Cancel)
        await expect(TenantSteps.Visible(page, TenantText.ReleasesSubtitle)).toBeVisible()
        expect(fake.TargetCalls).toEqual([])
    })

    test('a tenant event is recorded in Activity', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await expect.poll(() => fake.EventSocketCount()).toBeGreaterThan(0)
        fake.PushEvent({ type: TenantEventType.EnvironmentCreated, environmentName: TenantText.CreatedEnvironment })
        await TenantSteps.Click(page, TenantText.ActivityOne)
        await expect(TenantSteps.Visible(page, TenantText.ActivityCreated)).toBeVisible()
    })

    test('a failed session probe shows the sign-in page with the reason; Sign in goes to the identity provider', async ({ page }) =>
    {
        fake.SessionFailureStatus = TenantText.ServiceUnavailable
        await page.goto(base)
        await expect(TenantSteps.Visible(page, TenantText.UnreachablePrefix + FakeTenantControlPlane.SessionFailureMessage)).toBeVisible()
        await TenantSteps.Click(page, TenantText.SignIn)
        await expect(page.getByText(FakeTenantControlPlane.IdpPageText)).toBeVisible()
        expect(fake.BeginLoginCalls).toBe(1)
    })

    test('the header offers no Change password (the credential belongs to the identity provider)', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await expect(TenantSteps.Text(page, TenantText.ChangePassword).filter({ visible: true })).toHaveCount(0)
        await expect(TenantSteps.Visible(page, TenantText.LogOut)).toBeVisible()
    })

    test('Log out posts to the server and lands on the identity provider', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.Click(page, TenantText.LogOut)
        await expect.poll(() => fake.LogoutCalls).toBe(1)
        await expect(page.getByText(FakeTenantControlPlane.IdpPageText)).toBeVisible()
        expect(fake.BeginLoginCalls).toBe(1)
    })
    test('Agent approvals: a tenant admin approves a pending agent request and it is resolved', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.AgentApprovals)
        await expect(TenantSteps.Visible(page, TenantText.AgentApprovalsSubtitle)).toBeVisible()
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.AgentApprovalAction)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.Approve)
        await expect(TenantSteps.Visible(page, TenantText.Cancel)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.Approve)
        await expect.poll(() => fake.AutomationCalls.find(c => c.method === TenantText.Post && c.path === FakeTenantControlPlane.AgentApprovalsPath + TenantText.PathSeparator + FakeTenantControlPlane.AgentApprovalId + FakeTenantControlPlane.ApproveSuffix)).toBeDefined()
        await expect(TenantSteps.Visible(page, TenantText.ApprovedStatus)).toBeVisible()
        await expect(TenantSteps.Text(page, TenantText.Approve).filter({ visible: true })).toHaveCount(0)
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('Agent approvals: a tenant admin refuses with a reason', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.AgentApprovals)
        await expect(TenantSteps.Visible(page, TenantText.Refuse)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.Refuse)
        await TenantSteps.TypeInto(page, TenantText.RefuseReasonPlaceholder, TenantText.RefuseReason)
        await TenantSteps.ClickLowest(page, TenantText.Refuse)
        await expect.poll(() => fake.AutomationCalls.find(c => c.method === TenantText.Post && c.path.endsWith(FakeTenantControlPlane.RefuseSuffix))?.body).toEqual({ reason: TenantText.RefuseReason })
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('Automation: lowering a setting saves it in the policy document', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.Automation)
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.AgentApprovalAction)).toBeVisible()
        await TenantSteps.Click(page, TenantText.DefaultSetting)
        await TenantSteps.ClickLowest(page, TenantText.NoneLevel)
        await TenantSteps.Click(page, TenantText.SaveButton)
        await expect.poll(() => (fake.AutomationCalls.filter(c => c.method === TenantText.Put && c.path === FakeTenantControlPlane.AutomationPolicyPath).pop()?.body as { settings?: unknown } | undefined)?.settings)
            .toEqual([{ action: FakeTenantControlPlane.AgentApprovalAction, principal: TenantText.StarPrincipal, level: TenantText.NoneValue }])
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('Automation: the kill switch turns off (confirmed) and back on, each persisted at once', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await TenantSteps.OpenSection(page, RailEntry.Automation)
        await expect(TenantSteps.Visible(page, TenantText.TurnOff)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.TurnOff)
        await expect(page.getByText(TenantText.KillSwitchDialogStart).filter({ visible: true }).first()).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.TurnOff)
        await expect.poll(() => (fake.AutomationCalls.filter(c => c.method === TenantText.Put).pop()?.body as { enabled?: boolean } | undefined)?.enabled).toBe(false)
        await expect(TenantSteps.Visible(page, TenantText.TurnOn)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.TurnOn)
        await expect.poll(() => (fake.AutomationCalls.filter(c => c.method === TenantText.Put).pop()?.body as { enabled?: boolean } | undefined)?.enabled).toBe(true)
        await expect(TenantSteps.Visible(page, TenantText.TurnOff)).toBeVisible()
        expect(fake.AutomationCalls.filter(c => c.method === TenantText.Put).length).toBe(2)
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('an approval link while signed out begins the sign-in with return=/?approval=<id>', async ({ page }) =>
    {
        fake.Authenticated = false
        await page.goto(base + TenantText.ApprovalLinkPath)
        await expect(page.getByText(FakeTenantControlPlane.IdpPageText)).toBeVisible()
        expect(fake.BeginLoginReturns).toEqual([TenantText.ApprovalLinkPath])
    })

    test('a plain visit while signed out begins the sign-in with no return', async ({ page }) =>
    {
        fake.Authenticated = false
        await page.goto(base)
        await expect(page.getByText(FakeTenantControlPlane.IdpPageText)).toBeVisible()
        expect(fake.BeginLoginReturns).toEqual([null])
    })

    test('an approval link opens the detail of that agent request for a tenant admin', async ({ page }) =>
    {
        await page.goto(base + TenantText.ApprovalLinkPath)
        await expect(TenantSteps.Visible(page, TenantText.PreviewCaption)).toBeVisible()
        await expect(TenantSteps.Visible(page, TenantText.PreviewText)).toBeVisible()
        expect(fake.AutomationCalls.some(c => c.method === TenantText.Get && c.path === FakeTenantControlPlane.AgentApprovalsPath + TenantText.PathSeparator + FakeTenantControlPlane.AgentApprovalId)).toBe(true)
        expect(new URL(page.url()).search).toBe(TenantText.NoQuery)
        await TenantSteps.Click(page, TenantText.Back)
        await expect(TenantSteps.Visible(page, TenantText.AgentApprovalsSubtitle)).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('an approval link to an unknown id lands on the agent approvals list saying it was not found', async ({ page }) =>
    {
        await page.goto(base + TenantText.UnknownApprovalLinkPath)
        await expect(TenantSteps.Visible(page, TenantText.NotFoundNotice)).toBeVisible()
        await expect(TenantSteps.Visible(page, TenantText.AgentApprovalsSubtitle)).toBeVisible()
        await expect(TenantSteps.Visible(page, FakeTenantControlPlane.AgentApprovalAction)).toBeVisible()
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('the header badge counts the pending agent approvals, opens them, and clears after approve', async ({ page }) =>
    {
        await TenantSteps.Boot(page, base)
        await expect(TenantSteps.Visible(page, TenantText.OneAgentApproval)).toBeVisible()
        expect(fake.AutomationCalls.some(c => c.method === TenantText.Get && c.path === FakeTenantControlPlane.AgentApprovalsPath && c.query === TenantText.PendingQuery)).toBe(true)
        await TenantSteps.Click(page, TenantText.OneAgentApproval)
        await expect(TenantSteps.Visible(page, TenantText.AgentApprovalsSubtitle)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.Approve)
        await expect(TenantSteps.Visible(page, TenantText.Cancel)).toBeVisible()
        await TenantSteps.ClickLowest(page, TenantText.Approve)
        await expect(TenantSteps.Visible(page, TenantText.ApprovedStatus)).toBeVisible()
        await expect(TenantSteps.Text(page, TenantText.OneAgentApproval).filter({ visible: true })).toHaveCount(0)
        await TenantSteps.ExpectNoBrokenText(page)
    })

    test('an environment admin given an approval link gets no detail, no badge and no automation call', async ({ page }) =>
    {
        fake.EnvironmentAdmin = true
        await page.goto(base + TenantText.ApprovalLinkPath)
        await expect(TenantSteps.Visible(page, TenantText.OverviewSubtitle)).toBeVisible()
        await expect(page.getByText(TenantText.AgentApprovalBadgeWord).filter({ visible: true })).toHaveCount(0)
        await expect(TenantSteps.Text(page, TenantText.PreviewCaption).filter({ visible: true })).toHaveCount(0)
        expect(fake.AutomationCalls).toEqual([])
    })

    test('an environment admin sees neither Agent approvals nor Automation, and never calls the automation surface', async ({ page }) =>
    {
        fake.EnvironmentAdmin = true
        await TenantSteps.Boot(page, base)
        await expect(TenantSteps.Text(page, TenantText.SectionTitles[RailEntry.AgentApprovals]!)).toHaveCount(0)
        await expect(TenantSteps.Text(page, TenantText.SectionTitles[RailEntry.Automation]!)).toHaveCount(0)
        // The rail ends at the platform's Approvals: the next two slots open nothing (the Overview stays).
        await TenantSteps.ClickRailSlot(page, RailEntry.AgentApprovals)
        await TenantSteps.ClickRailSlot(page, RailEntry.Automation)
        await expect(TenantSteps.Visible(page, TenantText.OverviewSubtitle)).toBeVisible()
        await expect(TenantSteps.Text(page, TenantText.AgentApprovalsSubtitle)).toHaveCount(0)
        expect(fake.AutomationCalls).toEqual([])
    })
})
