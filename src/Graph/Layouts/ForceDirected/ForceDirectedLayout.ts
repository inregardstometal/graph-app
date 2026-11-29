import { BaseIterativeLayout, type NodeForceSignals } from '../IterativeLayout';
import { Graph } from '../../Graphs';

/**
 * Base for layouts that move nodes by simulated forces. Handles what every
 * force model shares:
 * - net force buffers, and per-node signals derived from them
 * - energy (sum of squared net forces), zero at any equilibrium
 * - convergence once energy stops changing ("staleness")
 *
 * Subclasses supply the forces ({@link accumulateForces}) and the iteration
 * ({@link advance}), which typically calls {@link computeForces}, then
 * {@link shouldEndLayout} and {@link updateEnergy}, then moves the nodes.
 */
export abstract class ForceDirectedLayout extends BaseIterativeLayout {
    private static readonly ITERATION_FLOOR = 3;

    /**
     * The minimum number of iterations that this layout will run for
     */
    protected _minIterations: number = 3;
    get minIterations(): number {
        return this._minIterations;
    }
    set minIterations(val: number) {
        if (val < ForceDirectedLayout.ITERATION_FLOOR) {
            throw new RangeError("Cannot set minIterations to less than " + ForceDirectedLayout.ITERATION_FLOOR);
        }
        this._minIterations = val;
    }

    /*
        FORCES
    */
    /** This iteration's net forces, valid after {@link computeForces} */
    protected forceX: Float64Array;
    protected forceY: Float64Array;
    /** Last iteration's net forces, for swing and traction */
    protected prevForceX: Float64Array;
    protected prevForceY: Float64Array;
    /** Whether `forceX/Y` hold a computed iteration, and `prevForceX/Y` too */
    protected hasForces = false;
    protected hasPrevForces = false;
    /** Sum of the magnitudes of every force acting on each node this iteration */
    protected grossForce: Float64Array;

    protected readonly signals: NodeForceSignals;

    /**
     * Per-node force signals from the most recent iteration, in `nodeList`
     * order. Live views: overwritten every iteration, so copy to keep.
     */
    override get nodeSignals(): Readonly<NodeForceSignals> {
        return this.signals;
    }

    /*
        STALENESS
    */
    protected _maxStaleIterations: number = 10;
    override get maxStaleIterations() {
        return this._maxStaleIterations;
    }
    override set maxStaleIterations(val: number) {
        if (val <= 0) {
            throw new RangeError("maxStaleIterations must be greater than 0");
        }
        this._maxStaleIterations = val;
    }

    protected _staleThreshold: number = 0.02;
    get staleThreshold() {
        return this._staleThreshold;
    }
    set staleThreshold(val: number) {
        if (val <= 0) {
            throw new RangeError("staleThreshold must be greater than 0");
        }
        this._staleThreshold = val;
    }

    /** Consecutive stale iterations so far; converges past `maxStaleIterations` */
    override get staleIterations() {
        return this._stale;
    }

    /*
        LIMITING
    */
    protected _minDist: number = this._spacing / 40;
    get minDist() {
        return this._minDist;
    }
    set minDist(val: number) {
        if (val < 0) {
            throw new RangeError("minDist cannot be less than 0");
        }
        this._minDist = val;
    }

    /*
        STATE
    */
    // Graph energy (sum of squared net forces) for the current iteration
    protected _energy = 0;
    // Previous iteration's energy
    protected _energy_0 = 0;
    protected _stale = 0;

    get energy() {
        return this._energy_0;
    }

    constructor(graph: Graph) {
        super(graph);
        const n = this.nodes.length;
        this.forceX = new Float64Array(n);
        this.forceY = new Float64Array(n);
        this.prevForceX = new Float64Array(n);
        this.prevForceY = new Float64Array(n);
        this.grossForce = new Float64Array(n);
        this.signals = {
            force: new Float64Array(n),
            swing: new Float64Array(n),
            traction: new Float64Array(n),
            balance: new Float64Array(n),
        };
    }

    public override wake(): void {
        super.wake();
        this._stale = 0;
    }

    protected override resetState(): void {
        super.resetState();
        this._energy = 0;
        this._energy_0 = 0;
        this._stale = 0;
        this.hasForces = false;
        this.hasPrevForces = false;
        for (const signal of Object.values(this.signals)) signal.fill(0);
    }

    /**
     * Take energy, staleness, force history and signals from another layout
     * of the same graph (positions are the subclass's business).
     */
    protected copyForceStateFrom(other: ForceDirectedLayout): void {
        this._energy = other._energy;
        this._energy_0 = other._energy_0;
        this._stale = other._stale;
        this._iteration = other._iteration;
        this._converged = other._converged;
        this._initialized = other._initialized;
        this.forceX.set(other.forceX);
        this.forceY.set(other.forceY);
        this.prevForceX.set(other.prevForceX);
        this.prevForceY.set(other.prevForceY);
        this.hasForces = other.hasForces;
        this.hasPrevForces = other.hasPrevForces;
        for (const key of Object.keys(this.signals) as (keyof NodeForceSignals)[]) {
            this.signals[key].set(other.signals[key]);
        }
    }

    /**
     * Add every force acting on each node into `fx`/`fy`, and each force's
     * magnitude into {@link grossForce}.
     */
    protected abstract accumulateForces(fx: Float64Array, fy: Float64Array): void;

    /**
     * Compute this iteration's net forces into `forceX/Y`, fold them into the
     * energy, and update the per-node signals.
     */
    protected computeForces(): void {
        // Keep the last iteration's forces for swing and traction. Swap
        // rather than copy: the old buffer is cleared below.
        if (this.hasForces) {
            [this.prevForceX, this.forceX] = [this.forceX, this.prevForceX];
            [this.prevForceY, this.forceY] = [this.forceY, this.prevForceY];
            this.hasPrevForces = true;
        }
        const fx = this.forceX;
        const fy = this.forceY;
        fx.fill(0);
        fy.fill(0);
        this.grossForce.fill(0);

        this.accumulateForces(fx, fy);

        for (let i = 0; i < this.nodes.length; i++) {
            this._energy += fx[i] * fx[i] + fy[i] * fy[i];
        }
        this.hasForces = true;
        this.updateSignals();
    }

    /**
     * Derive per-node signals from this iteration's and the previous
     * iteration's net forces
     */
    protected updateSignals(): void {
        const { force, swing, traction, balance } = this.signals;
        const fx = this.forceX, fy = this.forceY;
        const px = this.prevForceX, py = this.prevForceY;
        const gross = this.grossForce;

        for (let i = 0; i < this.nodes.length; i++) {
            const magnitude = Math.sqrt(fx[i] * fx[i] + fy[i] * fy[i]);
            force[i] = magnitude;
            balance[i] = gross[i] > 0 ? magnitude / gross[i] : 0;
            if (this.hasPrevForces) {
                const sx = fx[i] - px[i], sy = fy[i] - py[i];
                const tx = fx[i] + px[i], ty = fy[i] + py[i];
                swing[i] = Math.sqrt(sx * sx + sy * sy);
                traction[i] = Math.sqrt(tx * tx + ty * ty) / 2;
            } else {
                swing[i] = 0;
                traction[i] = magnitude;
            }
        }
    }

    /** Move this iteration's energy into place as the previous iteration's */
    protected updateEnergy(): void {
        this._energy_0 = this._energy;
        this._energy = 0;
    }

    /**
     * Converged once the relative change in energy has stayed below
     * `staleThreshold` for more than `maxStaleIterations` iterations.
     */
    protected shouldEndLayout(): boolean {
        if (
            this._iteration < this._minIterations ||
            this._energy === 0 ||
            this._energy_0 === 0
        ) {
            return false;
        }

        const delta = Math.abs((this._energy - this._energy_0) / this._energy_0);

        if (delta < this._staleThreshold) {
            this._stale++;
            if (this._stale > this._maxStaleIterations) {
                return true;
            }
        } else {
            this._stale = 0;
        }

        return false;
    }
}
