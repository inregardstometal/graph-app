/**
 * Counters the simulation loop adds to every frame. The performance meter
 * reads and resets them on its own schedule, so measuring never triggers
 * extra React renders.
 */
export interface PerfCounters {
    /** Frames in which the simulation ran */
    simFrames: number;
    /** Total time spent in layout iterations */
    layoutMs: number;
    /** Total time spent pushing positions to the renderer */
    renderMs: number;
    /** Layout iterations completed */
    iterations: number;
}

export const createPerfCounters = (): PerfCounters => ({
    simFrames: 0,
    layoutMs: 0,
    renderMs: 0,
    iterations: 0,
});

export function resetPerfCounters(counters: PerfCounters): void {
    counters.simFrames = 0;
    counters.layoutMs = 0;
    counters.renderMs = 0;
    counters.iterations = 0;
}
