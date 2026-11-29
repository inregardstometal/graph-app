import { GraphLayout } from './GraphLayout';
import { FlatGraph, FlatNode, Graph } from '../Graphs';
import { Vec2D } from '../../Utils';

/**
 * Per-node force signals, one value per node. Together they say whether a
 * node is still settling. Only force directed layouts have them.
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
 * Wall-clock cost of a layout's iterations, measured by the layout itself so
 * it doesn't depend on how often (or on which thread) it is driven.
 */
export interface LayoutTiming {
    /** Iterations measured since the last reset */
    readonly iterations: number;
    /** Time spent in those iterations */
    readonly totalMs: number;
    /** The most recent batch (one advanceBy / advanceWithin call) */
    readonly lastBatchIterations: number;
    readonly lastBatchMs: number;
}

/** Outcome of a time-boxed batch of iterations */
export interface BatchResult {
    readonly iterations: number;
    readonly converged: boolean;
}

/**
 * A layout that improves positions one iteration at a time, so it can be
 * animated, paused, and nudged while it runs. This is everything an
 * interactive viewer needs, whatever the algorithm.
 */
export interface IterativeLayout {
    /** Nodes in a fixed order, with their live positions */
    readonly nodeList: readonly FlatNode[];
    readonly iteration: number;
    /**
     * How far the layout is from a fixed point, as defined by the algorithm.
     * Falls towards zero as it converges.
     */
    readonly energy: number;
    /** Whether the most recent iteration met the convergence criterion */
    readonly converged: boolean;
    /** Current step size, or NaN if the algorithm has none */
    readonly stepSize: number;
    /** Consecutive stale iterations so far, and how many it takes to converge (0 if not applicable) */
    readonly staleIterations: number;
    readonly maxStaleIterations: number;
    /** Iterations a full run may take before giving up */
    readonly iterationBudget: number;
    /** Per-node force signals, or null if the layout has no forces */
    readonly nodeSignals: Readonly<NodeForceSignals> | null;
    /** Algorithm-specific state worth showing, keyed by a human-readable label */
    readonly details: Readonly<Record<string, number | string>>;

    spacing: number;
    maxIterations: number;

    /**
     * Run up to `iterations` iterations, stopping early on convergence.
     * @returns whether the layout has converged
     */
    advanceBy(iterations: number): boolean;
    /**
     * Run iterations until `maxIterations` are done, the layout converges, or
     * `budgetMs` of wall-clock time has passed (checked between iterations,
     * so a batch overruns by at most one iteration). For driving a layout
     * from a scheduler without blocking its thread for too long.
     */
    advanceWithin(maxIterations: number, budgetMs: number): BatchResult;
    /** Time spent iterating, measured by the layout */
    readonly timing: LayoutTiming;
    /** Start timing afresh */
    resetTiming(): void;
    compute(): Graph;
    step(): Graph;
    /** The graph with each node at its current position */
    snapshot(): Graph;

    /** Place nodes on a grid and reset all state */
    initialize(): void;
    /** Scatter nodes at random and reset all state */
    randomize(): void;
    /** Jitter every node and let the layout carry on from there */
    randomKick(magnitude?: number): void;
    /** Clear convergence so the layout keeps going */
    wake(): void;
    /** Like wake, and also restore any cooling to its starting point */
    reheat(): void;
    /** Take node positions from another layout of the same graph */
    copyPositionsFrom(other: IterativeLayout): void;
    /**
     * Continue the cooling schedule of a layout of a different graph (e.g.
     * the same graph before coarsening), so a layout whose positions were
     * carried over settles gently instead of starting hot. Positions are not
     * copied.
     */
    warmStartFrom(other: IterativeLayout): void;
}

/**
 * Shared machinery for iterative layouts: resolves the graph to indexed
 * nodes and neighbor lists once, runs the iteration loop, and handles
 * placement (grid, random, kicks). Subclasses implement {@link advance}.
 */
export abstract class BaseIterativeLayout extends GraphLayout implements IterativeLayout {
    protected flatGraph: FlatGraph;

    /**
     * Nodes in a fixed order. Index `i` here corresponds to index `i` in
     * per-node buffers and in {@link BaseIterativeLayout.neighbors}.
     */
    protected nodes: FlatNode[];
    /**
     * For each node index, the indices of its neighbors (one entry per edge,
     * as in `FlatGraph.adjacencyMap`, self-loops dropped)
     */
    protected neighbors: number[][];

    protected _iteration = 0;
    protected _converged = false;
    protected _initialized = false;

    /** The maximum number of iterations that {@link compute} runs for */
    protected _maxIterations: number = 1000;
    get maxIterations(): number {
        return this._maxIterations;
    }
    set maxIterations(val: number) {
        this._maxIterations = val;
    }

    get iteration() {
        return this._iteration;
    }
    get converged() {
        return this._converged;
    }
    get nodeList(): readonly FlatNode[] {
        return this.nodes;
    }

    abstract get energy(): number;

    get stepSize(): number {
        return NaN;
    }
    get staleIterations(): number {
        return 0;
    }
    get maxStaleIterations(): number {
        return 0;
    }
    get iterationBudget(): number {
        return this._maxIterations;
    }
    get nodeSignals(): Readonly<NodeForceSignals> | null {
        return null;
    }
    get details(): Readonly<Record<string, number | string>> {
        return {};
    }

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
    }

    /** Run the layout until it converges or hits `maxIterations` */
    public compute(): Graph {
        this.initialize();
        this.advanceBy(this._maxIterations);
        return this.snapshot();
    }

    /** Advance the layout by a single iteration */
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
        return this.advanceWithin(iterations, Infinity).converged;
    }

    public advanceWithin(maxIterations: number, budgetMs: number): BatchResult {
        if (!this._initialized) {
            this.initialize();
        }
        const start = performance.now();
        const deadline = start + budgetMs;
        let done = 0;
        let converged = false;
        while (done < maxIterations) {
            converged = this.advance();
            done++;
            if (converged || performance.now() >= deadline) break;
        }
        const ms = performance.now() - start;
        this._timing.iterations += done;
        this._timing.totalMs += ms;
        this._timing.lastBatchIterations = done;
        this._timing.lastBatchMs = ms;
        return { iterations: done, converged };
    }

    protected _timing = { iterations: 0, totalMs: 0, lastBatchIterations: 0, lastBatchMs: 0 };
    get timing(): LayoutTiming {
        return this._timing;
    }
    public resetTiming(): void {
        this._timing = { iterations: 0, totalMs: 0, lastBatchIterations: 0, lastBatchMs: 0 };
    }

    public snapshot(): Graph {
        return this.flatGraph.mapToGraph();
    }

    public wake(): void {
        this._converged = false;
    }

    public reheat(): void {
        this.wake();
    }

    /**
     * Jitter every node by up to `magnitude / 2` on each axis.
     * @param magnitude defaults to 5 × spacing
     */
    public randomKick(magnitude: number = this._spacing * 5): void {
        for (const node of this.nodes) {
            node.r.add(new Vec2D([(Math.random() - 0.5) * magnitude, (Math.random() - 0.5) * magnitude]));
        }
        this.wake();
    }

    /**
     * Scatter nodes uniformly at random over a square sized to fit them at the
     * current spacing, and reset the layout.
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

    /** Place the nodes on a grid and reset the layout */
    public initialize(): void {
        const side = Math.ceil(Math.sqrt(this.nodes.length));
        this.nodes.forEach((node, i) => {
            node.r = new Vec2D([(i % side) * this._spacing, Math.floor(i / side) * this._spacing]);
            node.v = new Vec2D();
        });
        this.resetState();
        this._initialized = true;
    }

    /**
     * Take positions from another layout of the same graph, e.g. to switch
     * algorithm mid-run. Velocities are cleared and the iteration count kept.
     */
    public copyPositionsFrom(other: IterativeLayout): void {
        const source = other.nodeList;
        if (source.length !== this.nodes.length) {
            throw new Error('Cannot copy positions between layouts of different graphs');
        }
        this.nodes.forEach((node, i) => {
            node.r = new Vec2D([source[i].r.x, source[i].r.y]);
            node.v = new Vec2D();
        });
        this._iteration = other.iteration;
        this._initialized = true;
        this.wake();
    }

    /** Nothing to carry over by default; layouts with cooling override this */
    public warmStartFrom(_other: IterativeLayout): void {}

    /** Reset everything except positions. Subclasses extend this. */
    protected resetState(): void {
        this._iteration = 0;
        this._converged = false;
    }

    /**
     * One iteration.
     * @returns whether the layout has converged
     */
    protected abstract advance(): boolean;
}
