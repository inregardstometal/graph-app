import { GraphHierarchy, type IndexedGraph } from '../GraphHierarchy';
import { MultilevelCoarsener } from '../MultilevelCoarsener';
import { coarseningAlgorithms, getCoarseningAlgorithm } from '../registry';
import { HeavyEdgeMatching } from './HeavyEdgeMatching';
import { LouvainCommunities, louvainModularity } from './LouvainCommunities';
import { StructuralFolding } from './StructuralFolding';

/** A graph from "a-b" edge strings */
const graphOf = (...pairs: string[]): IndexedGraph => {
    const ids: string[] = [];
    const index = new Map<string, number>();
    const at = (id: string) => {
        if (!index.has(id)) {
            index.set(id, ids.length);
            ids.push(id);
        }
        return index.get(id)!;
    };
    const edges = pairs.map((p, i) => {
        const [s, t] = p.split('-');
        return { id: `e${i}`, source: at(s), target: at(t) };
    });
    return { ids, edges };
};

const clique = (prefix: string, n: number) => {
    const pairs: string[] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push(`${prefix}${i}-${prefix}${j}`);
    return pairs;
};

/** Groups (as sorted member id lists) an algorithm proposes for a graph */
const proposals = (algorithm: { coarsen: StructuralFolding['coarsen'] }, graph: IndexedGraph, options = {}) => {
    const view = new GraphHierarchy(graph).view();
    const result = algorithm.coarsen({ graph: view }, options);
    return result.groups.map((g) => ({ members: g.members.map((i) => view.ids[i]).sort(), label: g.label }));
};

describe('registry', () => {
    it('offers the coarsening algorithms by id', () => {
        expect(coarseningAlgorithms().map((a) => a.id)).toEqual(['fold', 'louvain', 'matching']);
        expect(getCoarseningAlgorithm('louvain')).toBeInstanceOf(LouvainCommunities);
    });
});

describe('StructuralFolding', () => {
    it('folds a hub’s leaves into it', () => {
        const star = graphOf('h-a', 'h-b', 'h-c', 'h-d', 'h-e');
        expect(proposals(new StructuralFolding(), star)).toEqual([{ members: ['a', 'b', 'c', 'd', 'e', 'h'], label: 'h +5' }]);
    });

    it('folds runs of degree-2 nodes, keeping their ends', () => {
        // A triangle x-y-z with a tail z-p-q-r-y: p, q, r form a chain
        const g = graphOf('x-y', 'y-z', 'z-x', 'z-p', 'p-q', 'q-r', 'r-y');
        expect(proposals(new StructuralFolding(), g, { foldLeaves: false })).toEqual([
            { members: ['p', 'q', 'r'], label: 'Chain of 3' },
        ]);
    });

    it('respects the minimum leaves per hub', () => {
        const g = graphOf('h-a', 'h-b', 'h-x', 'x-y', 'y-h', 'k-z', 'k-x', 'k-y');
        // h has two leaves, k has one
        const groups = proposals(new StructuralFolding(), g, { minLeaves: 2, foldChains: false });
        expect(groups).toEqual([{ members: ['a', 'b', 'h'], label: 'h +2' }]);
    });

    it('peels a tree level by level down to one node', () => {
        // A complete binary tree of depth 3
        const pairs: string[] = [];
        for (let i = 1; i < 8; i++) pairs.push(`n${i}-n${2 * i}`, `n${i}-n${2 * i + 1}`);
        const h = new GraphHierarchy(graphOf(...pairs));
        const levels = new MultilevelCoarsener(new StructuralFolding(), { maxLevels: 10, minNodes: 1, minReduction: 0 }).run(h);
        expect(h.view().nodes).toHaveLength(1);
        expect(h.view().nodes[0].leafCount).toBe(15);
        expect(levels.length).toBeGreaterThan(1);
    });
});

describe('LouvainCommunities', () => {
    const barbell = graphOf(...clique('a', 5), ...clique('b', 5), 'a0-b0');

    it('finds the two cliques of a barbell', () => {
        const groups = proposals(new LouvainCommunities(), barbell);
        expect(groups.map((g) => g.members)).toEqual(
            expect.arrayContaining([
                ['a0', 'a1', 'a2', 'a3', 'a4'],
                ['b0', 'b1', 'b2', 'b3', 'b4'],
            ])
        );
        expect(groups).toHaveLength(2);
    });

    it('reports modularity, and the coarse graph keeps it exactly (aggregation is lossless)', () => {
        const h = new GraphHierarchy(barbell);
        const view = h.view();
        const result = new LouvainCommunities().coarsen({ graph: view });
        const q = result.details?.Modularity as number;
        // Two 10-edge cliques joined by one edge: Q = 2 (10/21 − (21/42)²) ≈ 0.452
        expect(q).toBeCloseTo(0.4524, 3);

        // Exact modularity of that partition on the ground truth
        const labels = new Int32Array(view.nodes.length).fill(-1);
        result.groups.forEach((g, c) => g.members.forEach((i) => (labels[i] = c)));
        const exact = louvainModularity(view, labels);
        expect(exact).toBeCloseTo(q, 4);

        // Group the communities; with each group its own community the
        // coarse graph has exactly the same modularity
        for (const g of result.groups) h.group(g.members.map((i) => view.ids[i]));
        const coarse = h.view();
        expect(louvainModularity(coarse, coarse.nodes.map((_, i) => i))).toBeCloseTo(exact, 10);
    });

    it('builds the community hierarchy over levels, and stops when merging would lower modularity', () => {
        // Four cliques in a ring: communities, then nothing worth merging at γ = 1
        const ring = graphOf(...clique('a', 5), ...clique('b', 5), ...clique('c', 5), ...clique('d', 5), 'a0-b0', 'b1-c0', 'c1-d0', 'd1-a1');
        const h = new GraphHierarchy(ring);
        const levels = new MultilevelCoarsener(new LouvainCommunities(), { maxLevels: 5, minNodes: 1, minReduction: 0 }).run(h);
        expect(levels[0].nodesAfter).toBe(4);
        expect(h.view().nodes.every((n) => n.leafCount === 5)).toBe(true);
    });

    it('is reproducible from its seed', () => {
        const g = graphOf(...clique('a', 4), ...clique('b', 4), ...clique('c', 4), 'a0-b0', 'b1-c0', 'c1-a1', 'a2-c2');
        expect(proposals(new LouvainCommunities(), g, { seed: 7 })).toEqual(proposals(new LouvainCommunities(), g, { seed: 7 }));
    });
});

describe('HeavyEdgeMatching', () => {
    it('pairs neighbours, roughly halving the graph', () => {
        const path = graphOf('a-b', 'b-c', 'c-d', 'd-e', 'e-f');
        const groups = proposals(new HeavyEdgeMatching(), path);
        expect(groups.every((g) => g.members.length === 2)).toBe(true);
        expect(groups.length).toBeGreaterThanOrEqual(2);
    });

    it('prefers the heaviest edge', () => {
        // Grouping x and y makes a stand-in edge {x,y} — z of weight 2. The
        // group and z are the least connected, so they're visited first.
        const h = new GraphHierarchy(
            graphOf('x-z', 'y-z', 'x-y', 'x-a', 'z-b', 'a-b', 'a-c', 'b-c', 'c-d', 'a-d', 'b-d')
        );
        h.group(['x', 'y']);
        const view = h.view();
        const result = new HeavyEdgeMatching().coarsen({ graph: view }, { normalize: false });
        expect(result.groups.map((g) => g.members.map((i) => view.ids[i]).sort())).toContainEqual(['group:1', 'z']);
    });

    it('reaches a handful of nodes in about log₂ n levels', () => {
        const pairs: string[] = [];
        for (let r = 0; r < 8; r++)
            for (let c = 0; c < 8; c++) {
                if (c < 7) pairs.push(`${r}_${c}-${r}_${c + 1}`);
                if (r < 7) pairs.push(`${r}_${c}-${r + 1}_${c}`);
            }
        const h = new GraphHierarchy(graphOf(...pairs));
        const levels = new MultilevelCoarsener(new HeavyEdgeMatching(), { maxLevels: 20, minNodes: 4, minReduction: 0.05 }).run(h);
        expect(h.view().nodes.length).toBeLessThanOrEqual(8);
        expect(levels.length).toBeLessThanOrEqual(8);
    });
});
