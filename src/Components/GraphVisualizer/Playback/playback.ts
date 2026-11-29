import type { Vec2D } from 'Utils';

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
 * Turns a playback speed into whole iterations per frame. Fractional
 * iterations carry over, so 0.25× runs one iteration every four frames, and
 * `fraction` says how far the display is between the last iteration and the
 * next one.
 */
export class PlaybackClock {
    private carry = 0;

    /**
     * Advance one frame.
     * @param iterationsPerFrame iterations per frame at normal speed
     * @returns the number of iterations due this frame
     */
    tick(iterationsPerFrame: number, speed: number): number {
        this.carry += iterationsPerFrame * speed;
        // Tolerance so e.g. 10 × 0.1 counts as one whole iteration
        const due = Math.floor(this.carry + 1e-9);
        this.carry = Math.max(0, this.carry - due);
        return due;
    }

    /** Progress towards the next iteration, in [0, 1) */
    get fraction(): number {
        return this.carry;
    }

    reset(): void {
        this.carry = 0;
    }
}

/**
 * Keeps the positions from before the most recent iteration, so the renderer
 * can draw nodes part of the way between iterations. Drawing lags the
 * simulation by up to one iteration, which is what lets slow motion move
 * smoothly instead of jumping once per iteration.
 */
export class PositionInterpolator {
    private prev = new Float64Array(0);

    /** Remember the current positions as the start of the next interpolation */
    capture(nodes: readonly { r: Vec2D }[]): void {
        if (this.prev.length !== nodes.length * 2) this.prev = new Float64Array(nodes.length * 2);
        for (let i = 0; i < nodes.length; i++) {
            this.prev[2 * i] = nodes[i].r.x;
            this.prev[2 * i + 1] = nodes[i].r.y;
        }
    }

    /** Pin one node's start position, e.g. while it is being dragged */
    hold(index: number, x: number, y: number): void {
        if (2 * index + 1 >= this.prev.length) return;
        this.prev[2 * index] = x;
        this.prev[2 * index + 1] = y;
    }

    /**
     * Position of node `index`, `alpha` of the way from its captured position
     * to its current one. Falls back to the current position when nothing
     * matching has been captured (e.g. a new graph).
     */
    at(index: number, current: Vec2D, alpha: number, count: number): { x: number; y: number } {
        if (alpha >= 1 || this.prev.length !== count * 2) return { x: current.x, y: current.y };
        const px = this.prev[2 * index];
        const py = this.prev[2 * index + 1];
        return { x: px + (current.x - px) * alpha, y: py + (current.y - py) * alpha };
    }
}
