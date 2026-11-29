import { ForceDirectedLayout } from "./ForceDirectedLayout";
import { Graph, FlatGraph, FlatNode } from "../../Graphs";
import { Vec2D } from "../../../Utils";

/**
 * Per-node force signals, one value per node. Together they say whether a
 * node is still settling:
 */
export interface NodeForceSignals {
    /** |F|: magnitude of the net force */
    force: Float64Array;
    /** |F(t) − F(t−1)|: how much the force changed direction. High = oscillating */
    swing: Float64Array;
    /** |F(t) + F(t−1)| / 2: consistent push. High = still travelling somewhere */
    traction: Float64Array;
    /**
     * |net| / Σ|individual forces|, in [0, 1] and independent of scale. Near 0:
     * forces cancel (relaxed, or squeezed between opposing forces). Near 1:
     * pushed consistently one way.
     */
    balance: Float64Array;
}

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
    protected flatGraph: FlatGraph;

    /**
     * Nodes in a fixed order. Index `i` here corresponds to index `i` in the
     * force buffers and in {@link FRLayout.neighbors}.
     */
    protected nodes: FlatNode[];
    /**
     * For each node index, the indices of its neighbors (one entry per edge,
     * as in `FlatGraph.adjacencyMap`)
     */
    protected neighbors: number[][];

    /** Per-iteration net force buffers, reused between iterations */
    protected forceX: Float64Array;
    protected forceY: Float64Array;
    /** Last iteration's net forces, for swing and traction */
    protected prevForceX: Float64Array;
    protected prevForceY: Float64Array;
    protected hasPrevForces = false;
    /** Sum of the magnitudes of every force acting on each node this iteration */
    protected grossForce: Float64Array;

    protected readonly signals: NodeForceSignals;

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

    /*
        STALENESS
    */
    protected _maxStaleIterations: number = this._maxCoolingExponent + 5;
    get maxStaleIterations() {
        return this._maxStaleIterations;
    }
    set maxStaleIterations(val: number) {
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
    protected _energy_0 = this._energy;
    // Position update scaling factor
    protected _step_size = this._initStepSize;
    protected _progress = 0;
    protected _stale = 0;

    protected _iteration = 0;
    get iteration() {
        return this._iteration;
    }
    get energy() {
        return this._energy_0;
    }
    get stepSize() {
        return this._step_size;
    }
    /** Override the current step size, e.g. to reheat a cooled layout */
    set stepSize(val: number) {
        if (val <= 0) {
            throw new RangeError("stepSize must be greater than 0");
        }
        this._step_size = val;
    }

    /** Consecutive stale iterations so far; converges past `maxStaleIterations` */
    get staleIterations() {
        return this._stale;
    }

    protected _converged = false;
    /** Whether the most recent iteration met the convergence criterion */
    get converged() {
        return this._converged;
    }

    /** Nodes in index order, with their live positions and velocities */
    /**
     * Per-node force signals from the most recent iteration, in `nodeList`
     * order. Live views: overwritten every iteration, so copy to keep.
     */
    get nodeSignals(): Readonly<NodeForceSignals> {
        return this.signals;
    }

    get nodeList(): readonly FlatNode[] {
        return this.nodes;
    }

    protected _initialized = false;

    constructor(graph: Graph) {
        super(graph);
        this.flatGraph = new FlatGraph(graph);

        // The graph's structure never changes, so resolve ids to indices once
        this.nodes = Array.from(this.flatGraph.nodeMap.values());
        const index = new Map<string, number>();
        this.nodes.forEach((node, i) => index.set(node.id, i));

        this.neighbors = this.nodes.map((node, i) =>
            (this.flatGraph.adjacencyMap.get(node.id) ?? [])
                .map((id) => index.get(id))
                .filter((j): j is number => j !== undefined && j !== i)
        );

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

    /**
     * Run the layout until it converges or hits `maxIterations`.
     */
    public compute(): Graph {
        this.initialize();
        this.advanceBy(this._maxIterations);
        return this.snapshot();
    }

    /**
     * Advance the layout by a single iteration.
     */
    public step(): Graph {
        this.advanceBy(1);
        return this.snapshot();
    }

    /**
     * Run up to `iterations` iterations without building a Graph, stopping
     * early on convergence. Initializes the layout if it hasn't been already.
     * @returns whether the layout has converged
     */
    public advanceBy(iterations: number): boolean {
        if (!this._initialized) {
            this.initialize();
        }
        for (let i = 0; i < iterations; i++) {
            if (this.advance()) {
                return true;
            }
        }
        return false;
    }

    /**
     * The graph with each node at its current position
     */
    public snapshot(): Graph {
        return this.flatGraph.mapToGraph();
    }

    /**
     * Clear convergence so the layout keeps going, e.g. after a parameter
     * change. Positions and the current step size are kept.
     */
    public wake(): void {
        this._stale = 0;
        this._progress = 0;
        this._converged = false;
    }

    /**
     * Jitter every node by up to `magnitude / 2` on each axis, and reset the
     * step size so the layout can climb out of a local minimum.
     * @param magnitude defaults to 5 × spacing, as in `_GraphLayout`
     */
    public randomKick(magnitude: number = this._spacing * 5): void {
        for (const node of this.nodes) {
            node.r.add(
                new Vec2D([
                    (Math.random() - 0.5) * magnitude,
                    (Math.random() - 0.5) * magnitude,
                ])
            );
        }
        this._step_size = this._initStepSize;
        this.wake();
    }

    /**
     * Scatter nodes uniformly at random over a square sized to fit them at the
     * current spacing, and reset the simulation.
     */
    public randomize(): void {
        if (!this._initialized) {
            this.initialize();
        }
        const extent = Math.sqrt(this.nodes.length) * this._spacing;
        for (const node of this.nodes) {
            node.r = new Vec2D([Math.random() * extent, Math.random() * extent]);
            node.v = new Vec2D();
        }
        this.resetState();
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
        this._energy = other._energy;
        this._energy_0 = other._energy_0;
        this._step_size = other._step_size;
        this._progress = other._progress;
        this._stale = other._stale;
        this._iteration = other._iteration;
        this._converged = other._converged;
        this._initialized = other._initialized;
        this.prevForceX.set(other.prevForceX);
        this.prevForceY.set(other.prevForceY);
        this.hasPrevForces = other.hasPrevForces;
        for (const key of Object.keys(this.signals) as (keyof NodeForceSignals)[]) {
            this.signals[key].set(other.signals[key]);
        }
    }

    /**
     * Place the nodes on a grid and reset all simulation state.
     */
    public initialize(): void {
        const side = Math.ceil(Math.sqrt(this.nodes.length));
        this.nodes.forEach((node, i) => {
            node.r = new Vec2D([
                (i % side) * this._spacing,
                Math.floor(i / side) * this._spacing,
            ]);
            node.v = new Vec2D();
        });
        this.resetState();
        this._initialized = true;
    }

    protected resetState(): void {
        this._energy = 0;
        this._energy_0 = 0;
        this._step_size = this._initStepSize;
        this._progress = 0;
        this._stale = 0;
        this._iteration = 0;
        this._converged = false;
        this.hasPrevForces = false;
        for (const signal of Object.values(this.signals)) signal.fill(0);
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
        const fx = this.forceX;
        const fy = this.forceY;
        fx.fill(0);
        fy.fill(0);
        this.grossForce.fill(0);

        this.accumulateRepulsiveForces(fx, fy);
        this.accumulateSpringForces(fx, fy);

        for (let i = 0; i < this.nodes.length; i++) {
            this._energy += fx[i] * fx[i] + fy[i] * fy[i];
            this.nodes[i].v.add(new Vec2D([fx[i], fy[i]]));
        }

        this.updateSignals();
    }

    /**
     * Derive per-node signals from this iteration's and the previous
     * iteration's net forces, then keep this iteration's for next time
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

        // Swap rather than copy: the old buffers are cleared next iteration
        this.prevForceX = fx;
        this.prevForceY = fy;
        this.forceX = px;
        this.forceY = py;
        this.hasPrevForces = true;
    }

    /**
     * Add the repulsive force on every node into the force buffers.
     *
     * Exact: each pair is visited once and receives equal and opposite forces.
     * The force is inverse-square in distance (floored at `minDist`), and
     * coincident nodes are pushed apart in a random direction.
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

        for (let i = 0; i < n; i++) {
            const ri = nodes[i].r;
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
                const magnitude = strength / (len * len);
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
     * Add the spring (attractive) force along every edge into the force buffers.
     */
    protected accumulateSpringForces(fx: Float64Array, fy: Float64Array): void {
        const nodes = this.nodes;
        const minDist = this._minDist;
        const K = this._K;
        const gross = this.grossForce;

        for (let i = 0; i < nodes.length; i++) {
            const ri = nodes[i].r;
            for (const j of this.neighbors[i]) {
                const rj = nodes[j].r;
                const dx = ri.x - rj.x;
                const dy = ri.y - rj.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist === 0) {
                    continue;
                }

                const len = dist < minDist ? minDist : dist;
                const magnitude = len / K;
                const scalar = -magnitude / dist;
                gross[i] += magnitude;
                fx[i] += dx * scalar;
                fy[i] += dy * scalar;
            }
        }
    }

    protected updateEnergy(): void {
        this._energy_0 = this._energy;
        this._energy = 0;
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

        const delta = Math.abs(
            (this._energy - this._energy_0) / this._energy_0
        );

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

    protected updatePositions(): void {
        for (const node of this.nodes) {
            node.r.add(node.v.scale(this._step_size));
        }
    }
}
