import { Graph } from '../../Graphs';
import { Vec2D } from '../../../Utils';
import { GraphGen } from '../../GraphUtils';
import { GraphHierarchy, HeavyEdgeMatching, LouvainCommunities, StructuralFolding, type IndexedGraph } from '../../Coarsening';
import { EdgeCrossingsMetric } from '../../Metrics/Quality/EdgeCrossings';
import { BHLayout } from '../ForceDirected/BarnesHut/BHLayout';
import { FRLayout } from '../ForceDirected/FRLayout';
import { SpringLayout } from '../ForceDirected/SpringLayout';
import type { IterativeLayout } from '../IterativeLayout';
import { MultilevelLayout } from './MultilevelLayout';
import { AutoCoarsening, AutoLayoutSelector, FixedCoarsening, FixedLayoutSelector, levelStats } from './strategy';

const crossings = (layout: IterativeLayout, graph: Graph) => {
    const index = new Map(layout.nodeList.map((n, i) => [n.id, i]));
    const edges = graph.edges.map((e) => [index.get(e.data.source)!, index.get(e.data.target)!] as const);
    return new EdgeCrossingsMetric().evaluate({ nodes: layout.nodeList, edges }).value;
};

/** Run to convergence; returns the levels visited, coarsest first */
const runToEnd = (layout: MultilevelLayout, max = 50000) => {
    layout.initialize();
    const visited = [layout.currentLevel];
    for (let i = 0; i < max && !layout.advanceBy(1); i++) {
        if (layout.currentLevel !== visited[visited.length - 1]) visited.push(layout.currentLevel);
    }
    return visited;
};

/** Quick convergence for tests: few minimum iterations at every level */
const quick = (layout: IterativeLayout) => {
    if (layout instanceof FRLayout || layout instanceof SpringLayout) {
        layout.minIterations = 10;
        layout.maxIterations = 1500;
    }
};

const statsOf = (graph: IndexedGraph) => levelStats(new GraphHierarchy(graph).view(), 0);

const indexed = (graph: Graph): IndexedGraph => {
    const ids = graph.nodes.map((n) => n.data.id);
    const at = new Map(ids.map((id, i) => [id, i]));
    return { ids, edges: graph.edges.map(({ data }) => ({ id: data.id, source: at.get(data.source)!, target: at.get(data.target)! })) };
};

describe('MultilevelLayout', () => {
    it('coarsens down to a small graph, then refines level by level back to the graph itself', () => {
        const graph = GraphGen.grid(16, 16);
        const layout = new MultilevelLayout(graph, { configure: quick, coarsestSize: 20 });
        const visited = runToEnd(layout);
        const top = layout.levelCount - 1;
        expect(top).toBeGreaterThan(2);
        // Every level, coarsest to finest, once each
        expect(visited).toEqual(Array.from({ length: top + 1 }, (_, i) => top - i));
        expect(layout.converged).toBe(true);
        expect(layout.currentLevel).toBe(0);
        expect(layout.nodeList.every((n) => Number.isFinite(n.r.x) && Number.isFinite(n.r.y))).toBe(true);
    });

    it('untangles a grid that a single-level layout from a random start leaves tangled', () => {
        const graph = GraphGen.grid(14, 14);
        // Coarse levels quick, the graph itself converged properly (as in the app)
        const ml = new MultilevelLayout(graph, {
            configure: (layout, role) => {
                quick(layout);
                if (role === 'finest' && layout instanceof FRLayout) layout.minIterations = 300;
            },
        });
        runToEnd(ml);
        const bh = new BHLayout(graph);
        bh.minIterations = 300;
        bh.randomize();
        bh.advanceBy(3000);
        // A few folds can survive (Hu's method doesn't guarantee none); a
        // tangle can't
        expect(crossings(ml, graph)).toBeLessThan(crossings(bh, graph) / 10);
    });

    it('draws the original nodes around their coarse ancestor while a coarse level runs', () => {
        const graph = GraphGen.grid(12, 12);
        const layout = new MultilevelLayout(graph, { configure: quick });
        layout.initialize();
        expect(layout.currentLevel).toBe(layout.levelCount - 1);
        const coarse = layout.levelLayout!.nodeList;
        // Every original node is near some coarse node
        for (const node of layout.nodeList) {
            const nearest = Math.min(...coarse.map((c) => Math.hypot(c.r.x - node.r.x, c.r.y - node.r.y)));
            expect(nearest).toBeLessThan(layout.spacing * 3);
        }
        expect(layout.nodeSignals).toBeNull();
    });

    it('lays out a graph smaller than the coarsest size directly', () => {
        const graph = GraphGen.grid(3, 3);
        const layout = new MultilevelLayout(graph, { configure: quick });
        expect(layout.levelCount).toBe(1);
        expect(runToEnd(layout)).toEqual([0]);
    });

    it('takes positions from outside by refining the graph itself, without coarsening again', () => {
        const graph = GraphGen.grid(10, 10);
        const layout = new MultilevelLayout(graph, { configure: quick });
        layout.initialize();
        layout.nodeList.forEach((n, i) => (n.r = new Vec2D([i, -i])));
        layout.adoptPositions();
        expect(layout.currentLevel).toBe(0);
        expect(layout.nodeList[7].r.x).toBe(7);
        layout.advanceBy(1);
        expect(layout.currentLevel).toBe(0);
    });

    it('uses the coarsening and layout it is given', () => {
        const graph = GraphGen.grid(12, 12);
        const layout = new MultilevelLayout(graph, {
            coarsening: new FixedCoarsening(new LouvainCommunities()),
            layout: new FixedLayoutSelector('spring'),
            configure: quick,
        });
        layout.initialize();
        expect(layout.levelLayout).toBeInstanceOf(SpringLayout);
        expect(layout.details.Coarsening).toBe('Louvain');
    });

    it('applies new settings to the running level, and keeps coarse levels compound-aware', () => {
        const graph = GraphGen.grid(12, 12);
        const layout = new MultilevelLayout(graph, { configure: quick });
        layout.initialize();
        layout.reconfigure((l) => {
            l.compoundAware = false;
            (l as FRLayout).C = 2;
        });
        expect((layout.levelLayout as FRLayout).C).toBe(2);
        expect(layout.levelLayout!.compoundAware).toBe(true);
    });

    it('carries group masses into its coarse levels', () => {
        const graph = new Graph({
            nodes: Array.from({ length: 30 }, (_, i) => ({ data: { id: `n${i}`, mass: i === 0 ? 10 : 1 } })),
            edges: Array.from({ length: 29 }, (_, i) => ({ data: { id: `e${i}`, source: `n${i}`, target: `n${i + 1}` } })),
        });
        const layout = new MultilevelLayout(graph, { configure: quick, coarsestSize: 5 });
        layout.initialize();
        const total = layout.levelLayout!.nodeList.reduce((sum, n) => sum + n.mass, 0);
        expect(total).toBe(39);
    });
});

describe('automatic choices', () => {
    it('folds first on trees and sparse graphs', () => {
        const tree: string[] = [];
        for (let i = 1; i < 32; i++) tree.push(`n${i}-n${2 * i}`, `n${i}-n${2 * i + 1}`);
        const ids = [...new Set(tree.flatMap((p) => p.split('-')))];
        const at = new Map(ids.map((id, i) => [id, i]));
        const stats = statsOf({
            ids,
            edges: tree.map((p, i) => {
                const [s, t] = p.split('-');
                return { id: `e${i}`, source: at.get(s)!, target: at.get(t)! };
            }),
        });
        expect(new AutoCoarsening().candidates(stats)[0]).toBeInstanceOf(StructuralFolding);
    });

    it('uses Louvain first on star-like graphs, and matching on even ones', () => {
        // Two dense clusters joined through a hub that touches everything
        const star = GraphGen.dense(12);
        const hub = 'hub';
        star.addNode(Graph.node(hub));
        star.nodes.forEach((n, i) => n.data.id !== hub && star.addEdge(Graph.edge(`h${i}`, hub, n.data.id)));
        const grid = statsOf(indexed(GraphGen.grid(10, 10)));
        expect(new AutoCoarsening().candidates(grid)[0]).toBeInstanceOf(HeavyEdgeMatching);
        const hubby = { ...grid, maxDegree: 60, avgDegree: 3 };
        expect(new AutoCoarsening().candidates(hubby)[0]).toBeInstanceOf(LouvainCommunities);
    });

    it('lays out small levels exactly and large ones with Barnes–Hut', () => {
        const small = GraphGen.grid(5, 5);
        const big = GraphGen.grid(25, 25);
        const auto = new AutoLayoutSelector();
        expect(auto.create(small, 'coarsest', statsOf(indexed(small))).layout).toBeInstanceOf(FRLayout);
        const large = auto.create(big, 'finest', statsOf(indexed(big))).layout;
        expect(large).toBeInstanceOf(BHLayout);
    });
});
