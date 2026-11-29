import styled from '@emotion/styled';
import { layoutMetrics, type LayoutMetric, type MetricResult } from 'Graph';
import { colors, fonts, radius } from './theme';
import { Button, Hint, Section, Slider, Toggle } from './controls';
import { Sparkline } from './Sparkline';
import type { ParamSpec } from './params';

export interface MetricSettings {
    /** Recompute every metric periodically while the simulation runs */
    live: boolean;
    /** Iterations between live recomputations */
    interval: number;
    /** Metric ids left out of live updates (they can still be computed manually) */
    excluded: readonly string[];
}

/** Ids of the metrics that live updates should compute */
export const liveMetricIds = (settings: MetricSettings): string[] =>
    layoutMetrics.map((m) => m.id).filter((id) => !settings.excluded.includes(id));

export const defaultMetricSettings: MetricSettings = {
    live: false,
    interval: 25,
    excluded: [],
};

/** The latest result for a metric, plus its recent values */
export interface MetricRecord {
    result: MetricResult;
    /** Layout iteration the result was computed at */
    iteration: number;
    history: number[];
}

export type MetricRecords = Readonly<Record<string, MetricRecord>>;

const intervalSpec: ParamSpec = {
    label: 'Every N iterations',
    min: 1,
    max: 1000,
    step: 1,
    log: true,
    hint: 'How many physics iterations pass between live recomputations. Raise this for large graphs or expensive metrics.',
    format: (v) => v.toFixed(0),
};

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

export const formatMetricValue = (v: number) =>
    Number.isInteger(v) ? v.toLocaleString() : v.toPrecision(4);

export const formatNormalized = (v: number | null) =>
    v === null ? '—' : `${(v * 100).toPrecision(3)}%`;

function MetricCard({
    metric,
    record,
    included,
    onIncludedChange,
    onCompute,
}: {
    metric: LayoutMetric;
    record: MetricRecord | undefined;
    included: boolean;
    onIncludedChange: (included: boolean) => void;
    onCompute: () => void;
}) {
    return (
        <Card aria-label={metric.name}>
            <CardHeader>
                <h3 title={metric.description}>{metric.name}</h3>
                <Tag title="Time complexity">{metric.complexity}</Tag>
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
                hint="Leave expensive metrics out of live updates on large graphs. They can still be computed manually."
                checked={included}
                onChange={onIncludedChange}
            />

            <CardFooter>
                <span>
                    {record
                        ? `iter ${record.iteration.toLocaleString()} · ${record.result.elapsedMs.toFixed(1)} ms`
                        : 'Not computed yet'}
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
}

export function MetricsPanel({ settings, records, onSettingsChange, onCompute }: Props) {
    return (
        <>
            <Section
                title="Live updates"
                aside={settings.live ? `On · ${liveMetricIds(settings).length} of ${layoutMetrics.length}` : 'Off'}
            >
                <Toggle
                    label="Compute while running"
                    hint="Recompute every metric periodically while the simulation runs, and once more when it stops"
                    checked={settings.live}
                    onChange={(live) => onSettingsChange({ live })}
                />
                <Slider
                    spec={intervalSpec}
                    value={settings.interval}
                    defaultValue={defaultMetricSettings.interval}
                    disabled={!settings.live}
                    onChange={(interval) => onSettingsChange({ interval })}
                />
                <Hint>Each card shows how long its metric took, to help pick an interval.</Hint>
            </Section>

            <Section title="Layout quality" aside={`${layoutMetrics.length} metric${layoutMetrics.length === 1 ? '' : 's'}`}>
                {layoutMetrics.map((metric) => (
                    <MetricCard
                        key={metric.id}
                        metric={metric}
                        record={records[metric.id]}
                        included={!settings.excluded.includes(metric.id)}
                        onIncludedChange={(included) =>
                            onSettingsChange({
                                excluded: included
                                    ? settings.excluded.filter((id) => id !== metric.id)
                                    : [...settings.excluded, metric.id],
                            })
                        }
                        onCompute={() => onCompute(metric.id)}
                    />
                ))}
                {layoutMetrics.length > 1 && (
                    <Button type="button" style={{ width: '100%', marginBottom: 12 }} onClick={() => onCompute()}>
                        Compute all
                    </Button>
                )}
            </Section>
        </>
    );
}
