import { ObservableCollection, RelayCommand } from '@pragmatic-tech-ai/mural/runtime'
import type { DialogService } from '@pragmatic-tech-ai/mural/framework/shell/services/dialog-service.js'
import { Observable } from '@pragmatic-tech-ai/todl-runtime'
import { AutomationPolicyRejected } from '../../tenant-api-client.js'
import type { AutomationPolicyDto } from '../../tenant-types.js'
import { AdminCapability } from '../../shell/admin-capability.js'
import { TenantPageViewModel } from '../../shell/tenant-page-view-model.js'
import type { TenantSessionService } from '../../shell/tenant-session-service.js'
import { UtcText } from '../../shell/utc-text.js'
import { AutomationActionRowViewModel } from './automation-action-row-view-model.js'
import { KillSwitchConfirmDialogViewModel } from './kill-switch-confirm-dialog-view-model.js'
import { LifetimeInputViewModel } from './lifetime-input-view-model.js'
import type { AutomationSectionService } from './automation-section-service.js'

// One area of the catalogue (the middle segment of the action ids), with its actions.
export class AutomationAreaGroupViewModel extends Observable
{
    private readonly rows = new ObservableCollection<AutomationActionRowViewModel>()

    public constructor(public readonly AreaLabel: string)
    {
        super()
    }

    public get Rows(): ObservableCollection<AutomationActionRowViewModel>
    {
        return this.rows
    }
}

// Automation: the kill switch, the action catalogue grouped by area (ceilings read-only; the `*` setting and the
// per-principal overrides editable, never above the ceiling) and the approval lifetimes.
// - The kill switch is an emergency control: it persists at once, against the policy as last loaded, so no unsaved edit
//   can block it. Turning it off is confirmed first.
// - Save sends the whole document (settings and lifetimes); it is disabled while a lifetime is out of range. A rejected
//   save lists every problem the console names; an accepted one reloads.
export class AutomationPageViewModel extends TenantPageViewModel
{
    public static readonly TicketMinMs = 5 * 60 * 1000
    public static readonly TicketMaxMs = 7 * 24 * 60 * 60 * 1000
    public static readonly PendingMinMs = 60 * 60 * 1000
    public static readonly PendingMaxMs = 30 * 24 * 60 * 60 * 1000
    private static readonly SchemaVersion = 1
    private static readonly DefaultTicketMs = 24 * 60 * 60 * 1000
    private static readonly DefaultPendingMs = 7 * 24 * 60 * 60 * 1000
    private static readonly StarPrincipal = '*'
    private static readonly EnabledProperty = 'Enabled'
    private static readonly EnabledLabelProperty = 'EnabledLabel'
    private static readonly ToggleLabelProperty = 'ToggleLabel'
    private static readonly FooterLabelProperty = 'FooterLabel'
    private static readonly ProblemsTextProperty = 'ProblemsText'
    private static readonly HasProblemsProperty = 'HasProblems'
    private static readonly OnLabel = 'On'
    private static readonly OffLabel = 'Off'
    private static readonly TurnOffLabel = 'Turn off'
    private static readonly TurnOnLabel = 'Turn on'
    private static readonly KillSwitchTitle = 'Turn automation off'
    private static readonly DialogsUnavailableMessage = 'Dialogs are not available yet. Try again once the page has finished loading.'
    private static readonly FooterTemplate = 'Last changed by {who} at {when}'
    private static readonly WhoToken = '{who}'
    private static readonly WhenToken = '{when}'
    private static readonly ProblemSeparator = '\n'
    private static readonly NoText = ''

    private readonly groups = new ObservableCollection<AutomationAreaGroupViewModel>()
    private readonly problems = new ObservableCollection<string>()
    private readonly saveCommand: RelayCommand
    private readonly toggleEnabledCommand: RelayCommand
    private readonly ticket = new LifetimeInputViewModel(AutomationPageViewModel.TicketMinMs, AutomationPageViewModel.TicketMaxMs)
    private readonly pending = new LifetimeInputViewModel(AutomationPageViewModel.PendingMinMs, AutomationPageViewModel.PendingMaxMs)
    private enabled = true
    private footerLabel = AutomationPageViewModel.NoText
    // The policy as last loaded (its settings and lifetimes valid): the kill switch persists against it.
    private loaded: AutomationPolicyDto = {
        schema: AutomationPageViewModel.SchemaVersion, enabled: true, settings: [],
        ticketLifetimeMs: AutomationPageViewModel.DefaultTicketMs, pendingLifetimeMs: AutomationPageViewModel.DefaultPendingMs,
    }

    public constructor(session: TenantSessionService, private readonly section: AutomationSectionService)
    {
        super(session)
        this.ticket.SetMs(AutomationPageViewModel.DefaultTicketMs)
        this.pending.SetMs(AutomationPageViewModel.DefaultPendingMs)
        this.saveCommand = this.MutatingCommand(AdminCapability.Settings, () => this.Save(), () => this.CanSave)
        this.toggleEnabledCommand = this.MutatingCommand(AdminCapability.Settings, () => this.ToggleEnabled())
        // Save follows the lifetimes' validity as they are edited.
        for (const input of [this.ticket, this.pending])
        {
            input.PropertyChanged(LifetimeInputViewModel.ValueProperty).subscribe(() => this.RaiseMutatingCommandsChanged())
            input.PropertyChanged(LifetimeInputViewModel.UnitProperty).subscribe(() => this.RaiseMutatingCommandsChanged())
        }
    }

    public get Groups(): ObservableCollection<AutomationAreaGroupViewModel>
    {
        return this.groups
    }

    public get Problems(): ObservableCollection<string>
    {
        return this.problems
    }

    // The rejected save's problems as one block for the view; '' when none.
    public get ProblemsText(): string
    {
        return this.problems.ToArray().join(AutomationPageViewModel.ProblemSeparator)
    }

    public get HasProblems(): boolean
    {
        return this.problems.Count > 0
    }

    public get Enabled(): boolean
    {
        return this.enabled
    }

    public get EnabledLabel(): string
    {
        return this.enabled ? AutomationPageViewModel.OnLabel : AutomationPageViewModel.OffLabel
    }

    // The kill-switch button's verb: turning it off is the guarded direction.
    public get ToggleLabel(): string
    {
        return this.enabled ? AutomationPageViewModel.TurnOffLabel : AutomationPageViewModel.TurnOnLabel
    }

    public get TicketLifetime(): LifetimeInputViewModel
    {
        return this.ticket
    }

    public get PendingLifetime(): LifetimeInputViewModel
    {
        return this.pending
    }

    public get FooterLabel(): string
    {
        return this.footerLabel
    }

    public get SaveCommand(): RelayCommand
    {
        return this.saveCommand
    }

    public get ToggleEnabledCommand(): RelayCommand
    {
        return this.toggleEnabledCommand
    }

    // Whether Save can run now: both lifetimes are in range.
    public get CanSave(): boolean
    {
        return this.ticket.IsValid && this.pending.IsValid
    }

    // A catalogued action's row, across the area groups.
    public Row(action: string): AutomationActionRowViewModel | undefined
    {
        for (const group of this.groups.ToArray())
        {
            const row = group.Rows.ToArray().find(r => r.Action === action)
            if (row !== undefined)
            {
                return row
            }
        }
        return undefined
    }

    protected override async LoadCore(): Promise<boolean>
    {
        const generation = this.LoadGeneration
        const actions = await this.Session.Client.AutomationActions()
        const policy = await this.Session.Client.AutomationPolicy()
        if (generation !== this.LoadGeneration)
        {
            return false
        }
        this.groups.Clear()
        const byArea = new Map<string, AutomationAreaGroupViewModel>()
        for (const action of [...actions].sort((a, b) => a.action.localeCompare(b.action)))
        {
            const row = new AutomationActionRowViewModel(action)
            let group = byArea.get(row.Area)
            if (group === undefined)
            {
                group = new AutomationAreaGroupViewModel(row.Area)
                byArea.set(row.Area, group)
                this.groups.Add(group)
            }
            group.Rows.Add(row)
        }
        this.loaded = policy
        this.Apply(policy)
        this.SetEnabled(policy.enabled)
        this.ticket.SetMs(policy.ticketLifetimeMs)
        this.pending.SetMs(policy.pendingLifetimeMs)
        this.SetFooter(policy)
        this.ClearProblems()
        return this.groups.Count > 0
    }

    private Apply(policy: AutomationPolicyDto): void
    {
        for (const setting of policy.settings)
        {
            const row = this.Row(setting.action)
            if (row === undefined)
            {
                continue
            }
            if (setting.principal === AutomationPageViewModel.StarPrincipal)
            {
                row.SetStar(setting.level)
            }
            else
            {
                row.AddOverride(setting.principal, setting.level)
            }
        }
    }

    // The kill switch persists at once against the last-loaded policy (only `enabled` changes), so an unsaved or
    // out-of-range edit never blocks it and is not sent with it; turning it off is confirmed first. Once saved, only the
    // policy is re-read: the unsaved edits stay on the page.
    private async ToggleEnabled(): Promise<void>
    {
        const next = !this.enabled
        if (!next)
        {
            const dialog = new KillSwitchConfirmDialogViewModel(this.Session, this.RequireDialogs())
            if (await dialog.Open(AutomationPageViewModel.KillSwitchTitle) !== true)
            {
                return
            }
        }
        const L = this.loaded
        if (await this.Persist(AutomationPageViewModel.Document(next, L.settings, L.ticketLifetimeMs, L.pendingLifetimeMs)))
        {
            this.SetEnabled(next)
            await this.ReloadPolicy()
        }
    }

    // Re-reads the saved policy only (the switch, the footer, what the kill switch persists against), never the rows or
    // the lifetime inputs, so the admin's unsaved edits stay on the page.
    private async ReloadPolicy(): Promise<void>
    {
        const policy = await this.Session.Client.AutomationPolicy()
        this.loaded = policy
        this.SetEnabled(policy.enabled)
        this.SetFooter(policy)
    }

    private async Save(): Promise<void>
    {
        if (await this.Persist(this.ToDocument()))
        {
            await this.Refresh()
        }
    }

    // Saves a document; false when the console rejected it (its problems are then listed). Other failures propagate.
    private async Persist(document: AutomationPolicyDto): Promise<boolean>
    {
        this.ClearProblems()
        try
        {
            await this.Session.Client.SaveAutomationPolicy(document)
            return true
        }
        catch (e)
        {
            if (e instanceof AutomationPolicyRejected)
            {
                for (const problem of e.Problems)
                {
                    this.problems.Add(problem)
                }
                this.RaiseProblems()
                return false
            }
            throw e
        }
    }

    private ClearProblems(): void
    {
        if (this.problems.Count === 0)
        {
            return
        }
        this.problems.Clear()
        this.RaiseProblems()
    }

    private RaiseProblems(): void
    {
        this.RaisePropertyChanged(AutomationPageViewModel.ProblemsTextProperty, undefined, this.ProblemsText)
        this.RaisePropertyChanged(AutomationPageViewModel.HasProblemsProperty, undefined, this.HasProblems)
    }

    private ToDocument(): AutomationPolicyDto
    {
        const settings = this.groups.ToArray().flatMap(group => group.Rows.ToArray().flatMap(row => [...row.Settings()]))
        return AutomationPageViewModel.Document(this.enabled, settings, this.ticket.Ms, this.pending.Ms)
    }

    // The policy document the console takes on PUT: every field of its schema. The console's parser is strict: the audit
    // fields must be present (null; the console stamps who and when itself), or the save is refused.
    private static Document(enabled: boolean, settings: AutomationPolicyDto['settings'], ticketLifetimeMs: number, pendingLifetimeMs: number): AutomationPolicyDto
    {
        return { schema: AutomationPageViewModel.SchemaVersion, enabled, settings, ticketLifetimeMs, pendingLifetimeMs, updatedBy: null, updatedAt: null }
    }

    private SetEnabled(next: boolean): void
    {
        const P = AutomationPageViewModel
        const old = this.enabled
        if (old === next)
        {
            return
        }
        const labels = [this.EnabledLabel, this.ToggleLabel] as const
        this.enabled = next
        this.RaisePropertyChanged(P.EnabledProperty, old, next)
        this.RaisePropertyChanged(P.EnabledLabelProperty, labels[0], this.EnabledLabel)
        this.RaisePropertyChanged(P.ToggleLabelProperty, labels[1], this.ToggleLabel)
    }

    private SetFooter(policy: AutomationPolicyDto): void
    {
        const P = AutomationPageViewModel
        const old = this.footerLabel
        const who = policy.updatedBy ?? undefined
        const when = policy.updatedAt ?? undefined
        this.footerLabel = who === undefined || when === undefined
            ? P.NoText
            : P.FooterTemplate.replace(P.WhoToken, this.Session.NameOf(who)).replace(P.WhenToken, UtcText.DateTime(when))
        if (old !== this.footerLabel)
        {
            this.RaisePropertyChanged(P.FooterLabelProperty, old, this.footerLabel)
        }
    }

    private RequireDialogs(): DialogService
    {
        const dialogs = this.section.Dialogs
        if (dialogs === undefined)
        {
            throw new Error(AutomationPageViewModel.DialogsUnavailableMessage)
        }
        return dialogs
    }
}
