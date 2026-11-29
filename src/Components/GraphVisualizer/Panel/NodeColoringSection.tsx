import styled from '@emotion/styled';
import { colors, fonts } from '../../UI/theme';
import { Hint, Section, Select } from '../../UI/controls';
import {
    coloringOption,
    coloringOptions,
    isDynamicColoring,
    priorityCostOptions,
    type NodeColoring,
    type PriorityCost,
} from '../Styling/nodeColoring';
import type { DisplayParams } from '../params';

export interface ScoreLegend {
    min: number;
    max: number;
    elapsedMs: number;
}

const Label = styled.label`
    display: block;
    font-size: 12.5px;
    color: ${colors.muted};
    margin-bottom: 6px;
`;

const Legend = styled.div`
    margin: 2px 0 14px;
`;

const Ramp = styled.div`
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, ${colors.heatCold}, ${colors.heatMid}, ${colors.heatHot});
    margin-bottom: 5px;
`;

const RampLabels = styled.div`
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: ${colors.muted};
`;

const RampMeta = styled.div`
    margin-top: 4px;
    font-family: ${fonts.mono};
    font-size: 10.5px;
    color: ${colors.faint};
`;

const formatRaw = (v: number) =>
    !Number.isFinite(v) ? '—' : v === 0 ? '0' : Math.abs(v) >= 1000 || Math.abs(v) < 0.01 ? v.toExponential(1) : v.toPrecision(3);

const groups = [...new Set(coloringOptions.map((o) => o.group))];

interface Props {
    display: DisplayParams;
    legend: ScoreLegend | null;
    onDisplayChange: (patch: Partial<DisplayParams>) => void;
}

export function NodeColoringSection({ display, legend, onDisplayChange }: Props) {
    const option = coloringOption(display.colorBy);
    const dynamic = isDynamicColoring(display.colorBy);

    return (
        <Section title="Node coloring" aside={dynamic ? 'live' : undefined}>
            <Label htmlFor="color-by">Color by</Label>
            <Select
                id="color-by"
                value={display.colorBy}
                onChange={(e) => onDisplayChange({ colorBy: e.target.value as NodeColoring })}
            >
                {groups.map((group) => (
                    <optgroup key={group} label={group}>
                        {coloringOptions
                            .filter((o) => o.group === group)
                            .map((o) => (
                                <option key={o.value} value={o.value}>
                                    {o.label}
                                </option>
                            ))}
                    </optgroup>
                ))}
            </Select>

            {display.colorBy === 'priority' && (
                <>
                    <Label htmlFor="priority-cost">Quality cost</Label>
                    <Select
                        id="priority-cost"
                        value={display.priorityCost}
                        onChange={(e) => onDisplayChange({ priorityCost: e.target.value as PriorityCost })}
                    >
                        {priorityCostOptions.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </Select>
                </>
            )}

            <Hint>{option.hint}</Hint>

            {dynamic && (
                <Legend aria-label="Color legend">
                    <Ramp />
                    <RampLabels>
                        <span>{option.cold}</span>
                        <span>{option.hot}</span>
                    </RampLabels>
                    <RampMeta title="Colors are percentile ranks, so the full ramp is always used. These are the raw values.">
                        {legend
                            ? `range ${formatRaw(legend.min)} – ${formatRaw(legend.max)} · ${legend.elapsedMs.toFixed(1)} ms`
                            : 'waiting for an iteration…'}
                    </RampMeta>
                </Legend>
            )}
        </Section>
    );
}
