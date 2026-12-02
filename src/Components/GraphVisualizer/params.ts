import {
    BHLayout,
    DegreeNormalizedLayout,
    EdgeCrossingsMetric,
    ForceDirectedLayout,
    FRLayout,
    GraphGen,
    LaplacianLayout,
    MonteCarloLayout,
    MultilevelLayout,
    AutoCoarsening,
    AutoLayoutSelector,
    FixedCoarsening,
    FixedLayoutSelector,
    HeavyEdgeMatching,
    LouvainCommunities,
    StructuralFolding,
    SpectralLayout,
    SpringLayout,
    metricTargeting,
    randomTargeting,
    squeezeTargeting,
    type Graph,
    type IterativeLayout,
    type LevelRole,
    type MonteCarloMove,
    type NodeTargeting,
} from 'Graph';
import type { ParamSpec } from '../UI/controls';
import type { NodeColoring, PriorityCost } from './Styling/nodeColoring';
import type { RendererKind } from './Rendering/GraphView';

export type Algorithm = 'bh' | 'fr' | 'mc' | 'spring' | 'spectral' | 'multilevel';

/** Multilevel layout: how each level is laid out, and how each is coarsened */
export type LevelLayoutChoice = 'auto' | 'fr' | 'bh' | 'spring';
export type LevelCoarseningChoice = 'auto' | 'fold' | 'louvain' | 'matching';

export type SpectralKind = 'koren' | 'hall';

export type TargetingKind = 'squeeze' | 'crossings' | 'random';

export type GraphType =
    | 'grid'
    | 'torus'
    | 'triangular'
    | 'honeycomb'
    | 'hypercube'
    | 'sierpinski'
    | 'randomTree'
    | 'kAryTree'
    | 'dandelion'
    | 'wagonWheel'
    | 'weakSparse'
    | 'erdosRenyi'
    | 'barabasiAlbert'
    | 'wattsStrogatz'
    | 'randomGeometric'
    | 'stochasticBlock'
    | 'ringOfCliques'
    | 'dense';

export interface LayoutParams {
    algorithm: Algorithm;
    theta: number;

    /** Monte Carlo search */
    mcAttempts: number;
    mcPatience: number;
    mcRegionHops: number;
    mcKickSize: number;
    mcTemperature: number;
    mcTrialIterations: number;
    mcTargeting: TargetingKind;
    mcMove: MonteCarloMove;

    /** Eades' spring embedder (its repulsion is C) */
    springAttraction: number;
    springStep: number;

    spectralKind: SpectralKind;
    spectralTolerance: number;

    /** Yifan Hu's multilevel layout */
    mlLayout: LevelLayoutChoice;
    mlCoarsening: LevelCoarseningChoice;
    mlCoarsestSize: number;

    C: number;
    spacing: number;
    minDist: number;

    initStepSize: number;
    coolingFactor: number;
    heatingPatience: number;

    staleThreshold: number;
    /** Mean move per iteration, as a share of the spacing, below which an iteration is stale */
    moveTolerance: number;
    stalePatience: number;
    minIterations: number;
    maxIterations: number;

    stepsPerFrame: number;
    kickStrength: number;
    /** Start a run (until converged) when the graph is kicked while paused */
    restartOnKick: boolean;
    /** Size groups' forces by what they hold (see BaseIterativeLayout.compoundAware) */
    compoundAware: boolean;
}

/**
 * How the camera follows the layout:
 * - always: keep the whole graph in view on every update
 * - untilMoved: follow until you pan or zoom yourself, then leave the view
 *   to you until the next fresh layout (or Fit)
 * - off: only fit when a graph loads, or on request
 */
export type FollowMode = 'always' | 'untilMoved' | 'off';

export interface DisplayParams {
    renderer: RendererKind;
    /** Size nodes from the layout's spacing (see Rendering/nodeSizing), scaled by sizeScale */
    autoSize: boolean;
    sizeScale: number;
    /** Node diameter in graph units, when not auto-sized */
    nodeSize: number;
    edgeOpacity: number;
    showLabels: boolean;
    colorBy: NodeColoring;
    /** Quality cost that kick priority combines with motion */
    priorityCost: PriorityCost;
    follow: FollowMode;
}

const fixed = (digits: number) => (v: number) => v.toFixed(digits);
const smart = (v: number) =>
    v === 0 ? '0' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2);

export const layoutSpecs: Record<
    Exclude<
        keyof LayoutParams,
        'algorithm' | 'restartOnKick' | 'compoundAware' | 'mcTargeting' | 'mcMove' | 'spectralKind' | 'mlLayout' | 'mlCoarsening'
    >,
    ParamSpec
> = {
    mcAttempts: {
        label: 'Trials',
        min: 1,
        max: 300,
        step: 1,
        log: true,
        hint: 'Maximum number of perturb-and-resettle trials in one search.',
        format: fixed(0),
    },
    mcPatience: {
        label: 'Patience',
        min: 1,
        max: 100,
        step: 1,
        log: true,
        hint: 'Stop after this many trials in a row without a new best layout.',
        format: fixed(0),
    },
    mcRegionHops: {
        label: 'Region radius',
        min: 0,
        max: 6,
        step: 1,
        hint: 'Each trial perturbs the chosen node and everything within this many hops (capped at a quarter of the graph).',
        format: (v) => `${v.toFixed(0)} hop${v === 1 ? '' : 's'}`,
    },
    mcKickSize: {
        label: 'Jitter size',
        min: 0.1,
        max: 10,
        log: true,
        hint: 'How far jitter moves can throw nodes, in multiples of spacing.',
        format: (v) => `${v.toPrecision(2)}×`,
    },
    mcTemperature: {
        label: 'Temperature',
        min: 0,
        max: 0.1,
        step: 0.001,
        hint: 'How willing the search is to keep a worse layout, in overall-quality units. A trial that loses Δ is kept with probability exp(−Δ / T). Falls by 10% after each trial. 0 keeps only improvements.',
        format: fixed(3),
    },
    mcTrialIterations: {
        label: 'Trial length cap',
        min: 20,
        max: 2000,
        step: 1,
        log: true,
        hint: 'A trial is scored once it converges, or after this many iterations.',
        format: fixed(0),
    },
    springAttraction: {
        label: 'Spring strength (c₁)',
        min: 0.1,
        max: 10,
        log: true,
        hint: 'Eades’ logarithmic spring: c₁ · L · log(d / L) along each edge.',
        format: smart,
    },
    springStep: {
        label: 'Step (c₄)',
        min: 0.005,
        max: 0.5,
        log: true,
        hint: 'Fraction of the net force applied as movement each iteration. Eades used 0.1.',
        format: smart,
    },
    mlCoarsestSize: {
        label: 'Coarsest size',
        min: 2,
        max: 200,
        step: 1,
        log: true,
        hint: 'Coarsening stops once a level has this few nodes (or stops shrinking)',
        format: (v) => v.toFixed(0),
    },
    spectralTolerance: {
        label: 'Tolerance',
        min: 1e-8,
        max: 0.1,
        log: true,
        hint: 'Converged once the eigenvector residual falls below this. 1e-3 already looks exact.',
        format: (v) => v.toExponential(0),
    },
    theta: {
        label: 'Theta (θ)',
        min: 0,
        max: 2,
        step: 0.05,
        hint: 'Barnes-Hut opening criterion. Lower is more accurate but slower; 0 is exact.',
        format: fixed(2),
    },
    C: {
        label: 'Repulsion (C)',
        min: 0.05,
        max: 50,
        log: true,
        hint: 'Relative strength of repulsion vs. attraction. Higher spreads clusters apart.',
        format: smart,
    },
    spacing: {
        label: 'Spacing',
        min: 10,
        max: 400,
        step: 1,
        hint: 'Ideal distance between connected nodes. Also sets the initial grid spacing.',
        format: fixed(0),
    },
    minDist: {
        label: 'Min distance',
        min: 0,
        max: 50,
        step: 0.5,
        hint: 'Distances are floored at this value so near-coincident nodes don’t explode apart.',
        format: fixed(1),
    },
    initStepSize: {
        label: 'Initial step',
        min: 0.01,
        max: 10,
        log: true,
        hint: 'Step size after a reset, kick, or reheat.',
        format: smart,
    },
    coolingFactor: {
        label: 'Cooling factor',
        min: 0.5,
        max: 1,
        step: 0.005,
        hint: 'Step size is multiplied by this whenever energy rises, and divided by it after a run of improvements.',
        format: fixed(3),
    },
    heatingPatience: {
        label: 'Heating patience',
        min: 1,
        max: 30,
        step: 1,
        hint: 'Consecutive energy improvements needed before the step size grows again.',
        format: fixed(0),
    },
    staleThreshold: {
        label: 'Stale threshold',
        min: 0.001,
        max: 0.25,
        log: true,
        hint: 'An iteration is stale when energy changes by less than this fraction.',
        format: (v) => `${(v * 100).toPrecision(2)}%`,
    },
    moveTolerance: {
        label: 'Still threshold',
        min: 0.0001,
        max: 0.05,
        log: true,
        hint: 'An iteration is also stale when nodes move less than this fraction of the spacing on average, whatever the energy does. Catches layouts that have stopped moving while their energy still jitters (Barnes–Hut) or is still shrinking steadily.',
        format: (v) => `${(v * 100).toPrecision(2)}%`,
    },
    stalePatience: {
        label: 'Stale patience',
        min: 1,
        max: 100,
        step: 1,
        hint: 'Consecutive stale iterations before the layout counts as converged.',
        format: fixed(0),
    },
    minIterations: {
        label: 'Min iterations',
        min: 3,
        max: 2000,
        step: 1,
        log: true,
        hint: 'Never converge before this many iterations.',
        format: fixed(0),
    },
    maxIterations: {
        label: 'Max iterations',
        min: 50,
        max: 20000,
        step: 1,
        log: true,
        hint: 'Run (until converged) and Solve stop after this many iterations, converged or not. Continuous runs ignore it.',
        format: fixed(0),
    },
    stepsPerFrame: {
        label: 'Iterations / frame',
        min: 1,
        max: 50,
        step: 1,
        hint: 'How many physics iterations run per animation frame at 1× playback speed.',
        format: fixed(0),
    },
    kickStrength: {
        label: 'Kick strength',
        min: 0.1,
        max: 20,
        log: true,
        hint: 'Size of a random kick, in multiples of spacing.',
        format: (v) => `${v.toPrecision(2)}×`,
    },
};

export const displaySpecs: Record<
    'nodeSize' | 'sizeScale' | 'edgeOpacity',
    ParamSpec
> = {
    nodeSize: {
        label: 'Node size',
        min: 3,
        max: 80,
        step: 1,
        log: true,
        hint: 'Node diameter in layout units (nodes grow and shrink with zoom).',
        format: (v) => v.toFixed(0),
    },
    sizeScale: {
        label: 'Node size',
        min: 0.25,
        max: 4,
        log: true,
        hint: 'Multiplier on the automatic size: nodes fill a fixed share of the space between them, and stay readable when the whole graph is in view.',
        format: (v) => `${v.toFixed(2)}×`,
    },
    edgeOpacity: {
        label: 'Edge opacity',
        min: 0.05,
        max: 1,
        step: 0.05,
        hint: 'Opacity of edges.',
        format: (v) => `${Math.round(v * 100)}%`,
    },
};

export const defaultLayoutParams: LayoutParams = {
    algorithm: 'bh',
    theta: 1.2,
    mcAttempts: 40,
    mcPatience: 15,
    mcRegionHops: 2,
    mcKickSize: 1.5,
    mcTemperature: 0.01,
    mcTrialIterations: 300,
    mcTargeting: 'squeeze',
    mcMove: 'mixed',
    springAttraction: 2,
    springStep: 0.1,
    spectralKind: 'koren',
    spectralTolerance: 1e-3,
    mlLayout: 'auto',
    mlCoarsening: 'auto',
    mlCoarsestSize: 20,
    C: 1,
    spacing: 100,
    minDist: 2.5,
    initStepSize: 1,
    coolingFactor: 0.9,
    // Lower than FRLayout's default of 5: lets the step size recover sooner,
    // which noticeably improves layouts of disconnected graphs
    heatingPatience: 2,
    staleThreshold: 0.02,
    moveTolerance: 0.002,
    stalePatience: 10,
    // FRLayout defaults to 3, which can stop a live run within a few frames
    minIterations: 300,
    maxIterations: 3000,
    stepsPerFrame: 2,
    kickStrength: 5,
    restartOnKick: true,
    compoundAware: true,
};

export const defaultDisplayParams: DisplayParams = {
    renderer: 'sigma',
    autoSize: true,
    sizeScale: 1,
    nodeSize: 14,
    edgeOpacity: 0.45,
    showLabels: false,
    colorBy: 'degree',
    // Located crossing tangles best in tests; local stress did no better than random
    priorityCost: 'crossings',
    follow: 'untilMoved',
};

const crossingsTargeting = metricTargeting(new EdgeCrossingsMetric());

export const targetingOf: Record<TargetingKind, NodeTargeting> = {
    squeeze: squeezeTargeting,
    crossings: crossingsTargeting,
    random: randomTargeting,
};

/** Push every applicable layout parameter onto a layout instance */
export function applyLayoutParams(layout: IterativeLayout, p: LayoutParams): void {
    layout.spacing = p.spacing;
    layout.compoundAware = p.compoundAware;
    if (layout instanceof MultilevelLayout) {
        layout.maxIterations = p.maxIterations;
        layout.reconfigure(levelConfigurer(p));
        return;
    }
    layout.maxIterations = p.maxIterations;
    if (layout instanceof ForceDirectedLayout) {
        layout.minDist = p.minDist;
        layout.staleThreshold = p.staleThreshold;
        layout.moveTolerance = p.moveTolerance;
        layout.maxStaleIterations = p.stalePatience;
        layout.minIterations = p.minIterations;
    }
    if (layout instanceof FRLayout) {
        layout.C = p.C;
        layout.initStepSize = p.initStepSize;
        layout.coolingFactor = p.coolingFactor;
        layout.maxCoolingExponent = p.heatingPatience;
    }
    if (layout instanceof BHLayout) {
        layout.theta = p.theta;
    }
    if (layout instanceof MonteCarloLayout) {
        layout.maxAttempts = p.mcAttempts;
        layout.patience = p.mcPatience;
        layout.regionHops = p.mcRegionHops;
        layout.kickSize = p.mcKickSize;
        layout.initialTemperature = p.mcTemperature;
        layout.trialIterations = p.mcTrialIterations;
        layout.targeting = targetingOf[p.mcTargeting];
        layout.move = p.mcMove;
    }
    if (layout instanceof SpringLayout) {
        layout.repulsion = p.C;
        layout.attraction = p.springAttraction;
        layout.stepSize = p.springStep;
    }
    if (layout instanceof SpectralLayout) {
        layout.tolerance = p.spectralTolerance;
    }
}

/** Which algorithm a layout instance runs */
export function algorithmOf(layout: IterativeLayout): Algorithm {
    if (layout instanceof MultilevelLayout) return 'multilevel';
    if (layout instanceof MonteCarloLayout) return 'mc';
    if (layout instanceof BHLayout) return 'bh';
    if (layout instanceof FRLayout) return 'fr';
    if (layout instanceof SpringLayout) return 'spring';
    return 'spectral';
}

/** Whether a layout instance already runs what the parameters ask for */
/*
    MULTILEVEL
*/
const coarseningSelectors: Record<LevelCoarseningChoice, () => AutoCoarsening | FixedCoarsening> = {
    auto: () => new AutoCoarsening(),
    fold: () => new FixedCoarsening(new StructuralFolding()),
    louvain: () => new FixedCoarsening(new LouvainCommunities()),
    matching: () => new FixedCoarsening(new HeavyEdgeMatching()),
};

const multilevelTag = (p: LayoutParams) => `${p.mlLayout}|${p.mlCoarsening}|${p.mlCoarsestSize}`;

/*
    Convergence of the levels, tuned by laying out grids, random geometric,
    scale-free, tree, community and Sierpiński graphs of ~1000 nodes six
    times each: these settings took 2–3× fewer iterations than energy
    staleness alone, at the same quality (crossings, stress).
*/
/** Intermediate levels only need to get close: their result is refined at the next level anyway */
const REFINE_MAX_ITERATIONS = 400;
const REFINE_MIN_ITERATIONS = 20;
const REFINE_STALE_THRESHOLD = 0.05;
/** Nodes moving under 1% of the spacing per iteration are close enough on a level that only seeds the next */
const REFINE_MOVE_TOLERANCE = 0.01;
/**
 * The graph itself starts from prolonged positions that are already close,
 * so it needs no long minimum run (which guards single-level layouts
 * started from a grid against stopping before they've unfolded)
 */
const FINEST_MIN_ITERATIONS = 50;
/**
 * Settings for each level's layout: coarse levels converge loosely and
 * quickly (they only seed the next level); the graph itself gets the
 * convergence settings as set, except for the minimum run
 */
function levelConfigurer(p: LayoutParams) {
    return (layout: IterativeLayout, role: LevelRole) => {
        const algorithm: Algorithm = layout instanceof BHLayout ? 'bh' : layout instanceof FRLayout ? 'fr' : 'spring';
        if (role === 'finest') {
            applyLayoutParams(layout, { ...p, algorithm, minIterations: Math.min(p.minIterations, FINEST_MIN_ITERATIONS) });
        } else {
            applyLayoutParams(layout, {
                ...p,
                algorithm,
                minIterations: Math.min(p.minIterations, REFINE_MIN_ITERATIONS),
                maxIterations: Math.min(p.maxIterations, REFINE_MAX_ITERATIONS),
                staleThreshold: Math.max(p.staleThreshold, REFINE_STALE_THRESHOLD),
                moveTolerance: Math.max(p.moveTolerance, REFINE_MOVE_TOLERANCE),
            });
        }
    };
}

export function layoutMatches(layout: IterativeLayout, p: LayoutParams): boolean {
    if (algorithmOf(layout) !== p.algorithm) return false;
    // A different multilevel strategy is a fresh multilevel run
    if (layout instanceof MultilevelLayout) return layout.tag === multilevelTag(p);
    return p.algorithm !== 'spectral' || (layout instanceof DegreeNormalizedLayout) === (p.spectralKind === 'koren');
}

export function createLayout(graph: Graph, p: LayoutParams): IterativeLayout {
    const layout = (() => {
        switch (p.algorithm) {
            case 'fr':
                return new FRLayout(graph);
            case 'mc':
                return new MonteCarloLayout(graph);
            case 'spring':
                return new SpringLayout(graph);
            case 'spectral':
                return p.spectralKind === 'koren' ? new DegreeNormalizedLayout(graph) : new LaplacianLayout(graph);
            case 'multilevel':
                return new MultilevelLayout(graph, {
                    coarsening: coarseningSelectors[p.mlCoarsening](),
                    layout: p.mlLayout === 'auto' ? new AutoLayoutSelector() : new FixedLayoutSelector(p.mlLayout),
                    coarsestSize: p.mlCoarsestSize,
                    configure: levelConfigurer(p),
                    tag: multilevelTag(p),
                });
            case 'bh':
            default:
                return new BHLayout(graph);
        }
    })();
    applyLayoutParams(layout, p);
    return layout;
}

/**
 * Move to a new layout instance mid-run. Within the Fruchterman-Reingold
 * family (exact, Barnes-Hut, Monte Carlo) all simulation state carries over;
 * otherwise positions do.
 */
export function switchLayout(current: IterativeLayout, graph: Graph, p: LayoutParams): IterativeLayout {
    const next = createLayout(graph, p);
    if (next instanceof FRLayout && current instanceof FRLayout) next.copyStateFrom(current);
    else next.copyPositionsFrom(current);
    return next;
}

export interface GraphTypeInfo {
    value: GraphType;
    label: string;
    /** Heading it's listed under */
    group: 'Lattices' | 'Trees and stars' | 'Random' | 'Communities' | 'Other';
    maxNodes: number;
    /** What it is, and what a good layout shows */
    hint: string;
    /** One shape parameter, beyond the node count */
    param?: ParamSpec & { default: number };
}

const degreeParam = (fallback: number, max = 20): GraphTypeInfo['param'] => ({
    label: 'Average degree',
    min: 1,
    max,
    step: 0.5,
    default: fallback,
    hint: 'Edges per node on average',
    format: (v) => v.toFixed(1),
});

export const graphTypes: GraphTypeInfo[] = [
    {
        value: 'grid',
        label: 'Grid',
        group: 'Lattices',
        maxNodes: 3000,
        hint: 'A square lattice (nodes rounded to a square). A good layout draws it flat and even.',
    },
    {
        value: 'torus',
        label: 'Torus',
        group: 'Lattices',
        maxNodes: 3000,
        hint: 'A grid wrapped around both ways, so it has no border. It can’t lie flat: layouts fold it into a ring or a squashed doughnut.',
    },
    {
        value: 'triangular',
        label: 'Triangular lattice',
        group: 'Lattices',
        maxNodes: 3000,
        hint: 'A grid with one diagonal per cell. Rigid, so it should come out as a clean sheet of triangles.',
    },
    {
        value: 'honeycomb',
        label: 'Honeycomb',
        group: 'Lattices',
        maxNodes: 3000,
        hint: 'A hexagonal lattice (degree 3). Floppy, so layouts tend to crumple it.',
    },
    {
        value: 'hypercube',
        label: 'Hypercube',
        group: 'Lattices',
        maxNodes: 2048,
        hint: 'Nodes rounded to a power of two, joined when their binary labels differ in one bit. High-dimensional: no flat drawing is faithful.',
    },
    {
        value: 'sierpinski',
        label: 'Sierpiński triangle',
        group: 'Lattices',
        maxNodes: 3300,
        hint: 'A fractal: three copies of the level below sharing corners (nodes rounded to the nearest level). Self-similar, so multilevel layouts shine.',
    },
    {
        value: 'randomTree',
        label: 'Random tree',
        group: 'Trees and stars',
        maxNodes: 3000,
        hint: 'Drawn uniformly from all trees on the nodes: long, stringy branches. A good layout has no crossings.',
    },
    {
        value: 'kAryTree',
        label: 'Balanced tree',
        group: 'Trees and stars',
        maxNodes: 3000,
        hint: 'A complete tree filled level by level. It grows exponentially, so the leaves run out of room.',
        param: { label: 'Branching', min: 2, max: 8, step: 1, default: 3, hint: 'Children per node', format: (v) => v.toFixed(0) },
    },
    { value: 'dandelion', label: 'Star', group: 'Trees and stars', maxNodes: 400, hint: 'One hub; every other node is a leaf.' },
    { value: 'wagonWheel', label: 'Wheel', group: 'Trees and stars', maxNodes: 400, hint: 'A hub joined to every node of a closed rim.' },
    {
        value: 'weakSparse',
        label: 'Sparse random',
        group: 'Random',
        maxNodes: 3000,
        hint: 'Every node links to one random other: several components, each a tree with one cycle.',
    },
    {
        value: 'erdosRenyi',
        label: 'Erdős–Rényi',
        group: 'Random',
        maxNodes: 3000,
        hint: 'Edges between uniformly random pairs. No structure at all, so expect a hairball. Stray components are joined to the main one.',
        param: degreeParam(3),
    },
    {
        value: 'barabasiAlbert',
        label: 'Scale-free (Barabási–Albert)',
        group: 'Random',
        maxNodes: 3000,
        hint: 'Preferential attachment: new nodes link to well-connected ones, so a few hubs collect most edges, as in citation or web graphs.',
        param: {
            label: 'Links per new node',
            min: 1,
            max: 8,
            step: 1,
            default: 2,
            hint: 'Edges each new node brings (average degree is about twice this)',
            format: (v) => v.toFixed(0),
        },
    },
    {
        value: 'wattsStrogatz',
        label: 'Small world (Watts–Strogatz)',
        group: 'Random',
        maxNodes: 3000,
        hint: 'A ring where each node links to its 6 nearest neighbours, each link moved at random with some probability. A little rewiring already makes all paths short, and layouts then struggle to keep the ring.',
        param: {
            label: 'Rewiring probability',
            min: 0,
            max: 1,
            step: 0.01,
            default: 0.05,
            hint: 'Chance each ring link is moved to a random node',
            format: (v) => v.toFixed(2),
        },
    },
    {
        value: 'randomGeometric',
        label: 'Random geometric',
        group: 'Random',
        maxNodes: 3000,
        hint: 'Points scattered in a square, joined when close. Spatial: a good layout recovers the square.',
        param: degreeParam(6),
    },
    {
        value: 'stochasticBlock',
        label: 'Communities (planted partition)',
        group: 'Communities',
        maxNodes: 3000,
        hint: 'Groups densely linked inside and sparsely between (about 6 neighbours inside, 0.3 outside). Nodes are named group:index, so you can check coarsening against them.',
        param: { label: 'Communities', min: 2, max: 40, step: 1, default: 8, hint: 'Number of groups', format: (v) => v.toFixed(0) },
    },
    {
        value: 'ringOfCliques',
        label: 'Ring of cliques',
        group: 'Communities',
        maxNodes: 2000,
        hint: 'Complete clusters, each joined to the next by one edge. Every clique should coarsen to a single node.',
        param: { label: 'Clique size', min: 3, max: 30, step: 1, default: 6, hint: 'Nodes per clique', format: (v) => v.toFixed(0) },
    },
    { value: 'dense', label: 'Complete', group: 'Other', maxNodes: 120, hint: 'Every pair of nodes joined: the worst case for edge count.' },
];

const square = (nodes: number) => Math.max(1, Math.round(Math.sqrt(nodes)));

/** Sierpiński level whose node count, 3(3^L + 1) / 2, is nearest `nodes` */
const sierpinskiLevel = (nodes: number) => {
    const size = (l: number) => (3 * (3 ** l + 1)) / 2;
    let level = 0;
    while (level < 7 && Math.abs(size(level + 1) - nodes) < Math.abs(size(level) - nodes)) level++;
    return level;
};

/**
 * Generate a graph of a type with about `nodes` nodes (lattices round to
 * their natural sizes). `param` is the type's shape parameter (its default
 * when omitted).
 */
export function generateGraph(type: GraphType, nodes: number, param?: number, seed?: number): Graph {
    const info = graphTypes.find((t) => t.value === type);
    const p = param ?? info?.param?.default ?? 0;
    const options = { seed };
    switch (type) {
        case 'torus':
            return GraphGen.torus(square(nodes), square(nodes));
        case 'triangular':
            return GraphGen.triangular(square(nodes), square(nodes));
        case 'honeycomb':
            return GraphGen.honeycomb(square(nodes), square(nodes));
        case 'hypercube':
            return GraphGen.hypercube(Math.min(11, Math.max(1, Math.round(Math.log2(nodes)))));
        case 'sierpinski':
            return GraphGen.sierpinski(sierpinskiLevel(nodes));
        case 'randomTree':
            return GraphGen.randomTree(nodes, options);
        case 'kAryTree':
            return GraphGen.kAryTree(nodes, p);
        case 'dandelion':
            return GraphGen.dandelion(nodes, 100);
        case 'wagonWheel':
            return GraphGen.wagonWheel(nodes, 100);
        case 'weakSparse':
            return GraphGen.weakSparse(nodes, options);
        case 'erdosRenyi':
            return GraphGen.erdosRenyi(nodes, p, options);
        case 'barabasiAlbert':
            return GraphGen.barabasiAlbert(nodes, p, options);
        case 'wattsStrogatz':
            return GraphGen.wattsStrogatz(nodes, 6, p, options);
        case 'randomGeometric':
            return GraphGen.randomGeometric(nodes, p, options);
        case 'stochasticBlock':
            return GraphGen.stochasticBlock(nodes, p, {}, options);
        case 'ringOfCliques':
            return GraphGen.ringOfCliques(nodes, p);
        case 'dense':
            return GraphGen.dense(nodes);
        case 'grid':
        default:
            return GraphGen.grid(square(nodes), square(nodes));
    }
}
