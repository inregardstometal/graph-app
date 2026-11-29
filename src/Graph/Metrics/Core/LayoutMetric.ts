import type { MetricInput } from './MetricInput';

/**
 * The outcome of evaluating a metric on one layout.
 */
export interface MetricResult {
    /** The headline value, e.g. the number of edge crossings */
    readonly value: number;
    /**
     * The value scaled to [0, 1] so different graphs can be compared, or
     * null when that isn't defined (e.g. no edge pairs could cross)
     */
    readonly normalized: number | null;
    /** Supporting figures, keyed by a human-readable label */
    readonly details: Readonly<Record<string, number>>;
    /** Wall-clock time the evaluation took */
    readonly elapsedMs: number;
}

/**
 * A measure of how good a graph layout is.
 */
export interface LayoutMetric {
    /** Stable identifier, e.g. for storing results */
    readonly id: string;
    readonly name: string;
    readonly description: string;
    /** Which direction of `value` (and `normalized`) indicates a better layout */
    readonly better: 'lower' | 'higher';
    /** Time complexity, for display, e.g. "O(E²)" */
    readonly complexity: string;
    /**
     * Rough cost of one evaluation relative to a linear pass over the edges
     * (1). Used to compute expensive metrics less often.
     */
    readonly relativeCost: number;

    evaluate(input: MetricInput): MetricResult;
}

/**
 * Base class for layout metrics. Validates the input and times the
 * evaluation, so subclasses only implement {@link BaseLayoutMetric.compute}.
 */
export abstract class BaseLayoutMetric implements LayoutMetric {
    abstract readonly id: string;
    abstract readonly name: string;
    abstract readonly description: string;
    abstract readonly better: 'lower' | 'higher';
    abstract readonly complexity: string;
    abstract readonly relativeCost: number;

    public evaluate(input: MetricInput): MetricResult {
        BaseLayoutMetric.validate(input);
        const start = performance.now();
        const result = this.compute(input);
        return { ...result, elapsedMs: performance.now() - start };
    }

    /**
     * Compute the metric. The input has already been validated.
     */
    protected abstract compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'>;

    protected static validate({ nodes, edges }: MetricInput): void {
        const n = nodes.length;
        for (const [s, t] of edges) {
            if (!(s >= 0 && s < n && t >= 0 && t < n) || !Number.isInteger(s) || !Number.isInteger(t)) {
                throw new RangeError(`Edge [${s}, ${t}] references a node outside 0..${n - 1}`);
            }
        }
    }
}

/**
 * Per-node breakdown of a metric.
 */
export interface NodeScores {
    /**
     * One value per node, in `input.nodes` order, in the same direction as the
     * metric's `better`. NaN where the metric isn't defined for a node (e.g.
     * isolated nodes).
     */
    readonly values: Float64Array;
    readonly elapsedMs: number;
}

/**
 * A layout metric that can also say how much each node contributes, so
 * problem areas of a layout can be located rather than only measured.
 */
export interface NodeLayoutMetric extends LayoutMetric {
    evaluateNodes(input: MetricInput): NodeScores;
}

export const hasNodeScores = (metric: LayoutMetric): metric is NodeLayoutMetric =>
    typeof (metric as Partial<NodeLayoutMetric>).evaluateNodes === 'function';

/**
 * Base class for metrics with a per-node breakdown. Subclasses implement
 * both {@link compute} and {@link computeNodes}.
 */
export abstract class BaseNodeLayoutMetric extends BaseLayoutMetric implements NodeLayoutMetric {
    public evaluateNodes(input: MetricInput): NodeScores {
        BaseLayoutMetric.validate(input);
        const start = performance.now();
        const values = this.computeNodes(input);
        return { values, elapsedMs: performance.now() - start };
    }

    /**
     * Compute per-node values. The input has already been validated.
     */
    protected abstract computeNodes(input: MetricInput): Float64Array;
}
