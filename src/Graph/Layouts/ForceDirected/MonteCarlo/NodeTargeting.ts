import type { NodeForceSignals } from '../../IterativeLayout';
import type { MetricInput } from '../../../Metrics/Core/MetricInput';
import type { NodeLayoutMetric } from '../../../Metrics/Core/LayoutMetric';
import { kickPriority, percentileRanks, smoothOverGraph } from '../../../Targeting/NodeSignals';

/** What a targeting strategy can look at when choosing where to kick */
export interface TargetingContext {
    readonly input: MetricInput;
    /** Force signals at the current (settled) positions */
    readonly signals: Readonly<NodeForceSignals>;
    /** Neighbor indices per node */
    readonly adjacency: readonly (readonly number[])[];
}

/**
 * Decides which parts of a settled layout most deserve a random kick. Higher
 * priority means more likely to be picked; only relative values matter.
 */
export interface NodeTargeting {
    readonly id: string;
    readonly name: string;
    priorities(context: TargetingContext): Float64Array;
}

/**
 * Nodes whose forces cancel out (1 − balance), smoothed over neighbours.
 * Costs nothing beyond the forces already computed, and in tests on settled
 * sparse graphs located crossing tangles about as well as counting
 * crossings.
 */
export const squeezeTargeting: NodeTargeting = {
    id: 'squeeze',
    name: 'Squeeze (free)',
    priorities: ({ signals, adjacency }) =>
        smoothOverGraph(percentileRanks(signals.balance.map((b) => 1 - b), 'min'), adjacency),
};

/**
 * Settled nodes that score badly on a per-node quality metric (kick
 * priority), smoothed over neighbours.
 */
export const metricTargeting = (metric: NodeLayoutMetric): NodeTargeting => ({
    id: `metric:${metric.id}`,
    name: metric.name,
    priorities: ({ input, signals }) =>
        kickPriority(input, {
            motion: signals.traction,
            cost: metric.evaluateNodes(input).values,
            costBetter: metric.better,
        }),
});

/** Every node equally likely: the baseline to compare targeting against */
export const randomTargeting: NodeTargeting = {
    id: 'random',
    name: 'Random (baseline)',
    priorities: ({ input }) => new Float64Array(input.nodes.length).fill(1),
};
