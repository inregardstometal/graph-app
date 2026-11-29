import { CompoundQualityMetric, type QualityComponent } from './CompoundQualityMetric';
import { QualityScales } from './QualityScale';
import { BaseLayoutMetric, type MetricResult } from '../Core/LayoutMetric';
import { qualityMetric, layoutMetrics, defaultQualityComponents } from '../index';
import { gridGraph, input, randomPoints } from '../Core/metricTestUtils';

class Fixed extends BaseLayoutMetric {
    readonly name: string;
    readonly description = '';
    readonly better = 'lower' as const;
    readonly complexity = 'O(1)';
    constructor(
        readonly id: string,
        readonly result: Omit<MetricResult, 'elapsedMs'>,
        readonly relativeCost = 1
    ) {
        super();
        this.name = id;
    }
    protected compute() {
        return this.result;
    }
}

const component = (metric: Fixed, weight: number, source: 'value' | 'normalized' = 'value'): QualityComponent => ({
    metric,
    weight,
    scale: QualityScales.identity(),
    source,
});

describe('QualityScales', () => {
    it('map onto [0, 1] with 1 best', () => {
        expect(QualityScales.identity().toQuality(1.5)).toBe(1);
        expect(QualityScales.complement().toQuality(0.25)).toBe(0.75);
        const h = QualityScales.hyperbolic(0.015);
        expect(h.toQuality(0)).toBe(1);
        expect(h.toQuality(0.015)).toBeCloseTo(0.5, 12);
        expect(h.toQuality(-1)).toBe(1);
        expect(QualityScales.exponential(2).toQuality(4)).toBeCloseTo(0.25, 12);
        expect(QualityScales.power(0.5).toQuality(0.25)).toBeCloseTo(0.5, 12);
        expect(QualityScales.logistic(3, 1).toQuality(3)).toBe(0.5);
        expect(QualityScales.logistic(3, -1).toQuality(10)).toBeLessThan(0.01);
    });
});

describe('CompoundQualityMetric', () => {
    const a = new Fixed('a', { value: 0.2, normalized: null, details: {} }, 2);
    const b = new Fixed('b', { value: 0.8, normalized: 0.5, details: {} }, 5);
    const none = input([], []);

    it('takes the weighted mean of component qualities', () => {
        const metric = new CompoundQualityMetric([component(a, 1), component(b, 3)]);
        const result = metric.evaluate(none);
        expect(result.value).toBeCloseTo((0.2 + 3 * 0.8) / 4, 12);
        expect(result.normalized).toBe(result.value);
        expect(Object.keys(result.details)).toEqual(['a (×1)', 'b (×3)']);
        expect(metric.relativeCost).toBe(7);
        expect(metric.better).toBe('higher');
    });

    it('reads the normalized figure when asked', () => {
        const metric = new CompoundQualityMetric([component(b, 1, 'normalized')]);
        expect(metric.combine({ b: b.evaluate(none) })!.quality).toBe(0.5);
    });

    it('skips missing or undefined results instead of counting them', () => {
        const metric = new CompoundQualityMetric([
            component(a, 1),
            component(b, 1, 'normalized'),
            component(a, 1, 'normalized'),
        ]);
        // b is missing, and a has no normalized figure
        const combined = metric.combine({ a: a.evaluate(none) });
        expect(combined!.quality).toBeCloseTo(0.2, 12);
        expect(combined!.contributions).toHaveLength(1);
        expect(metric.combine({})).toBeNull();
        expect(Number.isNaN(CompoundQualityMetric.toResult(null).value)).toBe(true);
    });

    it('leaves out zero weights and re-weights by id', () => {
        const metric = new CompoundQualityMetric([component(a, 1), component(b, 1)]).withWeights({ a: 0 });
        expect(metric.combine({ a: a.evaluate(none), b: b.evaluate(none) })!.quality).toBe(0.8);
        expect(metric.relativeCost).toBe(5);
        expect(() => new CompoundQualityMetric([component(a, -1)])).toThrow(RangeError);
    });

    it('default quality covers every layout metric and prefers a clean grid to a scatter', () => {
        expect(defaultQualityComponents.map((c) => c.metric.id).sort()).toEqual(
            layoutMetrics.map((m) => m.id).sort()
        );
        const { points, edges } = gridGraph(6, 6);
        const good = qualityMetric.evaluate(input(points, edges)).value;
        const bad = qualityMetric.evaluate(input(randomPoints(36), edges)).value;
        expect(good).toBeGreaterThan(0.8);
        expect(good).toBeLessThanOrEqual(1);
        expect(bad).toBeLessThan(0.5);
    });
});
