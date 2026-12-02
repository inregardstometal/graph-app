import { Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';
import { GraphHierarchy, MultilevelCoarsener, type CoarseGraph, type IndexedGraph } from '../../Coarsening';
import { BaseIterativeLayout, type IterativeLayout, type NodeForceSignals } from '../IterativeLayout';
import { FRLayout } from '../ForceDirected/FRLayout';
import {
    AutoCoarsening,
    AutoLayoutSelector,
    levelStats,
    type CoarseningSelector,
    type LayoutSelector,
    type LevelRole,
    type LevelStats,
} from './strategy';

export interface MultilevelConfig {
    /** How each level is coarsened */
    coarsening: CoarseningSelector;
    /** How each level is laid out */
    layout: LayoutSelector;
    /** Stop coarsening once a level has this few nodes */
    coarsestSize: number;
    /** Most coarsening levels */
    maxLevels: number;
    /** A level that shrinks the graph by less than this share is not worth having */
    minReduction: number;
    /** A candidate that shrinks the graph by at least this share is taken without trying the rest */
    goodReduction: number;
    /**
     * Step size each refinement starts at, as a share of the initial step
     * (FR family): prolonged positions are already close, so refinement
     * starts cooler than a layout from scratch
     */
    refineStep: number;
    /**
     * Furthest a node of any level moves per iteration, in spacings times
     * ∛mass (FR family; see FRLayout.maxDisplacement). Coarse nodes stand
     * for many and feel forces thousands of times stronger than plain ones;
     * uncapped, they thrash for hundreds of iterations before settling. 1
     * was too tight in tests (coarse levels crawled to their limit).
     */
    maxDisplacement: number;
    /** Applies settings to each level's layout when it's created, and when settings change */
    configure?: (layout: IterativeLayout, role: LevelRole) => void;
    /** Identifies the configuration, to tell whether new settings need a new layout */
    tag?: string;
}

export const defaultMultilevelConfig: MultilevelConfig = {
    coarsening: new AutoCoarsening(),
    layout: new AutoLayoutSelector(),
    coarsestSize: 20,
    maxLevels: 30,
    minReduction: 0.05,
    goodReduction: 0.25,
    refineStep: 0.5,
    maxDisplacement: 3,
};

/** One level of the hierarchy */
interface Level {
    graph: Graph;
    stats: LevelStats;
    /** Each node's index in the next coarser level (null at the coarsest) */
    parent: Int32Array | null;
    /** Mass of each node */
    mass: Float64Array;
    /** The coarsening that built this level from the finer one ('' for the graph itself) */
    builtBy: string;
}

/**
 * Yifan Hu's multilevel layout ("Efficient, high-quality force-directed graph
 * drawing", 2005):
 * 1. coarsen the graph level after level until it's trivially small (or
 *    stops shrinking)
 * 2. lay out the coarsest level from scratch
 * 3. prolong: place each node of the next finer level at its coarse
 *    parent's position (plus a little scatter), and refine with a force
 *    layout starting cool
 * 4. repeat until the graph itself is laid out and converged
 *
 * Both choices are pluggable, per level: a {@link CoarseningSelector} picks
 * how to coarsen, a {@link LayoutSelector} how to lay out. Coarse levels use
 * compound-aware forces (a coarse node repels like the nodes it holds, a
 * stand-in edge pulls like the edges it replaces), so each level's layout
 * comes out at about the scale of the finer graph, as Hu's level-dependent
 * spring lengths would give.
 *
 * The layout always presents the original nodes: while a coarse level runs,
 * each sits at its coarse ancestor's position plus a fixed scatter, so the
 * drawing unfolds level by level as it refines.
 */
export class MultilevelLayout extends BaseIterativeLayout {
    private config: MultilevelConfig;
    private levels: Level[] | null = null;
    /** For each level, each original node's ancestor there */
    private ancestors: Int32Array[] = [];
    private current = 0;
    private sub: IterativeLayout | null = null;
    private subName = '';
    private levelIterations = 0;
    /** Fixed scatter of each original node around its ancestor while coarse (unit disk) */
    private scatter: Float64Array | null = null;
    private coarsenMs = 0;
    /** Level changes so far: each one is a jump in the dynamics */
    private levelChanges = 0;

    constructor(graph: Graph, config: Partial<MultilevelConfig> = {}) {
        super(graph);
        this.config = { ...defaultMultilevelConfig, ...config };
    }

    get tag(): string | undefined {
        return this.config.tag;
    }
    /** Levels in the hierarchy, the graph itself included (built on first use) */
    get levelCount(): number {
        return this.ensureLevels().length;
    }
    /** The level being laid out: 0 is the graph itself */
    get currentLevel(): number {
        return this.current;
    }
    /**
     * While a coarse level runs, each original node's coarse node there (by
     * index into that level), else null. The same array for as long as the
     * level lasts, so a change of identity means a change of level. The
     * lowest-indexed member of each coarse node sits exactly on it; the
     * others are scattered around.
     */
    get levelGroups(): Int32Array | null {
        return this.sub && this.current > 0 ? (this.ancestors[this.current] ?? null) : null;
    }
    /** The layout running the current level */
    get levelLayout(): IterativeLayout | null {
        return this.sub;
    }

    /** New settings for the level layouts, applied to the current one straight away */
    reconfigure(configure: MultilevelConfig['configure']): void {
        this.config = { ...this.config, configure };
        if (this.sub) this.configureSub(this.sub, this.roleOf(this.current));
    }

    /*
        BUILDING THE HIERARCHY
    */
    private ensureLevels(): Level[] {
        if (this.levels) return this.levels;
        const start = performance.now();
        const { config } = this;
        const index = new Map(this.nodes.map((node, i) => [node.id, i]));
        const edges = this._graph.edges
            .map(({ data }) => ({
                id: data.id,
                source: index.get(data.source) ?? -1,
                target: index.get(data.target) ?? -1,
                weight: this.compoundAware ? (data.weight ?? 1) : 1,
            }))
            .filter((e) => e.source >= 0 && e.target >= 0);
        const base: IndexedGraph = { ids: this.nodes.map((n) => n.id), edges, masses: this.mass };
        const hierarchy = new GraphHierarchy(base);

        let view = hierarchy.view();
        const levels: Level[] = [
            { graph: this._graph, stats: levelStats(view, 0), parent: null, mass: Float64Array.from(this.mass), builtBy: '' },
        ];
        while (levels.length <= config.maxLevels && view.nodes.length > config.coarsestSize) {
            const n = view.nodes.length;
            const stats = levels[levels.length - 1].stats;
            const coarsen = (algorithm: (typeof candidates)[number]) =>
                new MultilevelCoarsener(algorithm, { maxLevels: 1, minNodes: 1, minReduction: 0 }).run(hierarchy);
            const candidates = config.coarsening.candidates(stats);

            // The first candidate that shrinks the level well, or else the best
            let chosen: (typeof candidates)[number] | null = null;
            let best: { algorithm: (typeof candidates)[number]; reduction: number } | null = null;
            for (const algorithm of candidates) {
                const done = coarsen(algorithm);
                const reduction = (n - hierarchy.view().nodes.length) / n;
                if (reduction >= config.goodReduction) {
                    chosen = algorithm;
                    break;
                }
                for (const level of done) for (const id of level.groups) hierarchy.ungroup(id);
                if (!best || reduction > best.reduction) best = { algorithm, reduction };
            }
            if (!chosen) {
                if (!best || best.reduction < config.minReduction) break;
                chosen = best.algorithm;
                coarsen(chosen);
            }

            const coarser = hierarchy.view();
            const at = new Map(coarser.ids.map((id, i) => [id, i]));
            levels[levels.length - 1].parent = Int32Array.from(view.ids, (id) => at.get(hierarchy.parentOf(id) ?? id)!);
            levels.push({
                graph: graphOf(coarser),
                stats: levelStats(coarser, levels.length),
                parent: null,
                mass: Float64Array.from(coarser.nodes, (node) => node.mass),
                builtBy: shortNames[chosen.id] ?? chosen.label,
            });
            view = coarser;
        }

        // Each original node's ancestor at every level
        this.ancestors = [Int32Array.from(this.nodes, (_, i) => i)];
        for (let k = 1; k < levels.length; k++) {
            const parent = levels[k - 1].parent!;
            this.ancestors.push(this.ancestors[k - 1].map((a) => parent[a]));
        }
        this.levels = levels;
        this.coarsenMs = performance.now() - start;
        return levels;
    }

    private roleOf(level: number): LevelRole {
        if (level === 0) return 'finest';
        return level === this.ensureLevels().length - 1 ? 'coarsest' : 'intermediate';
    }

    private configureSub(layout: IterativeLayout, role: LevelRole) {
        layout.spacing = this._spacing;
        this.config.configure?.(layout, role);
        // Coarse levels only make sense at the right scale
        if (role !== 'finest') layout.compoundAware = true;
        if (layout instanceof FRLayout) layout.maxDisplacement = this.config.maxDisplacement;
    }

    /**
     * Start laying out a level: from scratch (coarsest), or from the coarser
     * level's positions (prolongation)
     */
    private startLevel(level: number, coarser: readonly { r: Vec2D }[] | null) {
        const levels = this.ensureLevels();
        const role = this.roleOf(level);
        const { layout, name } = this.config.layout.create(levels[level].graph, role, levels[level].stats);
        this.configureSub(layout, role);
        layout.initialize();
        if (coarser) {
            const { parent, mass } = { parent: levels[level].parent!, mass: levels[level + 1].mass };
            layout.nodeList.forEach((node, j) => {
                const p = coarser[parent[j]].r;
                // Scatter children around the parent, over about the room it held
                const radius = 0.3 * this._spacing * Math.cbrt(mass[parent[j]]) * Math.sqrt(Math.random());
                const angle = Math.random() * 2 * Math.PI;
                node.r = new Vec2D([p.x + radius * Math.cos(angle), p.y + radius * Math.sin(angle)]);
                node.v = new Vec2D();
            });
            if (layout instanceof FRLayout) layout.stepSize = layout.initStepSize * this.config.refineStep;
        }
        this.sub = layout;
        this.subName = name;
        this.current = level;
        this.levelChanges++;
        this.levelIterations = 0;
        this.syncNodes();
    }

    /** Refine the graph itself from the current positions (no coarsening) */
    private startAtFinest() {
        const positions = this.nodes.map((n): [number, number] => [n.r.x, n.r.y]);
        this.startLevel(0, null);
        this.sub!.nodeList.forEach((node, i) => (node.r = new Vec2D(positions[i])));
        this.syncNodes();
    }

    /** Show the current level on the original nodes */
    private syncNodes() {
        const sub = this.sub;
        if (!sub) return;
        const placed = sub.nodeList;
        if (this.current === 0) {
            this.nodes.forEach((node, i) => (node.r = new Vec2D([placed[i].r.x, placed[i].r.y])));
            return;
        }
        if (!this.scatter) {
            this.scatter = new Float64Array(this.nodes.length * 2);
            for (let i = 0; i < this.nodes.length; i++) {
                const radius = Math.sqrt(Math.random());
                const angle = Math.random() * 2 * Math.PI;
                this.scatter[2 * i] = radius * Math.cos(angle);
                this.scatter[2 * i + 1] = radius * Math.sin(angle);
            }
        }
        const ancestor = this.ancestors[this.current];
        const mass = this.levels![this.current].mass;
        // The first member of each coarse node stands for it, right on top
        const placedYet = new Uint8Array(placed.length);
        for (let i = 0; i < this.nodes.length; i++) {
            const a = ancestor[i];
            const p = placed[a].r;
            const spread = placedYet[a] ? 0.25 * this._spacing * Math.cbrt(mass[a]) : 0;
            placedYet[a] = 1;
            this.nodes[i].r = new Vec2D([p.x + spread * this.scatter[2 * i], p.y + spread * this.scatter[2 * i + 1]]);
        }
    }

    /*
        RUNNING
    */
    protected advance(): boolean {
        if (!this.sub) this.initialize();
        const sub = this.sub!;
        // On the graph itself, take any positions set from outside (drags, kicks)
        if (this.current === 0) {
            sub.nodeList.forEach((node, i) => (node.r = new Vec2D([this.nodes[i].r.x, this.nodes[i].r.y])));
        }
        const { converged } = sub.advanceWithin(1, Infinity);
        this.levelIterations++;
        const levelDone = converged || this.levelIterations >= sub.iterationBudget;
        let done = false;
        if (levelDone && this.current > 0) {
            this.startLevel(this.current - 1, sub.nodeList);
        } else {
            this.syncNodes();
            done = levelDone;
        }
        this._iteration++;
        this._converged = done;
        return done;
    }

    public override initialize(): void {
        const levels = this.ensureLevels();
        this.startLevel(levels.length - 1, null);
        this.resetState();
        this._initialized = true;
    }

    public override randomize(): void {
        const levels = this.ensureLevels();
        this.startLevel(levels.length - 1, null);
        this.sub!.randomize();
        this.syncNodes();
        this.resetState();
        this._initialized = true;
    }

    /** Selecting this algorithm mid-run lays the graph out afresh: that's its point */
    public override copyPositionsFrom(_other: IterativeLayout): void {
        this.initialize();
    }

    /** Positions set from outside (e.g. carried over a regroup): refine from them, without coarsening */
    public override adoptPositions(): void {
        this.ensureLevels();
        this.startAtFinest();
        this._initialized = true;
        this.wake();
    }

    public override randomKick(magnitude: number = this._spacing * 5): void {
        if (this.current === 0 || !this.sub) {
            super.randomKick(magnitude);
            return;
        }
        this.sub.randomKick(magnitude);
        this.syncNodes();
        this.wake();
    }

    public override wake(): void {
        super.wake();
        this.sub?.wake();
    }

    public override reheat(): void {
        this.sub?.reheat();
        this.wake();
    }

    /** Masses or weights changed: rebuild the hierarchy, and refine from where things are */
    protected override onWeightsChanged(): void {
        // Called during construction, before fields are set up
        if (!this.config) return;
        this.levels = null;
        if (this._initialized && this.sub) this.startAtFinest();
    }

    /*
        REPORTING
    */
    get energy(): number {
        return this.sub?.energy ?? 0;
    }
    /** Each new level starts its own dynamics */
    override get epoch(): number {
        return this.levelChanges;
    }
    override get stepSize(): number {
        return this.sub?.stepSize ?? NaN;
    }
    override get staleIterations(): number {
        return this.sub?.staleIterations ?? 0;
    }
    override get maxStaleIterations(): number {
        return this.sub?.maxStaleIterations ?? 0;
    }
    /** Every level may use the full iteration budget */
    override get iterationBudget(): number {
        return this.ensureLevels().length * this._maxIterations;
    }
    /** Per-node signals only mean something once the graph itself is running */
    override get nodeSignals(): Readonly<NodeForceSignals> | null {
        return this.current === 0 ? (this.sub?.nodeSignals ?? null) : null;
    }
    override get details(): Readonly<Record<string, number | string>> {
        const levels = this.ensureLevels();
        const top = levels.length - 1;
        return {
            Level: this.current === 0 ? `graph (of ${top})` : `${this.current} of ${top}`,
            'Nodes here': levels[this.current].stats.nodes,
            Layout: this.subName,
            Coarsening: levels[Math.max(1, this.current)]?.builtBy || '—',
            'Coarsen ms': Number(this.coarsenMs.toFixed(1)),
        };
    }
}

/** Coarsening names short enough for the HUD */
const shortNames: Record<string, string> = { fold: 'folding', louvain: 'Louvain', matching: 'matching' };

/** A coarse level as a Graph, with masses and weights for compound-aware layouts */
function graphOf(view: CoarseGraph): Graph {
    return new Graph({
        nodes: view.nodes.map((node) => ({ data: { id: node.id, mass: node.mass } })),
        edges: view.edges.map((e) => ({
            data: { id: e.id, source: view.ids[e.source], target: view.ids[e.target], weight: e.weight },
        })),
    });
}
