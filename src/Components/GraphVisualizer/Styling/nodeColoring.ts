import {
    EdgeCrossingsMetric,
    EdgeLengthVariationMetric,
    NeighbourhoodPreservationMetric,
    StressMetric,
    kickPriority,
    percentileRanks,
    type IterativeLayout,
    type MetricInput,
    type NodeForceSignals,
    type NodeLayoutMetric,
} from 'Graph';

export type PriorityCost = 'localStress' | 'crossings' | 'edgeLength' | 'preservation';

export type NodeColoring =
    | 'degree'
    | 'none'
    | 'force'
    | 'traction'
    | 'swing'
    | 'balance'
    | 'squeeze'
    | PriorityCost
    | 'priority';

/** Per-node metrics used for coloring and as kick priority costs */
const nodeMetrics: Record<PriorityCost, NodeLayoutMetric> = {
    localStress: new StressMetric({ maxHops: 3 }),
    crossings: new EdgeCrossingsMetric(),
    edgeLength: new EdgeLengthVariationMetric(),
    preservation: new NeighbourhoodPreservationMetric(),
};

type Source =
    | { kind: 'static' }
    | { kind: 'force'; signal: keyof NodeForceSignals }
    | { kind: 'squeeze' }
    | { kind: 'metric'; metric: PriorityCost }
    | { kind: 'priority' };

export interface ColoringOption {
    value: NodeColoring;
    label: string;
    group: string;
    hint: string;
    /** Legend labels for the cold and hot ends */
    cold: string;
    hot: string;
    source: Source;
}

export const coloringOptions: ColoringOption[] = [
    {
        value: 'degree',
        label: 'Degree',
        group: 'Structure',
        hint: 'Number of edges at each node.',
        cold: 'few',
        hot: 'many',
        source: { kind: 'static' },
    },
    {
        value: 'none',
        label: 'Single color',
        group: 'Structure',
        hint: 'All nodes the same color.',
        cold: '',
        hot: '',
        source: { kind: 'static' },
    },
    {
        value: 'force',
        label: 'Net force |F|',
        group: 'Motion',
        hint: 'Size of the net force on each node: each node’s share of the layout energy.',
        cold: 'settled',
        hot: 'strong push',
        source: { kind: 'force', signal: 'force' },
    },
    {
        value: 'traction',
        label: 'Traction',
        group: 'Motion',
        hint: '|F(t) + F(t−1)| / 2: a consistent push in one direction. High means the node is still travelling somewhere.',
        cold: 'still',
        hot: 'travelling',
        source: { kind: 'force', signal: 'traction' },
    },
    {
        value: 'swing',
        label: 'Swing',
        group: 'Motion',
        hint: '|F(t) − F(t−1)|: how much the force flips between iterations. High means the node is oscillating.',
        cold: 'steady',
        hot: 'oscillating',
        source: { kind: 'force', signal: 'swing' },
    },
    {
        value: 'balance',
        label: 'Force balance',
        group: 'Motion',
        hint: 'Net force ÷ total of all forces on the node. Low: forces cancel (relaxed or squeezed). High: pushed one way. Independent of scale.',
        cold: 'balanced',
        hot: 'one-sided',
        source: { kind: 'force', signal: 'balance' },
    },
    {
        value: 'squeeze',
        label: 'Squeeze (1 − balance)',
        group: 'Local quality',
        hint: 'How much the forces on a node cancel out: nodes caught between opposing forces. Costs nothing extra, and in tests on settled sparse graphs it located crossing tangles about as well as counting crossings directly.',
        cold: 'free',
        hot: 'squeezed',
        source: { kind: 'squeeze' },
    },
    {
        value: 'localStress',
        label: 'Local stress (≤3 hops)',
        group: 'Local quality',
        hint: 'How distorted each node’s 3-hop neighbourhood is: nearby nodes in the graph drawn far apart, or vice versa. Tends to highlight stretched outer branches rather than crossing tangles.',
        cold: 'faithful',
        hot: 'distorted',
        source: { kind: 'metric', metric: 'localStress' },
    },
    {
        value: 'crossings',
        label: 'Edge crossings',
        group: 'Local quality',
        hint: 'Number of crossings involving each node’s edges.',
        cold: 'none',
        hot: 'many',
        source: { kind: 'metric', metric: 'crossings' },
    },
    {
        value: 'edgeLength',
        label: 'Edge length deviation',
        group: 'Local quality',
        hint: 'How far each node’s edges are from the mean edge length.',
        cold: 'even',
        hot: 'uneven',
        source: { kind: 'metric', metric: 'edgeLength' },
    },
    {
        value: 'preservation',
        label: 'Neighbourhood preservation',
        group: 'Local quality',
        hint: 'Fraction of each node’s nearest nodes on screen that are graph neighbours. Hot means poorly preserved. Isolated nodes are grey.',
        cold: 'preserved',
        hot: 'scrambled',
        source: { kind: 'metric', metric: 'preservation' },
    },
    {
        value: 'priority',
        label: 'Kick priority',
        group: 'Targeting',
        hint: 'Settled (low traction) × poor local quality, smoothed over neighbours. Highlights stuck regions where a kick would help; nodes still moving score low. Crossings worked best as the cost in tests.',
        cold: 'leave',
        hot: 'kick here',
        source: { kind: 'priority' },
    },
];

export const priorityCostOptions: { value: PriorityCost; label: string }[] = [
    { value: 'crossings', label: 'Edge crossings' },
    { value: 'localStress', label: 'Local stress (≤3 hops)' },
    { value: 'edgeLength', label: 'Edge length deviation' },
    { value: 'preservation', label: 'Neighbourhood preservation' },
];

export const coloringOption = (value: NodeColoring) => coloringOptions.find((o) => o.value === value)!;

/** Whether a coloring changes as the layout runs, and needs refreshing */
export const isDynamicColoring = (value: NodeColoring) => coloringOption(value).source.kind !== 'static';

export interface NodeScores {
    /** Underlying values, e.g. stress per node (NaN where undefined) */
    raw: Float64Array;
    /** Heat in [0, 1] for coloring (0 cold, 1 hot), NaN where undefined */
    heat: Float64Array;
    min: number;
    max: number;
    elapsedMs: number;
}

/**
 * Compute per-node values for a dynamic coloring. Returns null for static
 * colorings (degree, single color).
 */
export function computeNodeScores(
    coloring: NodeColoring,
    priorityCost: PriorityCost,
    layout: IterativeLayout,
    input: MetricInput
): NodeScores | null {
    const { source } = coloringOption(coloring);
    const start = performance.now();
    let raw: Float64Array;
    // Whether high raw values are bad (or "moving"), i.e. should be hot
    let highIsHot = true;

    // Layouts without forces (spectral) have no motion signals: all undefined
    const signals = layout.nodeSignals;
    const undefinedForAll = () => new Float64Array(input.nodes.length).fill(NaN);

    switch (source.kind) {
        case 'static':
            return null;
        case 'force':
            raw = signals ? Float64Array.from(signals[source.signal]) : undefinedForAll();
            break;
        case 'squeeze':
            raw = signals ? signals.balance.map((b) => 1 - b) : undefinedForAll();
            break;
        case 'metric': {
            const metric = nodeMetrics[source.metric];
            raw = metric.evaluateNodes(input).values;
            highIsHot = metric.better === 'lower';
            break;
        }
        case 'priority': {
            const cost = nodeMetrics[priorityCost];
            if (!signals) {
                raw = undefinedForAll();
                break;
            }
            raw = kickPriority(input, {
                motion: signals.traction,
                cost: cost.evaluateNodes(input).values,
                costBetter: cost.better,
            });
            break;
        }
    }

    // Ties rank at their cold end, so e.g. many zero-crossing nodes stay cold
    const ranks = percentileRanks(raw, highIsHot ? 'min' : 'max');
    const heat = highIsHot ? ranks : ranks.map((r) => (Number.isNaN(r) ? NaN : 1 - r));

    let min = Infinity;
    let max = -Infinity;
    for (const v of raw) {
        if (Number.isNaN(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
    }

    return { raw, heat, min, max, elapsedMs: performance.now() - start };
}
