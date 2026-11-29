/**
 * Drives a simulation at a target rate on its own schedule, independent of
 * animation frames: each tick runs the iterations that have come due (up to
 * a time budget, so the thread stays responsive to commands), then hands
 * over for publishing, then sleeps until the next iteration is due.
 *
 * Fractional iterations carry over between ticks, so slow rates run one
 * iteration every few ticks. When the simulation can't keep up, the backlog
 * is capped rather than allowed to grow without bound.
 */
export interface LoopTarget {
    /** Whether there is anything to run */
    active(): boolean;
    /** Run up to `maxIterations` before `deadline`; return how many ran */
    advance(maxIterations: number, deadline: number): number;
    /** After every tick (and once when the loop goes idle) */
    afterTick(): void;
}

/** Longest backlog carried over, in seconds of iterations at the target rate */
const MAX_BACKLOG_S = 0.25;
/**
 * Back-to-back ticks yield through a timer at least this often, so timers
 * and other tasks on the thread are never starved (some event loops drain
 * MessageChannel messages before anything else)
 */
const YIELD_EVERY_MS = 100;

export class SimulationLoop {
    private _rate = 120;
    private carry = 0;
    private last = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private immediatePending = false;
    private readonly channel: MessageChannel;
    private disposed = false;
    private lastYield = 0;
    /** Time spent inside ticks, for measuring how busy the thread is */
    busyMs = 0;

    constructor(
        private readonly target: LoopTarget,
        /** Longest a single tick may run */
        readonly budgetMs: number
    ) {
        // MessageChannel callbacks run as soon as the thread is free, without
        // setTimeout's 4 ms clamp on nested timers
        this.channel = new MessageChannel();
        this.channel.port1.onmessage = () => {
            this.immediatePending = false;
            this.tick();
        };
    }

    /** Target iterations per second; Infinity runs flat out */
    get rate() {
        return this._rate;
    }
    set rate(value: number) {
        if (!(value > 0)) throw new RangeError('rate must be greater than 0');
        this._rate = value;
        this.carry = Math.min(this.carry, this.maxCarry());
        // A new rate changes when the next iteration is due
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
            this.scheduleImmediate();
        }
    }

    /** Start ticking if there's work and the loop is idle */
    wake(): void {
        if (this.disposed || this.timer !== null || this.immediatePending) return;
        // The first tick runs one iteration straight away
        this.carry = Math.max(this.carry, 1);
        this.last = performance.now();
        this.scheduleImmediate();
    }

    dispose(): void {
        this.disposed = true;
        if (this.timer !== null) clearTimeout(this.timer);
        this.channel.port1.close();
    }

    private maxCarry() {
        return Number.isFinite(this._rate) ? Math.max(1, this._rate * MAX_BACKLOG_S) : Infinity;
    }

    private scheduleImmediate() {
        if (this.immediatePending || this.timer !== null) return;
        const now = performance.now();
        if (now - this.lastYield >= YIELD_EVERY_MS) {
            this.lastYield = now;
            this.timer = setTimeout(() => {
                this.timer = null;
                this.tick();
            }, 0);
            return;
        }
        this.immediatePending = true;
        this.channel.port2.postMessage(null);
    }

    private tick() {
        if (this.disposed) return;
        const start = performance.now();
        if (!this.target.active()) {
            this.carry = 0;
            this.target.afterTick();
            return;
        }

        const elapsed = start - this.last;
        this.last = start;
        let due: number;
        if (Number.isFinite(this._rate)) {
            this.carry = Math.min(this.carry + (this._rate * elapsed) / 1000, this.maxCarry());
            due = Math.floor(this.carry + 1e-9);
        } else {
            due = Infinity;
        }

        if (due > 0) {
            const done = this.target.advance(due, start + this.budgetMs);
            if (Number.isFinite(this._rate)) this.carry = Math.max(0, this.carry - done);
        }
        this.target.afterTick();
        this.busyMs += performance.now() - start;

        if (!this.target.active()) {
            this.carry = 0;
            return;
        }
        if (!Number.isFinite(this._rate) || this.carry >= 1) {
            this.scheduleImmediate();
        } else {
            const wait = ((1 - this.carry) / this._rate) * 1000;
            this.timer = setTimeout(() => {
                this.timer = null;
                this.tick();
            }, wait);
        }
    }
}
