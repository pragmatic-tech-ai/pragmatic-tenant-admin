import { ObservableCollection } from '@pragmatic-tech-ai/mural/runtime'
import { OptionViewModel } from '@pragmatic-tech-ai/pragmatic-app-shell'
import { Observable } from '@pragmatic-tech-ai/todl-runtime'

// A lifetime edited as a whole number and a unit (minutes, hours or days), validated to a millisecond range. Ms is the
// value the policy document carries; IsValid is true only for a positive whole number whose milliseconds fall in range.
export class LifetimeInputViewModel extends Observable
{
    public static readonly Minutes = 'minutes'
    public static readonly Hours = 'hours'
    public static readonly Days = 'days'
    public static readonly ValueProperty = 'Value'
    public static readonly UnitProperty = 'Unit'
    private static readonly ValueTextProperty = 'ValueText'
    private static readonly SelectedUnitOptionProperty = 'SelectedUnitOption'
    private static readonly NoText = ''
    private static readonly MinuteMs = 60 * 1000
    private static readonly PerUnitMs: ReadonlyMap<string, number> = new Map([
        [LifetimeInputViewModel.Minutes, LifetimeInputViewModel.MinuteMs],
        [LifetimeInputViewModel.Hours, 60 * LifetimeInputViewModel.MinuteMs],
        [LifetimeInputViewModel.Days, 24 * 60 * LifetimeInputViewModel.MinuteMs],
    ])
    // Largest first, so SetMs prefers days, then hours, then minutes.
    private static readonly UnitsLargestFirst: readonly string[] = [LifetimeInputViewModel.Days, LifetimeInputViewModel.Hours, LifetimeInputViewModel.Minutes]

    private readonly units = new ObservableCollection<OptionViewModel<string>>()
    private value: number
    private unit: string

    public constructor(private readonly minMs: number, private readonly maxMs: number, value: number = 1, unit: string = LifetimeInputViewModel.Hours)
    {
        super()
        this.value = value
        this.unit = unit
        for (const each of [LifetimeInputViewModel.Minutes, LifetimeInputViewModel.Hours, LifetimeInputViewModel.Days])
        {
            this.units.Add(new OptionViewModel(each, each))
        }
    }

    // An input holding a millisecond lifetime (SetMs).
    public static FromMs(minMs: number, maxMs: number, ms: number): LifetimeInputViewModel
    {
        const input = new LifetimeInputViewModel(minMs, maxMs)
        input.SetMs(ms)
        return input
    }

    // Shows a millisecond lifetime in the largest unit it divides evenly into (minutes otherwise).
    public SetMs(ms: number): void
    {
        const L = LifetimeInputViewModel
        const unit = L.UnitsLargestFirst.find(candidate => ms % (L.PerUnitMs.get(candidate) as number) === 0) ?? L.Minutes
        this.Unit = unit
        this.Value = ms / (L.PerUnitMs.get(unit) as number)
    }

    public get Value(): number
    {
        return this.value
    }

    public set Value(next: number)
    {
        const old = this.value
        if (Object.is(old, next))
        {
            return
        }
        const oldText = this.ValueText
        this.value = next
        this.RaisePropertyChanged(LifetimeInputViewModel.ValueProperty, old, next)
        this.RaisePropertyChanged(LifetimeInputViewModel.ValueTextProperty, oldText, this.ValueText)
    }

    // The value as the text box edits it: a blank or non-numeric entry parses to NaN, which IsValid rejects.
    public get ValueText(): string
    {
        return Number.isNaN(this.value) ? LifetimeInputViewModel.NoText : String(this.value)
    }

    public set ValueText(text: string)
    {
        this.Value = text.trim() === LifetimeInputViewModel.NoText ? Number.NaN : Number(text)
    }

    public get Unit(): string
    {
        return this.unit
    }

    public set Unit(next: string)
    {
        const old = this.unit
        if (old === next)
        {
            return
        }
        const oldOption = this.SelectedUnitOption
        this.unit = next
        this.RaisePropertyChanged(LifetimeInputViewModel.UnitProperty, old, next)
        this.RaisePropertyChanged(LifetimeInputViewModel.SelectedUnitOptionProperty, oldOption, this.SelectedUnitOption)
    }

    public get Units(): ObservableCollection<OptionViewModel<string>>
    {
        return this.units
    }

    // The unit as an option, for the combo box.
    public get SelectedUnitOption(): OptionViewModel<string> | undefined
    {
        return this.units.ToArray().find(option => option.Value === this.unit)
    }

    public set SelectedUnitOption(value: OptionViewModel<string> | undefined)
    {
        if (value !== undefined)
        {
            this.Unit = value.Value
        }
    }

    public get Ms(): number
    {
        return this.value * (LifetimeInputViewModel.PerUnitMs.get(this.unit) ?? 0)
    }

    public get IsValid(): boolean
    {
        return Number.isInteger(this.value) && this.value > 0 && this.Ms >= this.minMs && this.Ms <= this.maxMs
    }
}
