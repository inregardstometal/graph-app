import styled from '@emotion/styled';
import { memo } from 'react';
import { colors, fonts, glass, radius } from './theme';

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

const Selected = styled.div`
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid ${colors.line};
    font-size: 12px;
    color: ${colors.muted};
    display: flex;
    justify-content: space-between;
    gap: 8px;

    strong {
        color: ${colors.text};
        font-family: ${fonts.mono};
        font-weight: 500;
    }
`;

const formatEnergy = (e: number) => (e === 0 ? '0' : e < 1e-3 || e >= 1e5 ? e.toExponential(2) : e.toPrecision(4));

/**
 * Line chart of log₁₀(energy) over recent frames
 */
function Sparkline({ values }: { values: number[] }) {
    const width = 268;
    const height = 46;

    if (values.length < 2) {
        return <svg width={width} height={height} aria-hidden="true" />;
    }

    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const span = max - min || 1;
    const points = values.map((v, i) => [
        (i / (values.length - 1)) * width,
        height - 3 - ((v - min) / span) * (height - 6),
    ]);
    const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    const [lastX, lastY] = points[points.length - 1];

    return (
        <svg width={width} height={height} aria-label="Energy over time">
            <defs>
                <linearGradient id="spark-stroke" x1="0" x2="1">
                    <stop offset="0%" stopColor={colors.accent} />
                    <stop offset="100%" stopColor={colors.accent2} />
                </linearGradient>
                <linearGradient id="spark-fill" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={colors.accent} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={colors.accent} stopOpacity={0} />
                </linearGradient>
            </defs>
            <path d={`${line}L${width},${height}L0,${height}Z`} fill="url(#spark-fill)" />
            <path d={line} fill="none" stroke="url(#spark-stroke)" strokeWidth={1.75} strokeLinejoin="round" />
            <circle cx={lastX} cy={lastY} r={3} fill={colors.accent2} />
        </svg>
    );
}

interface Props {
    stats: SimStats;
    history: number[];
    nodes: number;
    edges: number;
    selected: SelectedNode | null;
}

function StatsHudImpl({ stats, history, nodes, edges, selected }: Props) {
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
            <Sparkline values={history} />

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
                </Selected>
            )}
        </Root>
    );
}

export const StatsHud = memo(StatsHudImpl);
