import { layoutMetrics, qualityMetric } from 'Graph';
import {
    MAX_INTERVAL,
    allIntervals,
    basicInterval,
    defaultMetricSettings,
    dueMetricIds,
    effectiveInterval,
    qualityFor,
    sharedInterval,
    withMode,
    type MetricSettings,
} from './metricSchedule';

const byId = (id: string) => layoutMetrics.find((m) => m.id === id)!;
const settings = (patch: Partial<MetricSettings> = {}): MetricSettings => ({ ...defaultMetricSettings, ...patch });

describe('metric schedules', () => {
    it('basic mode: costlier metrics update less often at every exactness', () => {
        const sorted = [...layoutMetrics].sort((a, b) => a.relativeCost - b.relativeCost);
        for (const exactness of [0, 0.25, 0.5, 0.75, 1]) {
            const intervals = sorted.map((m) => basicInterval(m, exactness));
            for (let i = 1; i < intervals.length; i++) {
                expect(intervals[i]).toBeGreaterThanOrEqual(intervals[i - 1]);
            }
            // Strictly, between the cheapest and the dearest
            expect(intervals.at(-1)!).toBeGreaterThan(intervals[0]);
        }
    });

    it('basic mode: more exact means shorter intervals, from 100× to 1× the cost', () => {
        const edgeLength = byId('edge-length-variation');
        expect(basicInterval(edgeLength, 0)).toBe(100);
        expect(basicInterval(edgeLength, 0.5)).toBe(10);
        expect(basicInterval(edgeLength, 1)).toBe(1);
        const stress = byId('stress');
        expect(basicInterval(stress, 1)).toBe(stress.relativeCost);
        expect(basicInterval(stress, 0)).toBe(100 * stress.relativeCost);
    });

    it('advanced mode starts from the basic intervals, then follows its own', () => {
        const basic = settings({ exactness: 0.7 });
        const advanced = { ...basic, ...withMode(basic, 'advanced') };
        for (const m of layoutMetrics) {
            expect(effectiveInterval(advanced, m)).toBe(effectiveInterval(basic, m));
        }
        const tuned = { ...advanced, intervals: { ...advanced.intervals, stress: 7 } };
        expect(effectiveInterval(tuned, byId('stress'))).toBe(7);
        // Basic mode ignores custom intervals
        expect(effectiveInterval({ ...tuned, mode: 'basic' }, byId('stress'))).toBe(basicInterval(byId('stress'), 0.7));
    });

    it('the global slider sets every interval, and reads back as mixed otherwise', () => {
        const all = settings({ mode: 'advanced', intervals: allIntervals(33) });
        expect(sharedInterval(all)).toEqual({ value: 33, mixed: false });
        for (const m of layoutMetrics) expect(effectiveInterval(all, m)).toBe(33);
        expect(sharedInterval(settings()).mixed).toBe(true);
        expect(allIntervals(1e9)['stress']).toBe(MAX_INTERVAL);
    });

    it('a metric is due when never computed, or its interval has passed', () => {
        const s = settings({ mode: 'advanced', intervals: allIntervals(10), excluded: ['stress'] });
        const last = Object.fromEntries(layoutMetrics.map((m) => [m.id, 100]));
        expect(dueMetricIds(s, last, 105)).toEqual([]);
        expect(dueMetricIds(s, last, 110).sort()).toEqual(
            layoutMetrics.map((m) => m.id).filter((id) => id !== 'stress').sort()
        );
        expect(dueMetricIds(s, { ...last, 'edge-crossings': undefined }, 101)).toEqual(['edge-crossings']);
        // The iteration count going back (a reset) also counts
        expect(dueMetricIds(s, last, 0).length).toBeGreaterThan(0);
    });

    it('quality uses the configured weights and drops excluded metrics', () => {
        const q = qualityFor(settings({ weights: { ...defaultMetricSettings.weights, stress: 3 }, excluded: ['edge-crossings'] }));
        const weight = (id: string) => q.components.find((c) => c.metric.id === id)!.weight;
        expect(weight('stress')).toBe(3);
        expect(weight('edge-crossings')).toBe(0);
        expect(q.id).toBe(qualityMetric.id);
    });
});
