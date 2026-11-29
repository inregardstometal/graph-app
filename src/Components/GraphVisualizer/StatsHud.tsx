import styled from '@emotion/styled';
import { memo } from 'react';
import { colors, fonts, glass, radius } from './theme';
import { Sparkline } from './Sparkline';
import { layoutMetrics } from 'Graph';
import { formatMetricValue, formatNormalized, type MetricRecords } from './MetricsPanel';

export type SimStatus = 'idle' | 'running' | 'continuous' | 'solving' | 'converged' | 'limit';

export interface SimStats {
    status: SimStatus;
    iteration: number;
    energy: number;
    stepSize: number;
    /** Consecutive stale iterations, and how many it takes to converge */
    stale: number;
    stalePatience: number;
}

export interface SelectedNode {
    id: string;
    degree: number;
    x: number;
    y: number;
    /** The node's value for the current dynamic node coloring */
    signal?: { label: string; value: number };
}

const statusMeta: Record<SimStatus, { label: string; color: string }> = {
    idle: { label: 'Paused', color: colors.muted },
    running: { label: 'Running', color: colors.success },
    continuous: { label: 'Running ∞', color: colors.success },
    solving: { label: 'Solving', color: colors.accent },
    converged: { label: 'Converged', color: colors.accent2 },
    limit: { label: 'Max iterations', color: colors.warning },
};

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

const ChartLabel = styled.div`
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${colors.faint};
    margin-bottom: 4px;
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
}

function StatsHudImpl({ stats, history, nodes, edges, selected, metrics }: Props) {
    const computed = layoutMetrics.filter((m) => metrics[m.id]);
    // Results older than the newest one (e.g. left out of live updates) are dimmed
    const newest = Math.max(...computed.map((m) => metrics[m.id].iteration));

    const meta = statusMeta[stats.status];
    const active =
        stats.status === 'running' || stats.status === 'continuous' || stats.status === 'solving';

    return (
        <Root aria-live="polite">
            <Top>
                <Pill tone={meta.color} pulse={active}>{meta.label}</Pill>
                <Counts>
                    {nodes.toLocaleString()} nodes · {edges.toLocaleString()} edges
                </Counts>
            </Top>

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
                    <dd>{stats.stepSize.toPrecision(3)}</dd>
                </div>
                <div title="Consecutive iterations with little change in energy. The layout converges once this passes the patience.">
                    <dt>Stale</dt>
                    <dd>
                        {stats.stale}
                        <span style={{ color: colors.faint }}> / {stats.stalePatience}</span>
                    </dd>
                </div>
            </Grid>

            <ChartLabel>
                <span>log₁₀ energy</span>
                <span>{history.length > 0 ? history[history.length - 1].toFixed(2) : '—'}</span>
            </ChartLabel>
            <Sparkline values={history} width={268} height={46} label="Energy over time" />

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
                    <span>
                        Node <strong>{selected.id}</strong>
                    </span>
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
