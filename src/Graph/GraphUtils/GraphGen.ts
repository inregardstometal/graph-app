import { seededRandom } from '../Coarsening/Algorithms/coarseGraphUtils';
import { Graph } from '../Graphs';

export interface GenerationOptions {
    /** Seed for the random choices (reproducible graphs); Math.random when omitted */
    seed?: number;
    /**
     * Random families: join stray components to the main one with one edge
     * each, so force layouts don't fling them apart (default true)
     */
    connected?: boolean;
}

/**
 * Builds a simple undirected graph by node index: no self-loops, no parallel
 * edges, O(1) checks. Node ids default to the index.
 */
class Builder {
    private readonly ids: string[] = [];
    private readonly positions: ({ x: number; y: number } | undefined)[] = [];
    private readonly keys = new Set<number>();
    readonly adjacency: number[][] = [];

    constructor(readonly random: () => number) {}

    get size() {
        return this.ids.length;
    }

    node(id?: string, position?: { x: number; y: number }): number {
        const index = this.ids.length;
        this.ids.push(id ?? String(index));
        this.positions.push(position);
        this.adjacency.push([]);
        return index;
    }

    nodes(count: number): void {
        for (let i = 0; i < count; i++) this.node();
    }

    has(a: number, b: number): boolean {
        return this.keys.has(a < b ? a * 0x200000 + b : b * 0x200000 + a);
    }

    /** Add an edge unless it's a loop or already there; whether it was added */
    edge(a: number, b: number): boolean {
        if (a === b || this.has(a, b)) return false;
        this.keys.add(a < b ? a * 0x200000 + b : b * 0x200000 + a);
        this.adjacency[a].push(b);
        this.adjacency[b].push(a);
        return true;
    }

    /** Remove an edge (for rewiring); O(degree) */
    unlink(a: number, b: number): void {
        this.keys.delete(a < b ? a * 0x200000 + b : b * 0x200000 + a);
        const drop = (list: number[], x: number) => list.splice(list.indexOf(x), 1);
        drop(this.adjacency[a], b);
        drop(this.adjacency[b], a);
    }

    int(max: number): number {
        return Math.floor(this.random() * max);
    }

    /** Connected components, largest first */
    components(): number[][] {
        const seen = new Uint8Array(this.size);
        const result: number[][] = [];
        for (let s = 0; s < this.size; s++) {
            if (seen[s]) continue;
            const component = [s];
            seen[s] = 1;
            for (let k = 0; k < component.length; k++) {
                for (const v of this.adjacency[component[k]]) {
                    if (!seen[v]) {
                        seen[v] = 1;
                        component.push(v);
                    }
                }
            }
            result.push(component);
        }
        return result.sort((a, b) => b.length - a.length);
    }

    /**
     * Join every other component to the largest with one edge: to the
     * nearest node where nodes have positions, otherwise a random one
     */
    connect(): void {
        const [main, ...rest] = this.components();
        if (!main) return;
        for (const component of rest) {
            const a = component[this.int(component.length)];
            const pa = this.positions[a];
            let b = main[this.int(main.length)];
            if (pa) {
                let best = Infinity;
                for (const v of main) {
                    const pv = this.positions[v]!;
                    const d = (pv.x - pa.x) ** 2 + (pv.y - pa.y) ** 2;
                    if (d < best) {
                        best = d;
                        b = v;
                    }
                }
            }
            this.edge(a, b);
            main.push(...component);
        }
    }

    build(): Graph {
        const graph = new Graph();
        this.ids.forEach((id, i) => graph.addNode(Graph.node(id, this.positions[i])));
        this.adjacency.forEach((neighbours, a) => {
            for (const b of neighbours) {
                if (b > a) graph.addEdge(Graph.edge(`${this.ids[a]}-${this.ids[b]}`, this.ids[a], this.ids[b]));
            }
        });
        return graph;
    }
}

const builder = (options?: GenerationOptions) =>
    new Builder(options?.seed === undefined ? Math.random : seededRandom(options.seed));

/** Whether a random family should be made connected */
const wantsConnected = (options?: GenerationOptions) => options?.connected ?? true;

/** Up to `m` new distinct edges from `pick`, by rejection (gives up after many misses, near the maximum) */
function randomEdges(b: Builder, m: number, pick: () => [number, number]): void {
    let added = 0;
    let attempts = 0;
    while (added < m && attempts < m * 50 + 100) {
        const [u, v] = pick();
        if (b.edge(u, v)) added++;
        attempts++;
    }
}

/**
 * Graph generators. All return simple undirected graphs (no loops or
 * parallel edges). Random ones take a `seed` for reproducibility.
 */
export class GraphGen {
    /*
        CLASSICS
    */

    /**
     * Every node links to one other node picked at random (a random
     * functional graph, undirected): about n edges, typically several
     * components, each a tree with one cycle
     */
    public static weakSparse(size: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        b.nodes(size);
        if (size < 2) return b.build();
        for (let i = 0; i < size; i++) {
            let j = b.int(size - 1);
            if (j >= i) j++;
            b.edge(i, j);
        }
        return b.build();
    }

    /** The complete graph: every pair of nodes joined once */
    public static dense(size: number): Graph {
        const b = builder();
        b.nodes(size);
        for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) b.edge(i, j);
        return b.build();
    }

    public static debug(): Graph {
        const b = builder();
        b.node('1', { x: 250, y: 250 });
        b.node('2', { x: -250, y: -250 });
        b.edge(0, 1);
        return b.build();
    }

    /*
        LATTICES
    */

    /** A width × height square lattice; nodes are named `x_y` */
    public static grid(width: number, height: number): Graph {
        const b = builder();
        const at = (x: number, y: number) => x * height + y;
        for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) b.node(`${x}_${y}`, { x, y });
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                if (x > 0) b.edge(at(x, y), at(x - 1, y));
                if (y > 0) b.edge(at(x, y), at(x, y - 1));
            }
        }
        return b.build();
    }

    /** A square lattice wrapped around both ways (every node has degree 4) */
    public static torus(width: number, height: number): Graph {
        const b = builder();
        const at = (x: number, y: number) => ((x + width) % width) * height + ((y + height) % height);
        for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) b.node(`${x}_${y}`);
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                b.edge(at(x, y), at(x + 1, y));
                b.edge(at(x, y), at(x, y + 1));
            }
        }
        return b.build();
    }

    /** A triangular lattice: a square lattice with one diagonal per cell (degree 6 inside) */
    public static triangular(width: number, height: number): Graph {
        const b = builder();
        const at = (x: number, y: number) => x * height + y;
        for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) b.node(`${x}_${y}`);
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                if (x > 0) b.edge(at(x, y), at(x - 1, y));
                if (y > 0) b.edge(at(x, y), at(x, y - 1));
                if (x > 0 && y > 0) b.edge(at(x, y), at(x - 1, y - 1));
            }
        }
        return b.build();
    }

    /**
     * A honeycomb (hexagonal) lattice, as a brick wall: rows of nodes, with
     * every other vertical link (degree 3 inside)
     */
    public static honeycomb(width: number, height: number): Graph {
        const b = builder();
        const at = (x: number, y: number) => x * height + y;
        for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) b.node(`${x}_${y}`);
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                if (x > 0) b.edge(at(x, y), at(x - 1, y));
                if (y > 0 && (x + y) % 2 === 0) b.edge(at(x, y), at(x, y - 1));
            }
        }
        return b.build();
    }

    /** The d-dimensional hypercube: 2^d nodes, joined when their labels differ in one bit */
    public static hypercube(dimensions: number): Graph {
        const b = builder();
        const n = 1 << dimensions;
        for (let i = 0; i < n; i++) b.node(i.toString(2).padStart(dimensions, '0'));
        for (let i = 0; i < n; i++) for (let bit = 0; bit < dimensions; bit++) b.edge(i, i ^ (1 << bit));
        return b.build();
    }

    /**
     * The Sierpiński triangle graph of a given level: level 0 is a triangle;
     * each level is three copies of the last, sharing corners.
     * 3(3^level + 1) / 2 nodes.
     */
    public static sierpinski(level: number): Graph {
        const b = builder();
        // Points on a doubled integer lattice, so shared corners coincide exactly
        const index = new Map<string, number>();
        const point = (x: number, y: number) => {
            const key = `${x},${y}`;
            let i = index.get(key);
            if (i === undefined) {
                i = b.node(undefined, { x, y });
                index.set(key, i);
            }
            return i;
        };
        const triangle = (x: number, y: number, size: number, depth: number) => {
            if (depth === 0) {
                const a = point(x, y);
                const c = point(x + 2 * size, y);
                const d = point(x + size, y + size);
                b.edge(a, c);
                b.edge(c, d);
                b.edge(d, a);
                return;
            }
            const half = size / 2;
            triangle(x, y, half, depth - 1);
            triangle(x + size, y, half, depth - 1);
            triangle(x + half, y + half, half, depth - 1);
        };
        triangle(0, 0, 2 ** level, level);
        return b.build();
    }

    /*
        TREES AND STARS
    */

    /**
     * A star: one hub with `nodes - 1` leaves
     * @param edgeLength radius the leaves are placed at
     */
    public static dandelion(nodes: number, edgeLength = 100): Graph {
        const b = builder();
        b.node('hub', { x: 0, y: 0 });
        const petals = nodes - 1;
        for (let i = 0; i < petals; i++) {
            const angle = (2 * Math.PI * i) / petals;
            b.edge(0, b.node(`p${i}`, { x: edgeLength * Math.cos(angle), y: edgeLength * Math.sin(angle) }));
        }
        return b.build();
    }

    /**
     * A wheel: a hub joined to every node of a closed rim
     * @param edgeLength radius of the rim
     */
    public static wagonWheel(nodes: number, edgeLength = 100): Graph {
        const b = builder();
        b.node('hub', { x: 0, y: 0 });
        const rim = nodes - 1;
        for (let i = 0; i < rim; i++) {
            const angle = (2 * Math.PI * i) / rim;
            const node = b.node(`r${i}`, { x: edgeLength * Math.cos(angle), y: edgeLength * Math.sin(angle) });
            b.edge(0, node);
            if (i > 0) b.edge(node - 1, node);
        }
        if (rim >= 3) b.edge(1, rim);
        return b.build();
    }

    /** A complete k-ary tree, filled breadth-first up to `nodes` nodes */
    public static kAryTree(nodes: number, branching: number): Graph {
        const b = builder();
        b.nodes(nodes);
        for (let i = 1; i < nodes; i++) b.edge(i, Math.floor((i - 1) / Math.max(1, branching)));
        return b.build();
    }

    /** A tree drawn uniformly from all labelled trees on `nodes` nodes (via a random Prüfer sequence) */
    public static randomTree(nodes: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        b.nodes(nodes);
        if (nodes < 2) return b.build();
        const prufer = Array.from({ length: nodes - 2 }, () => b.int(nodes));
        const degree = new Int32Array(nodes).fill(1);
        for (const v of prufer) degree[v]++;
        // Decode in O(n log n) with a min-heap of current leaves
        const leaves: number[] = [];
        const push = (v: number) => {
            leaves.push(v);
            let i = leaves.length - 1;
            while (i > 0 && leaves[(i - 1) >> 1] > leaves[i]) {
                [leaves[i], leaves[(i - 1) >> 1]] = [leaves[(i - 1) >> 1], leaves[i]];
                i = (i - 1) >> 1;
            }
        };
        const pop = () => {
            const top = leaves[0];
            const last = leaves.pop()!;
            if (leaves.length) {
                leaves[0] = last;
                let i = 0;
                for (;;) {
                    const l = 2 * i + 1;
                    const r = l + 1;
                    let m = i;
                    if (l < leaves.length && leaves[l] < leaves[m]) m = l;
                    if (r < leaves.length && leaves[r] < leaves[m]) m = r;
                    if (m === i) break;
                    [leaves[i], leaves[m]] = [leaves[m], leaves[i]];
                    i = m;
                }
            }
            return top;
        };
        for (let v = 0; v < nodes; v++) if (degree[v] === 1) push(v);
        for (const v of prufer) {
            b.edge(pop(), v);
            if (--degree[v] === 1) push(v);
        }
        b.edge(pop(), pop());
        return b.build();
    }

    /*
        RANDOM FAMILIES
    */

    /** Erdős–Rényi G(n, m): `nodes · avgDegree / 2` edges between uniformly random pairs */
    public static erdosRenyi(nodes: number, avgDegree: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        b.nodes(nodes);
        const m = Math.min(Math.round((nodes * avgDegree) / 2), (nodes * (nodes - 1)) / 2);
        randomEdges(b, m, () => [b.int(nodes), b.int(nodes)]);
        if (wantsConnected(options)) b.connect();
        return b.build();
    }

    /**
     * Barabási–Albert preferential attachment: each new node links to `m`
     * existing nodes, chosen in proportion to their degree. Scale-free: a few
     * big hubs, a long tail of low-degree nodes. Always connected.
     */
    public static barabasiAlbert(nodes: number, m: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        m = Math.max(1, Math.min(m, nodes - 1));
        // Every edge end, so a uniform pick from it is a degree-proportional pick of a node
        const ends: number[] = [];
        const seed = Math.min(nodes, m + 1);
        b.nodes(seed);
        for (let i = 0; i < seed; i++) {
            for (let j = i + 1; j < seed; j++) {
                b.edge(i, j);
                ends.push(i, j);
            }
        }
        for (let v = seed; v < nodes; v++) {
            b.node();
            const targets = new Set<number>();
            while (targets.size < m) targets.add(ends[b.int(ends.length)]);
            for (const t of targets) {
                b.edge(v, t);
                ends.push(v, t);
            }
        }
        return b.build();
    }

    /**
     * Watts–Strogatz small world: a ring where each node links to its `k`
     * nearest neighbours, with each link rewired to a random node with
     * probability `beta`. Low β keeps the ring's local clustering; a little
     * rewiring already makes paths short.
     */
    public static wattsStrogatz(nodes: number, k: number, beta: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        b.nodes(nodes);
        const half = Math.max(1, Math.min(Math.floor(k / 2), Math.floor((nodes - 1) / 2)));
        for (let i = 0; i < nodes; i++) for (let j = 1; j <= half; j++) b.edge(i, (i + j) % nodes);
        if (beta > 0) {
            for (let j = 1; j <= half; j++) {
                for (let i = 0; i < nodes; i++) {
                    const t = (i + j) % nodes;
                    if (b.random() >= beta || !b.has(i, t) || b.adjacency[i].length >= nodes - 1) continue;
                    let u = b.int(nodes);
                    while (u === i || b.has(i, u)) u = b.int(nodes);
                    b.unlink(i, t);
                    b.edge(i, u);
                }
            }
        }
        if (wantsConnected(options)) b.connect();
        return b.build();
    }

    /**
     * Random geometric graph: nodes scattered in a unit square, joined when
     * closer than the radius that gives `avgDegree` neighbours on average.
     * Spatial and mostly planar-looking: a layout should recover the square.
     */
    public static randomGeometric(nodes: number, avgDegree: number, options?: GenerationOptions): Graph {
        const b = builder(options);
        const xs = new Float64Array(nodes);
        const ys = new Float64Array(nodes);
        for (let i = 0; i < nodes; i++) {
            xs[i] = b.random();
            ys[i] = b.random();
            b.node(undefined, { x: xs[i] * 1000, y: ys[i] * 1000 });
        }
        const radius = Math.sqrt(avgDegree / (Math.PI * Math.max(1, nodes)));
        // Bucket into cells one radius wide: neighbours are in the 3 × 3 block around
        const cells = Math.max(1, Math.floor(1 / radius));
        const buckets = new Map<number, number[]>();
        const cellOf = (v: number) => Math.min(cells - 1, Math.floor(v * cells));
        for (let i = 0; i < nodes; i++) {
            const key = cellOf(xs[i]) * cells + cellOf(ys[i]);
            (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(i);
        }
        const r2 = radius * radius;
        for (let i = 0; i < nodes; i++) {
            const cx = cellOf(xs[i]);
            const cy = cellOf(ys[i]);
            for (let gx = Math.max(0, cx - 1); gx <= Math.min(cells - 1, cx + 1); gx++) {
                for (let gy = Math.max(0, cy - 1); gy <= Math.min(cells - 1, cy + 1); gy++) {
                    for (const j of buckets.get(gx * cells + gy) ?? []) {
                        if (j > i && (xs[i] - xs[j]) ** 2 + (ys[i] - ys[j]) ** 2 <= r2) b.edge(i, j);
                    }
                }
            }
        }
        if (wantsConnected(options)) b.connect();
        return b.build();
    }

    /**
     * Stochastic block model (planted partition): `communities` groups of
     * near-equal size; each node has about `inDegree` neighbours in its own
     * group and `outDegree` in others. Nodes are named `group:index`, so a
     * community detector's result can be checked against them.
     */
    public static stochasticBlock(
        nodes: number,
        communities: number,
        { inDegree = 6, outDegree = 0.3 }: { inDegree?: number; outDegree?: number } = {},
        options?: GenerationOptions
    ): Graph {
        const b = builder(options);
        communities = Math.max(1, Math.min(communities, nodes));
        const groups: number[][] = Array.from({ length: communities }, () => []);
        for (let i = 0; i < nodes; i++) {
            const g = i % communities;
            groups[g].push(b.node(`${g}:${groups[g].length}`));
        }
        for (const group of groups) {
            const s = group.length;
            const m = Math.min(Math.round((s * inDegree) / 2), (s * (s - 1)) / 2);
            randomEdges(b, m, () => [group[b.int(s)], group[b.int(s)]]);
        }
        if (communities > 1) {
            const group = (v: number) => v % communities;
            randomEdges(b, Math.round((nodes * outDegree) / 2), () => {
                const u = b.int(nodes);
                let v = b.int(nodes);
                while (group(v) === group(u)) v = b.int(nodes);
                return [u, v];
            });
        }
        if (wantsConnected(options)) b.connect();
        return b.build();
    }

    /**
     * A ring of cliques: cliques of `cliqueSize` nodes, each joined to the
     * next by a single edge. The textbook case for community detection (and
     * for coarsening: each clique should collapse to one node).
     */
    public static ringOfCliques(nodes: number, cliqueSize: number): Graph {
        const b = builder();
        const size = Math.max(2, cliqueSize);
        const count = Math.max(1, Math.round(nodes / size));
        for (let c = 0; c < count; c++) {
            const first = b.size;
            for (let i = 0; i < size; i++) b.node(`${c}:${i}`);
            for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) b.edge(first + i, first + j);
        }
        if (count > 1) for (let c = 0; c < count; c++) b.edge(c * size + size - 1, ((c + 1) % count) * size);
        return b.build();
    }
}
