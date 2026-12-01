import styled from '@emotion/styled';
import { memo, type Ref } from 'react';
import { accentGradient, colors, fonts, glass, radius } from '../../UI/theme';
import { Sparkline } from '../../UI/Sparkline';
import { layoutMetrics, qualityMetric, type StabilityLevel, type StabilityReport } from 'Graph';
import { formatMetricValue, formatNormalized, formatQuality, type MetricRecords } from '../Panel/MetricsPanel';

import type { SimStatus } from '../Simulation/protocol';

export type { SimStatus };

export interface SimStats {
    status: SimStatus;
    iteration: number;
    energy: number;
    stepSize: number;
    /** Consecutive stale iterations, and how many it takes to converge */
    stale: number;
    stalePatience: number;
    /** Algorithm-specific state, e.g. Monte Carlo progress */
    details: Readonly<Record<string, number | string>>;
    /** How well-behaved the dynamics are */
    stability: StabilityReport;
}

export interface SelectedNode {
    id: string;
    degree: number;
    x: number;
    y: number;
    /** The node's value for the current dynamic node coloring */
    signal?: { label: string; value: number };
    /** Set when the node is a compound node */
    group?: { label: string; leafCount: number; height: number };
}

const statusMeta: Record<SimStatus, { label: string; color: string }> = {
    idle: { label: 'Paused', color: colors.muted },
    running: { label: 'Running', color: colors.success },
    continuous: { label: 'Running ∞', color: colors.success },
    solving: { label: 'Solving', color: colors.accent },
    converged: { label: 'Converged', color: colors.accent2 },
    limit: { label: 'Max iterations', color: colors.warning },
    diverged: { label: 'Diverged', color: colors.danger },
};

const stabilityColor: Record<StabilityLevel, string> = {
    unknown: colors.faint,
    stable: colors.success,
    unsettled: colors.warning,
    unstable: colors.danger,
};

/** A traffic light: red, yellow, green, with the current level lit */
const Lights = styled.span<{ tone: string }>`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    text-transform: none;
    letter-spacing: 0;
    cursor: help;

    i {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.1);
        transition: background 200ms ease, box-shadow 200ms ease;
    }
    i.on {
        box-shadow: 0 0 7px currentColor;
    }
    span {
        /* Wide enough for the longest state ("oscillating"), so the dots stay put */
        width: 9.5ch;
        margin-left: 3px;
        overflow: hidden;
        text-overflow: ellipsis;
        font-size: 11px;
        font-weight: 600;
        color: ${(p) => p.tone};
    }
`;

const lightOrder: { level: StabilityLevel; color: string }[] = [
    { level: 'unstable', color: colors.danger },
    { level: 'unsettled', color: colors.warning },
    { level: 'stable', color: colors.success },
];

const num = (v: number, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '∞');

function StabilityLight({ report }: { report: StabilityReport }) {
    const tone = stabilityColor[report.level];
    const title =
        report.level === 'unknown'
            ? 'Stability: watching the first iterations'
            : [
                  `Stability: ${report.state} (${report.level})`,
                  `Energy oscillation ${num(report.oscillation)}: 0 is a steady descent, 1 back-and-forth going nowhere`,
                  `Energy trend ${num(report.trend)} decades per 100 iterations`,
                  report.swingRatio === null
                      ? 'Swing/traction: not available for this layout'
                      : `Swing/traction ${num(report.swingRatio)}: above 1, nodes reverse direction more than they progress`,
                  `Over the last ${report.window} iterations`,
              ].join('\n');
    return (
        <Lights tone={tone} title={title} aria-label={`Stability: ${report.level === 'unknown' ? 'not yet known' : report.state}`}>
            {lightOrder.map(({ level, color }) => (
                <i
                    key={level}
                    className={report.level === level ? 'on' : undefined}
                    style={report.level === level ? { background: color, color } : undefined}
                />
            ))}
            <span>{report.level === 'unknown' ? '—' : report.state}</span>
        </Lights>
    );
}

const Root = styled.div`
    ${glass}
    position: absolute;
    left: 16px;
    bottom: 16px;
    width: 300px;
    padding: 14px 16px 12px;
    z-index: 10;

    /* Make room for the dock, which moves under the HUD on narrow screens */
    @media (max-width: 1060px) {
        bottom: 92px;
    }
`;

const Top = styled.div`
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
`;

const Pill = styled.span<{ tone: string; pulse: boolean }>`
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 10px 4px 8px;
    border-radius: ${radius.pill};
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid ${colors.line};
    font-size: 12px;
    font-weight: 600;
    color: ${(p) => p.tone};

    &::before {
        content: '';
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: currentColor;
        box-shadow: 0 0 10px currentColor;
        animation: ${(p) => (p.pulse ? 'pulse 1.4s ease-in-out infinite' : 'none')};
    }

    @keyframes pulse {
        50% {
            opacity: 0.35;
        }
    }
`;

const Counts = styled.span`
    font-size: 11.5px;
    color: ${colors.faint};
    font-variant-numeric: tabular-nums;
`;

const Grid = styled.dl`
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 14px;
    margin: 0 0 12px;

    div {
        min-width: 0;
    }
    dt {
        font-size: 10.5px;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: ${colors.faint};
        margin-bottom: 2px;
    }
    dd {
        margin: 0;
        font-family: ${fonts.mono};
        font-size: 13.5px;
        font-variant-numeric: tabular-nums;
        color: ${colors.text};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
`;

const Quality = styled.section`
    margin: 0 0 12px;
    padding: 10px 12px 8px;
    border-radius: ${radius.md};
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid ${colors.line};

    header {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        margin-bottom: 7px;
    }
    h3 {
        margin: 0;
        font-size: 10.5px;
        font-weight: 500;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: ${colors.faint};
    }
    strong {
        font-family: ${fonts.mono};
        font-size: 22px;
        font-weight: 500;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
        color: ${colors.text};
    }
    p {
        margin: 6px 0 0;
        font-size: 11px;
        color: ${colors.faint};
    }
`;

const QualityMeter = styled.div<{ value: number; dim: boolean }>`
    position: relative;
    height: 6px;
    margin-bottom: 6px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;

    &::after {
        content: '';
        position: absolute;
        inset: 0;
        width: ${(p) => Math.max(0, Math.min(1, p.value)) * 100}%;
        border-radius: 3px;
        background: ${accentGradient};
        opacity: ${(p) => (p.dim ? 0.45 : 1)};
        transition: width 250ms ease;
    }
`;

/**
 * Label | stability light | value, each in a fixed slot so nothing shifts as
 * the state text or the energy reading changes length
 */
const ChartLabel = styled.div`
    display: grid;
    grid-template-columns: 1fr auto 7ch;
    align-items: center;
    white-space: nowrap;
    font-size: 10.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${colors.faint};
    margin-bottom: 4px;
`;

/** Right-aligned, equal-width digits: the reading changes without jiggling */
const EnergyValue = styled.span`
    text-align: right;
    font-variant-numeric: tabular-nums;
`;

const MetricRows = styled.dl`
    margin: 10px 0 0;
    padding-top: 10px;
    border-top: 1px solid ${colors.line};
    font-size: 12px;

    div {
        display: flex;
        justify-content: space-between;
        gap: 8px;
    }
    dt {
        color: ${colors.muted};
    }
    dd {
        margin: 0;
        font-family: ${fonts.mono};
        color: ${colors.text};
        font-variant-numeric: tabular-nums;
    }
    dd span {
        color: ${colors.faint};
    }
`;

/** Algorithm state in two columns, to keep the HUD short */
const DetailGrid = styled.dl`
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3px 14px;
    margin: 10px 0 12px;
    padding-top: 10px;
    border-top: 1px solid ${colors.line};
    font-size: 11.5px;

    div {
        display: flex;
        justify-content: space-between;
        gap: 6px;
        min-width: 0;
    }
    dt {
        flex-shrink: 0;
        color: ${colors.muted};
        white-space: nowrap;
    }
    dd {
        margin: 0;
        min-width: 0;
        font-family: ${fonts.mono};
        color: ${colors.text};
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
`;

const Selected = styled.div`
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid ${colors.line};
    font-size: 12px;
    color: ${colors.muted};
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 8px;

    strong {
        color: ${colors.text};
        font-family: ${fonts.mono};
        font-weight: 500;
    }
    .signal {
        flex-basis: 100%;
        display: flex;
        justify-content: space-between;
    }
`;

const formatSignal = (v: number) =>
    Number.isNaN(v) ? 'n/a' : v === 0 ? '0' : Math.abs(v) >= 1000 || Math.abs(v) < 0.001 ? v.toExponential(2) : v.toPrecision(4);

const formatEnergy = (e: number) => (e === 0 ? '0' : e < 1e-3 || e >= 1e5 ? e.toExponential(2) : e.toPrecision(4));

interface Props {
    stats: SimStats;
    history: number[];
    nodes: number;
    edges: number;
    selected: SelectedNode | null;
    metrics: MetricRecords;
    /** Whether metrics (and so the overall quality) update while running */
    metricsLive: boolean;
    /** The HUD's element, e.g. to keep other panels clear of it */
    ref?: Ref<HTMLDivElement>;
}

function StatsHudImpl({ stats, history, nodes, edges, selected, metrics, metricsLive, ref }: Props) {
    const computed = layoutMetrics.filter((m) => metrics[m.id]);
    // Results older than the newest one (e.g. left out of live updates) are dimmed
    const newest = Math.max(...computed.map((m) => metrics[m.id].iteration));

    const meta = statusMeta[stats.status];
    const active =
        stats.status === 'running' || stats.status === 'continuous' || stats.status === 'solving';
    const quality = metrics[qualityMetric.id];
    // Behind the newest metric result, e.g. a weight change not yet recomputed
    const qualityStale = quality !== undefined && quality.iteration < stats.iteration && !metricsLive;

    return (
        <Root aria-live="polite" ref={ref}>
            <Top>
                <Pill tone={meta.color} pulse={active}>{meta.label}</Pill>
                <Counts>
                    {nodes.toLocaleString()} nodes · {edges.toLocaleString()} edges
                </Counts>
            </Top>

            <Quality aria-label="Overall quality" title="Weighted average of the layout metrics, each scaled to 0–1. Weights and schedules are in the Metrics tab.">
                <header>
                    <h3>Overall quality</h3>
                    <strong>{quality ? formatQuality(quality.result.value) : '—'}</strong>
                </header>
                <QualityMeter value={quality?.result.value ?? 0} dim={qualityStale} />
                {quality && quality.history.length > 1 ? (
                    <Sparkline values={quality.history} width={244} height={24} label="Overall quality over time" />
                ) : (
                    <p>
                        {quality
                            ? 'Builds up a trend as metrics update.'
                            : metricsLive
                              ? 'Computed as the layout runs.'
                              : 'Turn on Compute while running in the Metrics tab, or compute it there.'}
                    </p>
                )}
            </Quality>

            <Grid>
                <div>
                    <dt>Iteration</dt>
                    <dd>{stats.iteration.toLocaleString()}</dd>
                </div>
                <div>
                    <dt>Energy</dt>
                    <dd title={String(stats.energy)}>{formatEnergy(stats.energy)}</dd>
                </div>
                <div>
                    <dt>Step size</dt>
                    <dd>{Number.isFinite(stats.stepSize) ? stats.stepSize.toPrecision(3) : '—'}</dd>
                </div>
                <div title="Consecutive iterations with little change in energy. The layout converges once this passes the patience.">
                    <dt>Stale</dt>
                    <dd>
                        {stats.stalePatience > 0 ? (
                            <>
                                {stats.stale}
                                <span style={{ color: colors.faint }}> / {stats.stalePatience}</span>
                            </>
                        ) : (
                            '—'
                        )}
                    </dd>
                </div>
            </Grid>

            {Object.keys(stats.details).length > 0 && (
                <DetailGrid aria-label="Algorithm state">
                    {Object.entries(stats.details).map(([label, value]) => (
                        <div key={label} title={label}>
                            <dt>{label}</dt>
                            <dd>{typeof value === 'number' ? formatMetricValue(value) : value}</dd>
                        </div>
                    ))}
                </DetailGrid>
            )}

            <ChartLabel>
                <span>log₁₀ energy</span>
                <StabilityLight report={stats.stability} />
                <EnergyValue>{history.length > 0 ? history[history.length - 1].toFixed(2) : '—'}</EnergyValue>
            </ChartLabel>
            <Sparkline
                values={history}
                width={268}
                height={46}
                label="Energy over time"
                // The plot turns yellow or red with the stability, where oscillation shows
                tone={stats.stability.level === 'unsettled' || stats.stability.level === 'unstable' ? stabilityColor[stats.stability.level] : undefined}
            />

            {computed.length > 0 && (
                <MetricRows aria-label="Layout metrics">
                    {computed.map((metric) => {
                        const { result, iteration } = metrics[metric.id];
                        const stale = iteration < newest;
                        return (
                            <div
                                key={metric.id}
                                title={`Computed at iteration ${iteration.toLocaleString()}`}
                                style={stale ? { opacity: 0.45 } : undefined}
                            >
                                <dt>{metric.name}</dt>
                                <dd>
                                    {formatMetricValue(result.value)}
                                    {result.normalized !== null && result.normalized !== result.value && (
                                        <span> · {formatNormalized(result.normalized)}</span>
                                    )}
                                </dd>
                            </div>
                        );
                    })}
                </MetricRows>
            )}

            {selected && (
                <Selected>
                    {selected.group ? (
                        <span>
                            Group <strong>{selected.group.label}</strong> · <strong>{selected.group.leafCount}</strong>{' '}
                            nodes{selected.group.height > 1 ? `, ${selected.group.height} levels` : ''}
                        </span>
                    ) : (
                        <span>
                            Node <strong>{selected.id}</strong>
                        </span>
                    )}
                    <span>
                        degree <strong>{selected.degree}</strong>
                    </span>
                    <span>
                        <strong>
                            {selected.x.toFixed(0)}, {selected.y.toFixed(0)}
                        </strong>
                    </span>
                    {selected.signal && (
                        <span className="signal">
                            {selected.signal.label}
                            <strong>{formatSignal(selected.signal.value)}</strong>
                        </span>
                    )}
                </Selected>
            )}
        </Root>
    );
}

export const StatsHud = memo(StatsHudImpl);
