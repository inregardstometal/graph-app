/**
 * Watches a running layout for bad dynamics (oscillation, noisy jitter,
 * divergence) from cheap per-iteration signals, independent of frame rate.
 *
 * Three signals, each over a sliding window of iterations:
 * - energy oscillation: how much log-energy travels compared with how far it
 *   gets, `1 − |net change| / Σ|step|`. A steady descent scores 0; a zigzag
 *   that goes nowhere scores 1.
 * - energy trend: the net change of log₁₀ energy per 100 iterations; strongly
 *   positive means the layout is blowing up.
 * - swing / traction (from ForceAtlas2): per node, swing is how much its net
 *   force changed since the last iteration, traction how much it persisted.
 *   Summed over nodes (weighted by mass), their ratio is well below 1 while
 *   nodes move purposefully and above 1 when they reverse direction more
 *   than they progress.
 *
 * Energy that barely moves over the window (a settled layout's noise floor)
 * counts as settled, whatever its shape, and small wiggles weigh less than
 * big swings. Energy that bounces on its way
 * down fast (adaptive step sizes do that) isn't oscillating: back-and-forth
 * only counts in proportion to how little the energy is otherwise going
 * anywhere.
 */

export type StabilityLevel = 'unknown' | 'stable' | 'unsettled' | 'unstable';
export type StabilityState = 'warming up' | 'converging' | 'settled' | 'wobbling' | 'oscillating' | 'diverging';

export interface StabilityReport {
    level: StabilityLevel;
    state: StabilityState;
    /** 1 is calm, 0 is as bad as it gets */
    score: number;
    /** 0 (monotone) – 1 (pure back-and-forth) */
    oscillation: number;
    /** Net change of log₁₀ energy per 100 iterations */
    trend: number;
    /** Total distance log₁₀ energy moved over the window, either way */
    travel: number;
    /** Mass-weighted swing / traction, when the layout reports per-node forces */
    swingRatio: number | null;
    /** Iterations in the window */
    window: number;
}

export interface StabilityThresholds {
    /** Iterations considered */
    window: number;
    /** Fewer iterations than this: too early to say */
    minWindow: number;
    /** Total log₁₀ energy travel over the window below which the layout counts as settled */
    settledTravel: number;
    /** Oscillation index for yellow and red */
    wobble: number;
    oscillate: number;
    /** Swing / traction for yellow and red */
    swingWobble: number;
    swingOscillate: number;
    /** Energy trend (decades per 100 iterations) for yellow and red */
    rising: number;
    diverging: number;
    /** Falling at least this fast (decades per 100 iterations), energy oscillation doesn't count */
    fallingFast: number;
    /** Energy travel (decades over the window) at which oscillation counts in full; less counts less */
    fullTravel: number;
    /**
     * Energy this many decades below the run's peak is noise: near equilibrium
     * the energy (a sum of squared forces) nears zero, where a log scale turns
     * tiny absolute changes into huge swings
     */
    noiseFloorDecades: number;
}

export const defaultStabilityThresholds: StabilityThresholds = {
    window: 40,
    minWindow: 8,
    settledTravel: 0.08,
    wobble: 0.55,
    oscillate: 0.8,
    swingWobble: 0.9,
    swingOscillate: 1.6,
    // Adaptive step sizes nudge energy up near a plateau (~0.3); blow-ups run at 100+
    rising: 0.75,
    diverging: 3,
    fallingFast: 1,
    fullTravel: 1,
    noiseFloorDecades: 4,
};

/** Per-node force history, as force-directed layouts report it */
export interface SwingSignals {
    readonly swing: ArrayLike<number>;
    readonly traction: ArrayLike<number>;
}

export const unknownStability: StabilityReport = {
    level: 'unknown',
    state: 'warming up',
    score: 1,
    oscillation: 0,
    trend: 0,
    travel: 0,
    swingRatio: null,
    window: 0,
};

export class StabilityMonitor {
    private readonly logEnergy: number[] = [];
    private readonly ratios: number[] = [];
    private invalid = false;
    /** Highest log energy since the last reset */
    private peak = -Infinity;

    constructor(readonly thresholds: StabilityThresholds = defaultStabilityThresholds) {}

    /** Forget everything: after a jump (kick, reset, a new structure or multilevel level) */
    reset(): void {
        this.logEnergy.length = 0;
        this.ratios.length = 0;
        this.invalid = false;
        this.peak = -Infinity;
    }

    /** One iteration's energy, and its per-node signals when there are any */
    record(energy: number, signals?: SwingSignals | null, masses?: ArrayLike<number>): void {
        const { window } = this.thresholds;
        if (!Number.isFinite(energy)) {
            this.invalid = true;
            return;
        }
        // Zero energy is equilibrium; keep it finite in log space, and flat below the noise floor
        const log = Math.log10(Math.max(energy, 1e-12));
        if (log > this.peak) this.peak = log;
        this.logEnergy.push(Math.max(log, this.peak - this.thresholds.noiseFloorDecades));
        if (this.logEnergy.length > window + 1) this.logEnergy.shift();

        if (signals && signals.swing.length > 0) {
            let swing = 0;
            let traction = 0;
            for (let i = 0; i < signals.swing.length; i++) {
                const m = masses?.[i] ?? 1;
                swing += m * signals.swing[i];
                traction += m * signals.traction[i];
            }
            if (traction > 0 && Number.isFinite(swing)) {
                this.ratios.push(swing / traction);
                if (this.ratios.length > window) this.ratios.shift();
            }
        }
    }

    assess(): StabilityReport {
        const t = this.thresholds;
        const values = this.logEnergy;
        if (this.invalid) {
            return { level: 'unstable', state: 'diverging', score: 0, oscillation: 0, trend: Infinity, travel: Infinity, swingRatio: null, window: values.length };
        }
        if (values.length < t.minWindow + 1) return { ...unknownStability, window: values.length };

        let travel = 0;
        for (let i = 1; i < values.length; i++) travel += Math.abs(values[i] - values[i - 1]);
        const net = values[values.length - 1] - values[0];
        const steps = values.length - 1;
        const oscillation = travel > 0 ? 1 - Math.abs(net) / travel : 0;
        const trend = (net / steps) * 100;
        const swingRatio = this.ratios.length >= t.minWindow ? median(this.ratios) : null;
        const settled = travel < t.settledTravel;

        // Each signal as badness in [0, 1]: 0.5 at its yellow threshold, 1 at red
        const bad = (value: number, yellow: number, red: number) =>
            value <= yellow ? (0.5 * Math.max(0, value)) / yellow : Math.min(1, 0.5 + (0.5 * (value - yellow)) / (red - yellow));
        const descent = Math.min(1, Math.max(0, -trend) / t.fallingFast);
        // Small wiggles near the noise floor weigh less than big swings
        const amplitude = Math.min(1, travel / t.fullTravel);
        const oscillationBad = settled ? 0 : bad(oscillation, t.wobble, t.oscillate) * (1 - descent) * amplitude;
        const swingBad = swingRatio === null || settled ? 0 : bad(swingRatio, t.swingWobble, t.swingOscillate);
        // Energy swinging while nodes keep their course is the graph breathing
        // (or an adaptive step size at work), not nodes thrashing: it counts
        // for less the calmer the nodes are, and never as an alarm
        const calm = swingRatio !== null && swingRatio < t.swingWobble / 2;
        const energyBad = calm ? Math.min(0.99, oscillationBad * (0.5 + swingRatio / t.swingWobble)) : oscillationBad;
        const trendBad = bad(trend, t.rising, t.diverging);
        const worst = Math.max(energyBad, swingBad, trendBad);

        let state: StabilityState;
        if (trendBad >= 1 && trendBad >= energyBad) state = 'diverging';
        else if (worst >= 1) state = 'oscillating';
        else if (worst >= 0.5) state = trendBad === worst ? 'diverging' : 'wobbling';
        else if (settled || Math.abs(trend) < 0.05) state = 'settled';
        else state = net < 0 ? 'converging' : 'settled';

        return {
            level: worst >= 1 ? 'unstable' : worst >= 0.5 ? 'unsettled' : 'stable',
            state,
            score: 1 - worst,
            oscillation,
            trend,
            travel,
            swingRatio,
            window: steps,
        };
    }
}

function median(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
