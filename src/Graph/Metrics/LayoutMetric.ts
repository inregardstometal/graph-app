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

    private static validate({ nodes, edges }: MetricInput): void {
        const n = nodes.length;
        for (const [s, t] of edges) {
            if (!(s >= 0 && s < n && t >= 0 && t < n) || !Number.isInteger(s) || !Number.isInteger(t)) {
                throw new RangeError(`Edge [${s}, ${t}] references a node outside 0..${n - 1}`);
            }
        }
    }
}
