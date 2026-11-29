/** Speeds the slider snaps to, as multiples of the normal rate */
export const speedStops = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 4, 8] as const;

export const DEFAULT_SPEED = 1;

export const formatSpeed = (speed: number) => `${speed}×`;

/** Index of the stop closest to a speed */
export const nearestStop = (speed: number) => {
    let best = 0;
    for (let i = 1; i < speedStops.length; i++) {
        if (Math.abs(Math.log(speedStops[i] / speed)) < Math.abs(Math.log(speedStops[best] / speed))) best = i;
    }
    return best;
};

/** The next stop up (+1) or down (−1) from a speed, clamped to the ends */
export const stepSpeed = (speed: number, direction: 1 | -1) =>
    speedStops[Math.min(speedStops.length - 1, Math.max(0, nearestStop(speed) + direction))];

/**
 * Iterations per second at a playback speed. 1× matches the old per-frame
 * behaviour on a 60 Hz display: `iterationsPerFrame` iterations every frame.
 */
export const REFERENCE_FPS = 60;
export const playbackRate = (speed: number, iterationsPerFrame: number) =>
    speed * iterationsPerFrame * REFERENCE_FPS;

/**
 * Smooths positions that arrive at irregular moments (from a simulation
 * running on its own schedule) into steady motion.
 *
 * Each new snapshot starts a glide from whatever is on screen now to the new
 * positions, lasting about as long as the typical gap between snapshots. So
 * motion stays continuous whether snapshots come 200 times a second or once
 * every half second (slow motion), at the cost of showing the layout up to
 * one gap late. Jumps (a kick, a reset) are shown at once.
 */
export class SnapshotInterpolator {
    private from = new Float64Array(0);
    private to = new Float64Array(0);
    private start = 0;
    private duration = 0;
    private lastArrival = -Infinity;
    /** Smoothed gap between snapshots */
    private gap = 0;

    /** Longest glide: beyond this, a pause between snapshots is a pause, not slow motion */
    static readonly MAX_GLIDE_MS = 600;

    get size() {
        return this.to.length;
    }

    /** Take a new snapshot; `snap` shows it without gliding */
    push(positions: Float64Array, snap: boolean, now: number): void {
        if (snap || positions.length !== this.to.length) {
            this.from = Float64Array.from(positions);
            this.to = Float64Array.from(positions);
            this.duration = 0;
            this.lastArrival = now;
            return;
        }
        const interval = now - this.lastArrival;
        this.lastArrival = now;
        if (interval < SnapshotInterpolator.MAX_GLIDE_MS) {
            this.gap = this.gap === 0 ? interval : this.gap * 0.7 + interval * 0.3;
        }
        // Start from what is on screen, so a snapshot arriving mid-glide doesn't jump
        this.sample(now, this.from);
        this.to.set(positions);
        this.start = now;
        this.duration = Math.min(this.gap, SnapshotInterpolator.MAX_GLIDE_MS);
    }

    /** Positions to draw at time `now` */
    sample(now: number, out: Float64Array): void {
        const t = this.duration > 0 ? Math.min(1, (now - this.start) / this.duration) : 1;
        const { from, to } = this;
        const n = Math.min(out.length, to.length);
        if (t >= 1) {
            out.set(n === to.length ? to : to.subarray(0, n));
            return;
        }
        for (let i = 0; i < n; i++) out[i] = from[i] + (to[i] - from[i]) * t;
    }

    /** Whether a glide is still in progress */
    moving(now: number): boolean {
        return this.duration > 0 && now - this.start < this.duration;
    }
}
