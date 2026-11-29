import styled from '@emotion/styled';
import { CompoundQualityMetric, layoutMetrics, qualityMetric, type LayoutMetric } from 'Graph';
import { colors, fonts, radius, accentGradient } from '../../UI/theme';
import { Button, Hint, Section, Segmented, Slider, Toggle, type ParamSpec } from '../../UI/controls';
import { Sparkline } from '../../UI/Sparkline';
import {
    MAX_INTERVAL,
    MIN_INTERVAL,
    allIntervals,
    baseInterval,
    defaultMetricSettings,
    defaultWeights,
    effectiveInterval,
    liveMetricIds,
    qualityFor,
    sharedInterval,
    withMode,
    type MetricSettings,
    type ScheduleMode,
} from './metricSchedule';

import type { MetricRecord, MetricRecords } from '../Simulation/protocol';

export type { MetricRecord, MetricRecords };

const iterations = (v: number) => `${v.toFixed(0)} it.`;

const exactnessSpec: ParamSpec = {
    label: 'Faster ⟷ more exact',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'Left: metrics update rarely and cost little. Right: they update often and track the layout closely. Expensive metrics always update less often than cheap ones.',
    format: (v) => `base ${iterations(baseInterval(v))}`,
};

const intervalSpec = (label: string, hint: string): ParamSpec => ({
    label,
    min: MIN_INTERVAL,
    max: MAX_INTERVAL,
    step: 1,
    log: true,
    hint,
    format: iterations,
});

const weightSpec: ParamSpec = {
    label: 'Weight in overall quality',
    min: 0,
    max: 5,
    step: 0.25,
    hint: 'How much this metric counts towards the overall quality. 0 leaves it out.',
    format: (v) => (v === 0 ? 'off' : `×${v}`),
};

const modeOptions: { value: ScheduleMode; label: string; hint: string }[] = [
    { value: 'basic', label: 'Basic', hint: 'One slider trades speed for exactness' },
    { value: 'advanced', label: 'Advanced', hint: 'Set each metric’s interval and weight' },
];

const Card = styled.article`
    padding: 14px;
    margin-bottom: 12px;
    border-radius: ${radius.md};
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid ${colors.line};
`;

const CardHeader = styled.header`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;

    h3 {
        margin: 0;
        font-size: 13px;
        font-weight: 600;
        cursor: help;
    }
`;

const Tag = styled.span`
    font-family: ${fonts.mono};
    font-size: 10.5px;
    padding: 2px 6px;
    border-radius: 6px;
    color: ${colors.muted};
    background: rgba(255, 255, 255, 0.06);
    white-space: nowrap;
`;

const Headline = styled.div`
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 2px;

    strong {
        font-family: ${fonts.mono};
        font-size: 24px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        letter-spacing: -0.02em;
    }
    span {
        font-size: 11.5px;
        color: ${colors.faint};
    }
`;

const Normalized = styled.div`
    font-size: 12px;
    color: ${colors.muted};
    margin-bottom: 10px;
`;

const Details = styled.dl`
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 3px 10px;
    margin: 0 0 10px;
    font-size: 11.5px;

    dt {
        color: ${colors.faint};
    }
    dd {
        margin: 0;
        font-family: ${fonts.mono};
        color: ${colors.text};
        text-align: right;
        font-variant-numeric: tabular-nums;
    }
`;

const CardFooter = styled.footer`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    font-size: 11px;
    color: ${colors.faint};

    button {
        padding: 6px 12px;
        font-size: 12px;
    }
`;

const Empty = styled.p`
    margin: 4px 0 8px;
    font-size: 12px;
    color: ${colors.faint};
`;

const Meter = styled.div<{ value: number }>`
    position: relative;
    height: 6px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;

    &::after {
        content: '';
        position: absolute;
        inset: 0;
        width: ${(p) => Math.max(0, Math.min(1, p.value)) * 100}%;
        background: ${accentGradient};
        border-radius: 3px;
        transition: width 200ms ease;
    }
`;

const Breakdown = styled.ul`
    list-style: none;
    margin: 12px 0 10px;
    padding: 0;
    display: grid;
    gap: 7px;
    font-size: 11.5px;

    li {
        display: grid;
        grid-template-columns: 1fr 58px 40px;
        align-items: center;
        gap: 8px;
        color: ${colors.muted};
    }
    li span:last-of-type {
        font-family: ${fonts.mono};
        text-align: right;
        color: ${colors.text};
    }
    li.missing {
        opacity: 0.45;
    }
    em {
        font-style: normal;
        color: ${colors.faint};
    }
`;

const Schedule = styled.dl`
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 3px 10px;
    margin: -4px 0 12px;
    font-size: 11.5px;

    dt {
        color: ${colors.faint};
    }
    dd {
        margin: 0;
        font-family: ${fonts.mono};
        text-align: right;
        color: ${colors.muted};
    }
`;

export const formatMetricValue = (v: number) =>
    Number.isInteger(v) ? v.toLocaleString() : v.toPrecision(4);

export const formatNormalized = (v: number | null) =>
    v === null ? '—' : `${(v * 100).toPrecision(3)}%`;

export const formatQuality = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : '—');

function QualityCard({ settings, records }: { settings: MetricSettings; records: MetricRecords }) {
    const quality = qualityFor(settings);
    const record = records[qualityMetric.id];
    const value = record?.result.value ?? NaN;

    return (
        <Card aria-label="Overall quality">
            <CardHeader>
                <h3 title={qualityMetric.description}>Overall quality</h3>
                <Tag title="Range">0 – 1</Tag>
            </CardHeader>
            <Headline>
                <strong>{formatQuality(value)}</strong>
                <span>higher is better</span>
            </Headline>
            <Meter value={Number.isFinite(value) ? value : 0} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={1} />

            <Breakdown aria-label="Quality breakdown">
                {quality.components.map((component) => {
                    const q = CompoundQualityMetric.componentQuality(component, records[component.metric.id]?.result);
                    const off = component.weight === 0;
                    return (
                        <li
                            key={component.metric.id}
                            className={q === null || off ? 'missing' : undefined}
                            title={`Scaled by ${component.scale.label}, from the ${component.source} figure`}
                        >
                            <span>
                                {component.metric.name} <em>{off ? 'off' : `×${component.weight}`}</em>
                            </span>
                            <Meter value={q ?? 0} />
                            <span>{q === null ? '—' : q.toFixed(2)}</span>
                        </li>
                    );
                })}
            </Breakdown>

            {record ? (
                <Sparkline values={record.history} width={234} height={36} label="Overall quality over time" />
            ) : (
                <Empty>
                    Weighted average of the metrics below, each scaled to 0–1. Updates whenever any of them is
                    computed.
                </Empty>
            )}
        </Card>
    );
}

function MetricCard({
    metric,
    record,
    settings,
    onSettingsChange,
    onCompute,
}: {
    metric: LayoutMetric;
    record: MetricRecord | undefined;
    settings: MetricSettings;
    onSettingsChange: (patch: Partial<MetricSettings>) => void;
    onCompute: () => void;
}) {
    const included = !settings.excluded.includes(metric.id);
    const interval = effectiveInterval(settings, metric);
    const advanced = settings.mode === 'advanced';

    return (
        <Card aria-label={metric.name}>
            <CardHeader>
                <h3 title={metric.description}>{metric.name}</h3>
                <Tag title={`Time complexity. Relative cost ${metric.relativeCost}.`}>{metric.complexity}</Tag>
            </CardHeader>

            {record ? (
                <>
                    <Headline>
                        <strong>{formatMetricValue(record.result.value)}</strong>
                        <span>{metric.better === 'lower' ? 'lower is better' : 'higher is better'}</span>
                    </Headline>
                    <Normalized title="Value scaled to [0, 1] for comparison across graphs">
                        Normalized: {formatNormalized(record.result.normalized)}
                    </Normalized>
                    <Details>
                        {Object.entries(record.result.details).map(([label, value]) => (
                            <div key={label} style={{ display: 'contents' }}>
                                <dt>{label}</dt>
                                <dd>{formatMetricValue(value)}</dd>
                            </div>
                        ))}
                    </Details>
                    <Sparkline values={record.history} width={234} height={36} label={`${metric.name} over time`} />
                </>
            ) : (
                <Empty>{metric.description}</Empty>
            )}

            <Toggle
                label="Include in live updates"
                hint="Leave expensive metrics out of live updates on large graphs. They can still be computed manually. Excluded metrics don't count towards the overall quality."
                checked={included}
                onChange={(on) =>
                    onSettingsChange({
                        excluded: on
                            ? settings.excluded.filter((id) => id !== metric.id)
                            : [...settings.excluded, metric.id],
                    })
                }
            />

            {advanced && (
                <>
                    <Slider
                        spec={intervalSpec('Every N iterations', 'Iterations between live updates of this metric.')}
                        value={interval}
                        disabled={!included}
                        onChange={(v) => onSettingsChange({ intervals: { ...settings.intervals, [metric.id]: v } })}
                    />
                    <Slider
                        spec={weightSpec}
                        value={settings.weights[metric.id] ?? 0}
                        defaultValue={defaultWeights[metric.id]}
                        disabled={!included}
                        onChange={(v) => onSettingsChange({ weights: { ...settings.weights, [metric.id]: v } })}
                    />
                </>
            )}

            <CardFooter>
                <span>
                    {record
                        ? `iter ${record.iteration.toLocaleString()} · ${record.result.elapsedMs.toFixed(1)} ms`
                        : 'Not computed yet'}
                    {included && settings.live && ` · every ${interval}`}
                </span>
                <Button type="button" onClick={onCompute}>
                    Compute
                </Button>
            </CardFooter>
        </Card>
    );
}

interface Props {
    settings: MetricSettings;
    records: MetricRecords;
    onSettingsChange: (patch: Partial<MetricSettings>) => void;
    /** Compute one metric by id, or all of them */
    onCompute: (id?: string) => void;
    /**
     * Which part to show: the overall quality and update schedule, the
     * individual metrics, or both
     */
    part?: 'summary' | 'metrics' | 'all';
}

export function MetricsPanel({ settings, records, onSettingsChange, onCompute, part = 'all' }: Props) {
    const shared = sharedInterval(settings);
    const live = liveMetricIds(settings);

    return (
        <>
            {part !== 'metrics' && (
                <>
                    <Section title="Overall quality" aside={formatQuality(records[qualityMetric.id]?.result.value ?? NaN)}>
                        <QualityCard settings={settings} records={records} />
                        <Button type="button" style={{ width: '100%', marginBottom: 12 }} onClick={() => onCompute()}>
                            Compute all
                        </Button>
                    </Section>

                    <Section
                        title="Live updates"
                        aside={settings.live ? `On · ${live.length} of ${layoutMetrics.length}` : 'Off'}
                    >
                        <Toggle
                            label="Compute while running"
                            hint="Recompute metrics on their schedules while the simulation runs, and all of them once more when it stops"
                            checked={settings.live}
                            onChange={(on) => onSettingsChange({ live: on })}
                        />
                        <Segmented
                            options={modeOptions}
                            value={settings.mode}
                            onChange={(mode) => onSettingsChange(withMode(settings, mode))}
                        />
                        <div style={{ height: 12 }} />

                        {settings.mode === 'basic' ? (
                            <>
                                <Slider
                                    spec={exactnessSpec}
                                    value={settings.exactness}
                                    defaultValue={defaultMetricSettings.exactness}
                                    onChange={(exactness) => onSettingsChange({ exactness })}
                                />
                                <Schedule aria-label="Resulting schedule">
                                    {layoutMetrics.map((m) => (
                                        <div key={m.id} style={{ display: 'contents' }}>
                                            <dt>{m.name}</dt>
                                            <dd style={settings.excluded.includes(m.id) ? { opacity: 0.4 } : undefined}>
                                                every {effectiveInterval(settings, m)}
                                            </dd>
                                        </div>
                                    ))}
                                </Schedule>
                                <Hint>Intervals scale with each metric’s cost, so slow metrics never run as often as fast ones.</Hint>
                            </>
                        ) : (
                            <>
                                <Slider
                                    spec={{
                                        ...intervalSpec(
                                            shared.mixed ? 'All metrics (mixed)' : 'All metrics',
                                            'Sets every metric’s interval at once. Fine-tune each one in its card below.'
                                        ),
                                        format: (v) => `${shared.mixed ? '~' : ''}${iterations(v)}`,
                                    }}
                                    value={shared.value}
                                    onChange={(v) => onSettingsChange({ intervals: allIntervals(v) })}
                                />
                                <Hint>Each card below has its own interval and its weight in the overall quality.</Hint>
                            </>
                        )}
                    </Section>
                </>
            )}

            {part !== 'summary' && (
                <Section title="Layout quality" aside={`${layoutMetrics.length} metrics`}>
                    {layoutMetrics.map((metric) => (
                        <MetricCard
                            key={metric.id}
                            metric={metric}
                            record={records[metric.id]}
                            settings={settings}
                            onSettingsChange={onSettingsChange}
                            onCompute={() => onCompute(metric.id)}
                        />
                    ))}
                </Section>
            )}
        </>
    );
}
