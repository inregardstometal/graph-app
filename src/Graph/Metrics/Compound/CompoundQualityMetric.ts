import { BaseLayoutMetric, type LayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import type { MetricInput } from '../Core/MetricInput';
import type { QualityScale } from './QualityScale';

/** One metric's part in the compound quality */
export interface QualityComponent {
    readonly metric: LayoutMetric;
    /** Relative importance; 0 leaves the metric out */
    readonly weight: number;
    readonly scale: QualityScale;
    /** Which figure the scale reads: the raw value or the normalized one */
    readonly source: 'value' | 'normalized';
}

/** How a single component contributed to a compound quality */
export interface QualityContribution {
    readonly id: string;
    readonly name: string;
    readonly weight: number;
    readonly quality: number;
}

export interface CombinedQuality {
    /** Weighted mean of the component qualities, in [0, 1] */
    readonly quality: number;
    readonly contributions: readonly QualityContribution[];
}

/**
 * A single overall quality in [0, 1] (higher is better): each component
 * metric is mapped onto [0, 1] by its {@link QualityScale}, and the results
 * are averaged with the components' weights.
 *
 * Components whose result is missing or undefined (e.g. no edges could
 * cross) are left out of the average rather than counted as 0 or 1.
 *
 * {@link combine} works from results already computed, so a viewer that
 * computes metrics on different schedules can update the quality whenever
 * any of them changes, without recomputing the rest.
 */
export class CompoundQualityMetric extends BaseLayoutMetric {
    readonly id = 'quality';
    readonly name = 'Overall quality';
    readonly description =
        'Weighted average of the other metrics, each mapped onto 0–1 (1 is best) by a scaling function.';
    readonly better = 'higher' as const;
    readonly complexity: string;
    readonly relativeCost: number;

    constructor(readonly components: readonly QualityComponent[]) {
        super();
        if (components.some((c) => !(c.weight >= 0))) {
            throw new RangeError('Component weights must be ≥ 0');
        }
        this.complexity = 'Σ parts';
        this.relativeCost = components.reduce((sum, c) => sum + (c.weight > 0 ? c.metric.relativeCost : 0), 0);
    }

    /** The same components with some weights replaced, by metric id */
    withWeights(weights: Readonly<Record<string, number>>): CompoundQualityMetric {
        return new CompoundQualityMetric(
            this.components.map((c) => (c.metric.id in weights ? { ...c, weight: weights[c.metric.id] } : c))
        );
    }

    /** Quality of one component's result, or null if it has no usable figure */
    static componentQuality(component: QualityComponent, result: MetricResult | undefined): number | null {
        if (!result) return null;
        const x = component.source === 'value' ? result.value : result.normalized;
        if (x === null || !Number.isFinite(x)) return null;
        return component.scale.toQuality(x);
    }

    /**
     * Combine already-computed results, by metric id. Null when no weighted
     * component has a usable result.
     */
    combine(results: Readonly<Record<string, MetricResult | undefined>>): CombinedQuality | null {
        let total = 0;
        let weights = 0;
        const contributions: QualityContribution[] = [];
        for (const component of this.components) {
            if (component.weight <= 0) continue;
            const quality = CompoundQualityMetric.componentQuality(component, results[component.metric.id]);
            if (quality === null) continue;
            total += component.weight * quality;
            weights += component.weight;
            contributions.push({
                id: component.metric.id,
                name: component.metric.name,
                weight: component.weight,
                quality,
            });
        }
        return weights > 0 ? { quality: total / weights, contributions } : null;
    }

    /** Turn a combined quality into a metric result */
    static toResult(combined: CombinedQuality | null, elapsedMs = 0): MetricResult {
        const details: Record<string, number> = {};
        for (const c of combined?.contributions ?? []) details[`${c.name} (×${c.weight})`] = c.quality;
        const value = combined?.quality ?? NaN;
        return { value, normalized: combined ? value : null, details, elapsedMs };
    }

    protected compute(input: MetricInput): Omit<MetricResult, 'elapsedMs'> {
        const results: Record<string, MetricResult> = {};
        for (const component of this.components) {
            if (component.weight > 0) results[component.metric.id] = component.metric.evaluate(input);
        }
        const { value, normalized, details } = CompoundQualityMetric.toResult(this.combine(results));
        return { value, normalized, details };
    }
}
