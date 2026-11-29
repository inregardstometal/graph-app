import { FRLayout, GraphGen, Graph, indexEdges } from 'Graph';
import { coloringOptions, computeNodeScores, isDynamicColoring } from './nodeColoring';

const setup = (graph: Graph) => {
    const layout = new FRLayout(graph);
    layout.randomize();
    layout.advanceBy(5);
    const input = {
        nodes: layout.nodeList,
        edges: indexEdges(
            layout.nodeList.map((n) => n.id),
            layout.snapshot().edges.map((e) => e.data)
        ),
    };
    return { layout, input };
};

describe('node coloring', () => {
    it('has no scores for static colorings', () => {
        const { layout, input } = setup(GraphGen.grid(3, 3));
        expect(isDynamicColoring('degree')).toBe(false);
        expect(computeNodeScores('degree', 'crossings', layout, input)).toBeNull();
        expect(computeNodeScores('none', 'crossings', layout, input)).toBeNull();
    });

    it('computes heat in [0, 1] for every dynamic coloring', () => {
        const { layout, input } = setup(GraphGen.weakSparse(40));
        for (const option of coloringOptions.filter((o) => isDynamicColoring(o.value))) {
            const scores = computeNodeScores(option.value, 'crossings', layout, input)!;
            expect(scores.heat.length).toBe(40);
            for (const h of scores.heat) {
                if (!Number.isNaN(h)) {
                    expect(h).toBeGreaterThanOrEqual(0);
                    expect(h).toBeLessThanOrEqual(1);
                }
            }
        }
    });

    it('squeeze is 1 − balance, hottest where forces cancel most', () => {
        const { layout, input } = setup(GraphGen.weakSparse(30));
        const scores = computeNodeScores('squeeze', 'crossings', layout, input)!;
        const balance = layout.nodeSignals.balance;
        scores.raw.forEach((v, i) => expect(v).toBeCloseTo(1 - balance[i], 12));
        const hottest = scores.heat.indexOf(Math.max(...scores.heat));
        expect(balance[hottest]).toBe(Math.min(...balance));
    });

    it('makes poorly preserved nodes hot (preservation is higher-is-better)', () => {
        const { layout, input } = setup(GraphGen.weakSparse(40));
        const scores = computeNodeScores('preservation', 'crossings', layout, input)!;
        const defined = [...scores.raw.keys()].filter((i) => !Number.isNaN(scores.raw[i]));
        const worst = defined.reduce((a, b) => (scores.raw[b] < scores.raw[a] ? b : a));
        // Hottest, though not necessarily 1: tied values rank at the cold end
        // of their group, so a group tied for worst sits a little below 1
        expect(scores.heat[worst]).toBe(Math.max(...scores.heat.filter((h) => !Number.isNaN(h))));
    });

    it('leaves nodes without a value undefined (grey)', () => {
        // Node c is isolated: no neighbourhood to preserve
        const graph = new Graph({
            nodes: ['a', 'b', 'c'].map((id) => Graph.node(id)),
            edges: [Graph.edge('e', 'a', 'b')],
        });
        const { layout, input } = setup(graph);
        const scores = computeNodeScores('preservation', 'crossings', layout, input)!;
        expect(scores.heat[2]).toBeNaN();
    });
});
