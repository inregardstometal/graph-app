import { ForceDirectedLayout } from "./ForceDirectedLayout";
import { Graph } from "../../Graphs";
import type { IterativeLayout } from "../IterativeLayout";
import { Vec2D } from "../../../Utils";

/**
 * Fruchterman-Reingold force directed graph layout, somewhat modified from the
 * original: forces use the inverse-square repulsion and adaptive cooling found
 * in `_GraphLayout` (after Yifan Hu).
 *
 * Repulsion is computed exactly between every pair of nodes (O(n²) per
 * iteration). Subclasses can approximate it instead by overriding
 * {@link FRLayout.accumulateRepulsiveForces}, as {@link BHLayout} does.
 */
export class FRLayout extends ForceDirectedLayout {
    /*
        FORCES
    */
    /**
     * Parameter governing relative strength of attractive and repulsive force.
     * Increasing this parameter makes repulsive force stronger
     */
    protected _C: number = 1;
    get C() {
        return this._C;
    }
    set C(val: number) {
        if (val <= 0) {
            throw new RangeError("C must be greater than 0");
        }
        this._C = val;
        this._K = this.produceK();
        this._K_squared = this._K * this._K;
    }

    // Both accessors must be overridden together: overriding only the setter
    // would leave `spacing` reading as undefined.
    override get spacing() {
        return this._spacing;
    }
    override set spacing(val: number) {
        if (val <= 0) {
            throw new RangeError("spacing must be greater than 0");
        }
        this._spacing = val;
        this._K = this.produceK();
        this._K_squared = this._K * this._K;
    }

    /**
     * "Ideal spring length"
     */
    protected _K: number = this.produceK();
    protected produceK(): number {
        return this._spacing / Math.cbrt(this._C);
    }
    protected _K_squared: number = this._K * this._K;

    /*
        COOLING
    */
    protected _initStepSize: number = 1;
    get initStepSize() {
        return this._initStepSize;
    }
    set initStepSize(val: number) {
        if (val <= 0) {
            throw new RangeError("initStepSize must be greater than 0");
        }
        this._initStepSize = val;
    }

    protected _coolingFactor: number = 0.9;
    get coolingFactor() {
        return this._coolingFactor;
    }
    set coolingFactor(val: number) {
        // 0 is excluded: the step size is divided by this factor when heating
        if (val > 1 || val <= 0) {
            throw new RangeError("coolingFactor must be in the range (0, 1]");
        }
        this._coolingFactor = val;
    }

    protected _maxCoolingExponent: number = 5;
    get maxCoolingExponent() {
        return this._maxCoolingExponent;
    }
    set maxCoolingExponent(val: number) {
        if (val <= 0) {
            throw new RangeError("maxCoolingExponent must be greater than 0");
        }
        this._maxCoolingExponent = val;
    }

    /**
     * Furthest a node moves in one iteration, in multiples of its natural
     * length, `spacing · ∛mass` (Infinity: no limit). Velocity is clipped
     * too, so the excess doesn't carry over.
     *
     * Moves are `step · force` and forces grow with the masses involved
     * (repulsion with their product), so on heavily coarsened graphs, where
     * one node can stand for hundreds, uncapped moves fling nodes many
     * spacings per iteration and the layout thrashes instead of settling.
     * Fruchterman and Reingold capped moves by their temperature for the
     * same reason.
     */
    protected _maxDisplacement: number = Infinity;
    get maxDisplacement() {
        return this._maxDisplacement;
    }
    set maxDisplacement(val: number) {
        if (!(val > 0)) {
            throw new RangeError("maxDisplacement must be greater than 0");
        }
        this._maxDisplacement = val;
    }

    /*
        STATE
    */
    // Position update scaling factor
    protected _step_size = this._initStepSize;
    protected _progress = 0;

    override get stepSize() {
        return this._step_size;
    }
    /** Override the current step size, e.g. to reheat a cooled layout */
    override set stepSize(val: number) {
        if (val <= 0) {
            throw new RangeError("stepSize must be greater than 0");
        }
        this._step_size = val;
    }

    constructor(graph: Graph) {
        super(graph);
    }

    /**
     * Clear convergence so the layout keeps going, e.g. after a parameter
     * change. Positions and the current step size are kept.
     */
    public override wake(): void {
        super.wake();
        this._progress = 0;
    }

    /** Restore the step size to `initStepSize` and keep going */
    public override reheat(): void {
        this._step_size = this._initStepSize;
        this.wake();
    }

    /**
     * Jitter every node by up to `magnitude / 2` on each axis, and reset the
     * step size so the layout can climb out of a local minimum.
     * @param magnitude defaults to 5 × spacing, as in `_GraphLayout`
     */
    public override randomKick(magnitude: number = this._spacing * 5): void {
        super.randomKick(magnitude);
        this._step_size = this._initStepSize;
    }

    /**
     * Take positions, velocities, and simulation state from another layout of
     * the same graph, e.g. to switch algorithms mid-run.
     */
    public copyStateFrom(other: FRLayout): void {
        if (other.nodes.length !== this.nodes.length) {
            throw new Error("Cannot copy state between layouts of different graphs");
        }
        this.nodes.forEach((node, i) => {
            const source = other.nodes[i];
            node.r = new Vec2D([source.r.x, source.r.y]);
            node.v = new Vec2D([source.v.x, source.v.y]);
        });
        this.copyForceStateFrom(other);
        this._step_size = other._step_size;
        this._progress = other._progress;
    }

    /**
     * Carry the step size over from another force-directed run, keeping some
     * minimum so the changed part of the graph can still rearrange
     */
    public override warmStartFrom(other: IterativeLayout): void {
        if (!(other instanceof FRLayout)) return;
        this._step_size = Math.max(other._step_size, FRLayout.WARM_START_MIN_STEP * this._initStepSize);
        this._progress = 0;
    }

    /** Smallest step a warm start keeps, as a share of the initial step */
    static readonly WARM_START_MIN_STEP = 0.1;

    protected override resetState(): void {
        super.resetState();
        this._step_size = this._initStepSize;
        this._progress = 0;
    }

    /**
     * One physics iteration. Mirrors the loop in `_GraphLayout`.
     * @returns whether the layout has converged
     */
    protected advance(): boolean {
        this.computeAllForces();
        this.adaptiveCool();
        const done = this.shouldEndLayout();
        this.updateEnergy();
        if (!done) {
            this.updatePositions();
        }
        this._iteration++;
        this._converged = done;
        return done;
    }

    /**
     * Compute the net force on every node, fold it into the energy, and apply
     * it to the node's velocity.
     */
    protected computeAllForces(): void {
        this.computeForces();
        const fx = this.forceX;
        const fy = this.forceY;
        for (let i = 0; i < this.nodes.length; i++) {
            this.nodes[i].v.add(new Vec2D([fx[i], fy[i]]));
        }
    }

    /** Repulsion between every pair of nodes, plus springs along edges */
    protected accumulateForces(fx: Float64Array, fy: Float64Array): void {
        this.accumulateRepulsiveForces(fx, fy);
        this.accumulateSpringForces(fx, fy);
    }

    /**
     * Add the repulsive force on every node into the force buffers.
     *
     * Exact: each pair is visited once and receives equal and opposite forces.
     * The force is inverse-square in distance (floored at `minDist`), scaled
     * by the product of the two masses, and coincident nodes are pushed apart
     * in a random direction.
     */
    protected accumulateRepulsiveForces(
        fx: Float64Array,
        fy: Float64Array
    ): void {
        const nodes = this.nodes;
        const n = nodes.length;
        const strength = this._C * this._K_squared;
        const minDist = this._minDist;
        const gross = this.grossForce;
        const mass = this.mass;

        for (let i = 0; i < n; i++) {
            const ri = nodes[i].r;
            const mi = mass[i];
            for (let j = i + 1; j < n; j++) {
                const rj = nodes[j].r;
                let dx = ri.x - rj.x;
                let dy = ri.y - rj.y;
                let dist = Math.sqrt(dx * dx + dy * dy);

                if (dist === 0) {
                    const angle = Math.random() * 2 * Math.PI;
                    dx = Math.cos(angle);
                    dy = Math.sin(angle);
                    dist = 1;
                }

                const len = dist < minDist ? minDist : dist;
                const magnitude = (strength * mi * mass[j]) / (len * len);
                const scalar = magnitude / dist;
                gross[i] += magnitude;
                gross[j] += magnitude;
                fx[i] += dx * scalar;
                fy[i] += dy * scalar;
                fx[j] -= dx * scalar;
                fy[j] -= dy * scalar;
            }
        }
    }

    /**
     * Add the spring (attractive) force along every edge into the force
     * buffers, scaled by the edge's weight.
     *
     * With repulsion scaled by mass, two nodes joined by one edge rest about
     * `K · ∛(C · mᵢ · mⱼ / w)` apart: a group sits further from its neighbours
     * the more it holds, and closer the more edges tie them.
     */
    protected accumulateSpringForces(fx: Float64Array, fy: Float64Array): void {
        const nodes = this.nodes;
        const minDist = this._minDist;
        const K = this._K;
        const gross = this.grossForce;

        for (let i = 0; i < nodes.length; i++) {
            const ri = nodes[i].r;
            const neighbors = this.neighbors[i];
            const weights = this.neighborWeights[i];
            for (let k = 0; k < neighbors.length; k++) {
                const rj = nodes[neighbors[k]].r;
                const dx = ri.x - rj.x;
                const dy = ri.y - rj.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist === 0) {
                    continue;
                }

                const len = dist < minDist ? minDist : dist;
                const magnitude = (weights[k] * len) / K;
                const scalar = -magnitude / dist;
                gross[i] += magnitude;
                fx[i] += dx * scalar;
                fy[i] += dy * scalar;
            }
        }
    }

    /**
     * Adaptive cooling (Yifan Hu): grow the step size after a run of
     * improvements, shrink it whenever energy goes up.
     */
    protected adaptiveCool(): void {
        if (this._energy < this._energy_0) {
            this._progress++;
            if (this._progress >= this._maxCoolingExponent) {
                this._progress = 0;
                this._step_size = this._step_size / this._coolingFactor;
            }
        } else {
            this._progress = 0;
            this._step_size = this._step_size * this._coolingFactor;
        }
    }

    protected updatePositions(): void {
        let moved = 0;
        const limit = this._maxDisplacement * this._spacing;
        const capped = Number.isFinite(limit);
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            const v = node.v.scale(this._step_size);
            let length = Math.sqrt(v.x * v.x + v.y * v.y);
            if (capped) {
                const cap = limit * Math.cbrt(this.mass[i]);
                if (length > cap) {
                    v.scale(cap / length);
                    length = cap;
                }
            }
            node.r.add(v);
            moved += length;
        }
        this.recordMove(moved);
    }
}
