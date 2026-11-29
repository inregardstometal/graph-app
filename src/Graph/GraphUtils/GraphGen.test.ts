import type { Graph } from '../Graphs';
import { GraphGen } from './GraphGen';

/** Node count, edge count, degrees, components; and checks the graph is simple and well formed */
function inspect(graph: Graph) {
    const ids = graph.nodes.map((n) => n.data.id);
    expect(new Set(ids).size).toBe(ids.length);
    const index = new Map(ids.map((id, i) => [id, i]));
    const degree: number[] = Array.from({ length: ids.length }, () => 0);
    const pairs = new Set<string>();
    const parent = ids.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (const { data } of graph.edges) {
        const a = index.get(data.source)!;
        const b = index.get(data.target)!;
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        expect(a).not.toBe(b);
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        expect(pairs.has(key)).toBe(false);
        pairs.add(key);
        degree[a]++;
        degree[b]++;
        parent[find(a)] = find(b);
    }
    expect(new Set(graph.edges.map((e) => e.data.id)).size).toBe(graph.edges.length);
    const components = new Set(ids.map((_, i) => find(i))).size;
    return { n: ids.length, m: graph.edges.length, degree, components, maxDegree: Math.max(0, ...degree) };
}

describe('GraphGen classics', () => {
    it('makes a simple complete graph', () => {
        expect(inspect(GraphGen.dense(10))).toMatchObject({ n: 10, m: 45, components: 1 });
    });

    it('makes sparse random graphs without repeated edges', () => {
        const { n, m } = inspect(GraphGen.weakSparse(300, { seed: 1 }));
        expect(n).toBe(300);
        expect(m).toBeGreaterThan(200);
        expect(m).toBeLessThanOrEqual(300);
    });

    it('keeps grid node names', () => {
        const grid = GraphGen.grid(4, 3);
        expect(inspect(grid)).toMatchObject({ n: 12, m: 4 * 2 + 3 * 3, components: 1 });
        expect(grid.nodes.some((n) => n.data.id === '3_2')).toBe(true);
    });

    it('makes stars and wheels of exactly the requested size, with closed rims', () => {
        expect(inspect(GraphGen.dandelion(400))).toMatchObject({ n: 400, m: 399, maxDegree: 399 });
        const wheel = inspect(GraphGen.wagonWheel(400));
        expect(wheel).toMatchObject({ n: 400, m: 2 * 399 });
        expect(wheel.degree.slice(1).every((d) => d === 3)).toBe(true);
    });
});

describe('GraphGen lattices', () => {
    it('wraps a torus so every node has degree 4', () => {
        const t = inspect(GraphGen.torus(6, 5));
        expect(t).toMatchObject({ n: 30, m: 60 });
        expect(t.degree.every((d) => d === 4)).toBe(true);
    });

    it('gives triangular and honeycomb lattices their interior degrees', () => {
        expect(inspect(GraphGen.triangular(10, 10)).maxDegree).toBe(6);
        const h = inspect(GraphGen.honeycomb(10, 10));
        expect(h.maxDegree).toBe(3);
        expect(h.components).toBe(1);
    });

    it('builds hypercubes', () => {
        const q = inspect(GraphGen.hypercube(5));
        expect(q).toMatchObject({ n: 32, m: 80, components: 1 });
        expect(q.degree.every((d) => d === 5)).toBe(true);
    });

    it('builds Sierpiński triangles of the right size', () => {
        for (const level of [0, 1, 2, 4]) {
            const s = inspect(GraphGen.sierpinski(level));
            expect(s.n).toBe((3 * (3 ** level + 1)) / 2);
            expect(s.m).toBe(3 ** (level + 1));
            expect(s.components).toBe(1);
        }
    });
});

describe('GraphGen trees', () => {
    it('makes random trees: connected, n − 1 edges', () => {
        for (const seed of [1, 2, 3]) expect(inspect(GraphGen.randomTree(500, { seed }))).toMatchObject({ n: 500, m: 499, components: 1 });
        expect(inspect(GraphGen.randomTree(2))).toMatchObject({ n: 2, m: 1 });
    });

    it('fills k-ary trees level by level', () => {
        const t = inspect(GraphGen.kAryTree(40, 3));
        expect(t).toMatchObject({ n: 40, m: 39, components: 1 });
        expect(t.degree[0]).toBe(3);
        expect(t.maxDegree).toBe(4);
    });
});

describe('GraphGen random families', () => {
    it('is reproducible from a seed', () => {
        const ids = (g: Graph) => g.edges.map((e) => e.data.id).join();
        expect(ids(GraphGen.erdosRenyi(200, 4, { seed: 7 }))).toBe(ids(GraphGen.erdosRenyi(200, 4, { seed: 7 })));
        expect(ids(GraphGen.erdosRenyi(200, 4, { seed: 7 }))).not.toBe(ids(GraphGen.erdosRenyi(200, 4, { seed: 8 })));
    });

    it('gives Erdős–Rényi graphs the requested average degree, joined into one piece', () => {
        const g = inspect(GraphGen.erdosRenyi(1000, 3, { seed: 1 }));
        expect(g.components).toBe(1);
        expect((2 * g.m) / g.n).toBeGreaterThan(2.9);
        expect((2 * g.m) / g.n).toBeLessThan(3.3);
        expect(inspect(GraphGen.erdosRenyi(1000, 1, { seed: 1, connected: false })).components).toBeGreaterThan(1);
    });

    it('grows hubs by preferential attachment', () => {
        const g = inspect(GraphGen.barabasiAlbert(2000, 2, { seed: 3 }));
        expect(g).toMatchObject({ n: 2000, components: 1 });
        expect(g.m).toBe(3 + 2 * 1997);
        // A uniform random graph of the same density would top out near degree 12
        expect(g.maxDegree).toBeGreaterThan(40);
    });

    it('keeps a Watts–Strogatz ring regular without rewiring, and its edge count with it', () => {
        const ring = inspect(GraphGen.wattsStrogatz(100, 6, 0, { seed: 1 }));
        expect(ring.degree.every((d) => d === 6)).toBe(true);
        const rewired = inspect(GraphGen.wattsStrogatz(100, 6, 0.3, { seed: 1 }));
        expect(rewired.m).toBe(300);
        expect(rewired.degree.some((d) => d !== 6)).toBe(true);
    });

    it('joins nearby points in random geometric graphs', () => {
        const graph = GraphGen.randomGeometric(1500, 8, { seed: 2, connected: false });
        const g = inspect(graph);
        expect((2 * g.m) / g.n).toBeGreaterThan(6.5);
        expect((2 * g.m) / g.n).toBeLessThan(8.5);
        // Every edge is short: within the radius (on the 1000-unit square)
        const pos = new Map(graph.nodes.map((n) => [n.data.id, n.position!]));
        const radius = 1000 * Math.sqrt(8 / (Math.PI * 1500));
        for (const { data } of graph.edges) {
            const a = pos.get(data.source)!;
            const b = pos.get(data.target)!;
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThanOrEqual(radius + 1e-6);
        }
    });

    it('plants communities: far more edges inside groups than between', () => {
        const graph = GraphGen.stochasticBlock(800, 8, { inDegree: 6, outDegree: 0.6 }, { seed: 4 });
        inspect(graph);
        const group = (id: string) => id.split(':')[0];
        const inside = graph.edges.filter((e) => group(e.data.source) === group(e.data.target)).length;
        expect(inside / graph.edges.length).toBeGreaterThan(0.85);
        expect(new Set(graph.nodes.map((n) => group(n.data.id))).size).toBe(8);
    });

    it('rings cliques together', () => {
        const g = inspect(GraphGen.ringOfCliques(60, 6));
        expect(g).toMatchObject({ n: 60, m: 10 * 15 + 10, components: 1 });
    });
});
