import { ObservableCollection, RelayCommand } from '@pragmatic-tech-ai/mural/runtime'
import { OptionViewModel } from '@pragmatic-tech-ai/pragmatic-app-shell'
import { Observable } from '@pragmatic-tech-ai/todl-runtime'
import type { AutomationActionDto, AutomationSettingDto } from '../../tenant-types.js'
import { AutomationLevels } from './automation-levels.js'

// One per-principal override of an action: a client id and the level it gets (always <= the action's ceiling). Remove
// takes it off the action.
export class PrincipalOverrideViewModel extends Observable
{
    private static readonly PrincipalProperty = 'Principal'
    private static readonly SelectedLevelProperty = 'SelectedLevel'
    private static readonly NoText = ''

    private readonly levelOptions = new ObservableCollection<OptionViewModel<string>>()
    private readonly removeCommand: RelayCommand
    private principal: string
    private selectedLevel: OptionViewModel<string> | undefined

    public constructor(ceiling: string, principal: string, level: string, remove: (override: PrincipalOverrideViewModel) => void)
    {
        super()
        this.principal = principal
        for (const option of AutomationLevels.PrincipalLevelOptions(ceiling))
        {
            this.levelOptions.Add(option)
        }
        this.selectedLevel = this.levelOptions.ToArray().find(o => o.Value === level) ?? this.levelOptions.Get(0)
        this.removeCommand = new RelayCommand(() => remove(this))
    }

    public get Principal(): string
    {
        return this.principal
    }

    public set Principal(value: string)
    {
        const old = this.principal
        if (old === value)
        {
            return
        }
        this.principal = value
        this.RaisePropertyChanged(PrincipalOverrideViewModel.PrincipalProperty, old, value)
    }

    public get LevelOptions(): ObservableCollection<OptionViewModel<string>>
    {
        return this.levelOptions
    }

    public get SelectedLevel(): OptionViewModel<string> | undefined
    {
        return this.selectedLevel
    }

    public set SelectedLevel(value: OptionViewModel<string> | undefined)
    {
        const old = this.selectedLevel
        if (old === value)
        {
            return
        }
        this.selectedLevel = value
        this.RaisePropertyChanged(PrincipalOverrideViewModel.SelectedLevelProperty, old, value)
    }

    public get Level(): string
    {
        return this.selectedLevel?.Value ?? AutomationLevels.None
    }

    public get RemoveCommand(): RelayCommand
    {
        return this.removeCommand
    }

    // The setting this override contributes, or undefined when its principal is blank.
    public ToSetting(action: string): AutomationSettingDto | undefined
    {
        const principal = this.principal.trim()
        return principal === PrincipalOverrideViewModel.NoText ? undefined : { action, principal, level: this.Level }
    }
}

// One catalogued action in the policy table: its id, method and pattern, its read-only ceiling, the `*` setting (as a
// selector offering Default plus the levels the ceiling admits) and a list of per-principal overrides (a principal is a
// service account id of the tenant's realm).
export class AutomationActionRowViewModel extends Observable
{
    private static readonly SelectedSettingProperty = 'SelectedSetting'
    private static readonly IsExpandedProperty = 'IsExpanded'
    private static readonly NewPrincipal = ''
    private static readonly CeilingPrefix = 'Ceiling: '
    private static readonly StarPrincipal = '*'
    private static readonly IdSeparator = '.'
    private static readonly AreaSegment = 1
    private static readonly Space = ' '

    private readonly settingOptions = new ObservableCollection<OptionViewModel<string>>()
    private readonly overrides = new ObservableCollection<PrincipalOverrideViewModel>()
    private readonly addOverrideCommand: RelayCommand
    private readonly toggleExpandCommand: RelayCommand
    private selectedSetting: OptionViewModel<string> | undefined
    private expanded = false

    public constructor(private readonly action: AutomationActionDto)
    {
        super()
        for (const option of AutomationLevels.SettingOptions(action.ceiling))
        {
            this.settingOptions.Add(option)
        }
        this.selectedSetting = this.settingOptions.Get(0)
        this.addOverrideCommand = new RelayCommand(() => this.AddOverride(AutomationActionRowViewModel.NewPrincipal, this.DefaultOverrideLevel))
        this.toggleExpandCommand = new RelayCommand(() => { this.IsExpanded = !this.expanded })
    }

    public get Action(): string
    {
        return this.action.action
    }

    public get Area(): string
    {
        const segments = this.action.action.split(AutomationActionRowViewModel.IdSeparator)
        return segments[AutomationActionRowViewModel.AreaSegment] ?? this.action.action
    }

    public get MethodPatternLabel(): string
    {
        return this.action.method + AutomationActionRowViewModel.Space + this.action.pattern
    }

    public get CeilingLabel(): string
    {
        return AutomationLevels.LabelOf(this.action.ceiling)
    }

    public get CeilingLineLabel(): string
    {
        return AutomationActionRowViewModel.CeilingPrefix + this.CeilingLabel
    }

    public get Ceiling(): string
    {
        return this.action.ceiling
    }

    public get SettingOptions(): ObservableCollection<OptionViewModel<string>>
    {
        return this.settingOptions
    }

    public get SelectedSetting(): OptionViewModel<string> | undefined
    {
        return this.selectedSetting
    }

    public set SelectedSetting(value: OptionViewModel<string> | undefined)
    {
        const old = this.selectedSetting
        if (old === value)
        {
            return
        }
        this.selectedSetting = value
        this.RaisePropertyChanged(AutomationActionRowViewModel.SelectedSettingProperty, old, value)
    }

    // The `*` setting level, or '' (Default, no setting).
    public get StarLevel(): string
    {
        return this.selectedSetting?.Value ?? AutomationLevels.DefaultValue
    }

    public get Overrides(): ObservableCollection<PrincipalOverrideViewModel>
    {
        return this.overrides
    }

    public get AddOverrideCommand(): RelayCommand
    {
        return this.addOverrideCommand
    }

    public get ToggleExpandCommand(): RelayCommand
    {
        return this.toggleExpandCommand
    }

    public get IsExpanded(): boolean
    {
        return this.expanded
    }

    public set IsExpanded(value: boolean)
    {
        const old = this.expanded
        if (old === value)
        {
            return
        }
        this.expanded = value
        this.RaisePropertyChanged(AutomationActionRowViewModel.IsExpandedProperty, old, value)
    }

    // Sets the `*` setting from a stored level ('' / Default when none).
    public SetStar(level: string): void
    {
        this.SelectedSetting = this.settingOptions.ToArray().find(o => o.Value === level) ?? this.settingOptions.Get(0)
    }

    public AddOverride(principal: string, level: string): PrincipalOverrideViewModel
    {
        const override = new PrincipalOverrideViewModel(this.action.ceiling, principal, level, o => { this.overrides.Remove(o) })
        this.overrides.Add(override)
        return override
    }

    // Every setting this row contributes to the saved document: the `*` setting when not Default, then its overrides.
    public Settings(): readonly AutomationSettingDto[]
    {
        const settings: AutomationSettingDto[] = []
        if (this.StarLevel !== AutomationLevels.DefaultValue)
        {
            settings.push({ action: this.Action, principal: AutomationActionRowViewModel.StarPrincipal, level: this.StarLevel })
        }
        for (const override of this.overrides.ToArray())
        {
            const setting = override.ToSetting(this.Action)
            if (setting !== undefined)
            {
                settings.push(setting)
            }
        }
        return settings
    }

    private get DefaultOverrideLevel(): string
    {
        const options = AutomationLevels.PrincipalLevelOptions(this.action.ceiling)
        return options.length === 0 ? AutomationLevels.None : (options[options.length - 1] as OptionViewModel<string>).Value
    }
}
