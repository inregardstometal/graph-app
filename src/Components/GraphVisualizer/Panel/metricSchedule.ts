import { layoutMetrics, qualityMetric, type CompoundQualityMetric, type LayoutMetric } from 'Graph';

export type ScheduleMode = 'basic' | 'advanced';

export interface MetricSettings {
    /** Recompute metrics periodically while the simulation runs */
    live: boolean;
    /** Basic: one exactness slider. Advanced: an interval per metric. */
    mode: ScheduleMode;
    /** Basic mode, in [0, 1]: 0 updates rarely (fast), 1 updates often (exact) */
    exactness: number;
    /** Advanced mode: iterations between updates, by metric id */
    intervals: Readonly<Record<string, number>>;
    /** Metric ids left out of live updates (they can still be computed manually) */
    excluded: readonly string[];
    /** Weight of each metric in the overall quality, by metric id */
    weights: Readonly<Record<string, number>>;
}

export const MIN_INTERVAL = 1;
export const MAX_INTERVAL = 5000;

const clampInterval = (n: number) => Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, Math.round(n)));

/**
 * Iterations between updates for a metric of relative cost 1: 100 at the
 * fast end, 1 at the exact end, evenly spaced on a log scale.
 */
export const baseInterval = (exactness: number) => 10 ** (2 * (1 - exactness));

/**
 * Basic-mode interval for one metric: the base interval times the metric's
 * relative cost. Every metric then gets about the same compute time per
 * iteration, so expensive metrics update less often at every exactness.
 * At the default 0.5: edge length every 10 iterations, crossings 40,
 * neighbourhood preservation 60, stress 100.
 */
export const basicInterval = (metric: LayoutMetric, exactness: number) =>
    clampInterval(baseInterval(exactness) * Math.max(metric.relativeCost, 0.1));

/** Iterations between live updates of a metric under the current settings */
export function effectiveInterval(settings: MetricSettings, metric: LayoutMetric): number {
    if (settings.mode === 'advanced') {
        const custom = settings.intervals[metric.id];
        if (custom !== undefined) return clampInterval(custom);
    }
    return basicInterval(metric, settings.exactness);
}

/** Every metric's basic-mode interval, as a starting point for advanced mode */
export const basicIntervals = (exactness: number): Record<string, number> =>
    Object.fromEntries(layoutMetrics.map((m) => [m.id, basicInterval(m, exactness)]));

/** Switch mode, carrying the current intervals across so nothing jumps */
export function withMode(settings: MetricSettings, mode: ScheduleMode): Partial<MetricSettings> {
    if (mode === settings.mode) return {};
    return mode === 'advanced'
        ? { mode, intervals: basicIntervals(settings.exactness) }
        : { mode };
}

/** Advanced mode's global slider: the same interval for every metric */
export const allIntervals = (interval: number): Record<string, number> =>
    Object.fromEntries(layoutMetrics.map((m) => [m.id, clampInterval(interval)]));

/**
 * What the global slider shows: the shared interval if all metrics agree,
 * otherwise their geometric mean, flagged as mixed
 */
export function sharedInterval(settings: MetricSettings): { value: number; mixed: boolean } {
    const values = layoutMetrics.map((m) => effectiveInterval(settings, m));
    const mixed = values.some((v) => v !== values[0]);
    const mean = Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length);
    return { value: mixed ? clampInterval(mean) : values[0], mixed };
}

/** Ids of the metrics that live updates compute */
export const liveMetricIds = (settings: MetricSettings): string[] =>
    layoutMetrics.map((m) => m.id).filter((id) => !settings.excluded.includes(id));

/**
 * Live metrics due at this iteration: never computed, or at least their
 * interval since the last time. abs() also catches the iteration count
 * going back (e.g. after a reset).
 */
export function dueMetricIds(
    settings: MetricSettings,
    lastIterations: Readonly<Record<string, number | undefined>>,
    iteration: number
): string[] {
    return layoutMetrics
        .filter((m) => !settings.excluded.includes(m.id))
        .filter((m) => {
            const last = lastIterations[m.id];
            return last === undefined || Math.abs(iteration - last) >= effectiveInterval(settings, m);
        })
        .map((m) => m.id);
}

/** The overall quality, with the user's weights and metrics left out of live updates dropped */
export function qualityFor(settings: MetricSettings): CompoundQualityMetric {
    const weights: Record<string, number> = { ...settings.weights };
    for (const id of settings.excluded) weights[id] = 0;
    return qualityMetric.withWeights(weights);
}

export const defaultWeights: Readonly<Record<string, number>> = Object.fromEntries(
    qualityMetric.components.map((c) => [c.metric.id, c.weight])
);

export const defaultMetricSettings: MetricSettings = {
    // On by default so the overall quality is always visible. The basic
    // schedule keeps expensive metrics rare (stress every 100 iterations).
    live: true,
    mode: 'basic',
    exactness: 0.5,
    intervals: {},
    excluded: [],
    weights: defaultWeights,
};
