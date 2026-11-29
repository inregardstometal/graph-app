/**
 * Counters the render loop adds to every frame. The performance meter reads
 * and resets them on its own schedule, so measuring never triggers extra
 * React renders.
 *
 * Simulation cost is measured separately, where the simulation runs (see
 * SimPerf), so it doesn't depend on the frame rate.
 */
export interface PerfCounters {
    /** Frames drawn */
    frames: number;
    /** Time spent reading positions and pushing them to the renderer */
    renderMs: number;
}

export const createPerfCounters = (): PerfCounters => ({ frames: 0, renderMs: 0 });

export function resetPerfCounters(counters: PerfCounters): void {
    counters.frames = 0;
    counters.renderMs = 0;
}
