import { OptionViewModel } from '@pragmatic-tech-ai/pragmatic-app-shell'

// The automation levels as the portal names them (plain strings, mirroring C1's wire values), with the one ordering the
// console uses everywhere: None < Supervised < Autonomous. Builds the selector options a ceiling admits: the per-action
// `*` setting offers Default (= ceiling, which removes the setting) plus every level at or below the ceiling when there
// is more than one; a per-principal override offers the levels at or below the ceiling (an override is always explicit).
export class AutomationLevels
{
    public static readonly None = 'none'
    public static readonly Supervised = 'supervised'
    public static readonly Autonomous = 'autonomous'
    public static readonly DefaultValue = ''
    private static readonly DefaultLabel = 'Default (= ceiling)'
    private static readonly NoneLabel = 'None'
    private static readonly SupervisedLabel = 'Supervised'
    private static readonly AutonomousLabel = 'Autonomous'
    // Highest rank first, so option lists read Autonomous -> Supervised -> None.
    private static readonly Order: readonly string[] = [AutomationLevels.Autonomous, AutomationLevels.Supervised, AutomationLevels.None]
    private static readonly Labels: ReadonlyMap<string, string> = new Map([
        [AutomationLevels.None, AutomationLevels.NoneLabel],
        [AutomationLevels.Supervised, AutomationLevels.SupervisedLabel],
        [AutomationLevels.Autonomous, AutomationLevels.AutonomousLabel],
    ])

    public static Rank(level: string): number
    {
        return AutomationLevels.Order.length - 1 - AutomationLevels.Order.indexOf(level)
    }

    public static LabelOf(level: string): string
    {
        return AutomationLevels.Labels.get(level) ?? level
    }

    // The `*` setting options: Default always, plus every level at or below the ceiling when more than one exists (a lone
    // level equals Default, so a None ceiling offers Default only).
    public static SettingOptions(ceiling: string): readonly OptionViewModel<string>[]
    {
        const options = [new OptionViewModel(AutomationLevels.DefaultValue, AutomationLevels.DefaultLabel)]
        const levels = AutomationLevels.AtOrBelow(ceiling)
        if (levels.length > 1)
        {
            for (const level of levels)
            {
                options.push(new OptionViewModel(level, AutomationLevels.LabelOf(level)))
            }
        }
        return options
    }

    // The per-principal override options: every level at or below the ceiling, highest first.
    public static PrincipalLevelOptions(ceiling: string): readonly OptionViewModel<string>[]
    {
        return AutomationLevels.AtOrBelow(ceiling).map(level => new OptionViewModel(level, AutomationLevels.LabelOf(level)))
    }

    private static AtOrBelow(ceiling: string): readonly string[]
    {
        const ceilingRank = AutomationLevels.Rank(ceiling)
        return AutomationLevels.Order.filter(level => AutomationLevels.Rank(level) <= ceilingRank)
    }
}
