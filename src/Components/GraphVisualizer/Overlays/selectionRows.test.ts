import type { ViewGraph } from '../Rendering/GraphView';
import { defaultSelectionQuery, kindCounts, querySelection, selectionRows } from './selectionRows';

// A path n0 - n1 - n2 - n10, where n1 is a group of 3
const graph: ViewGraph = {
    ids: ['n0', 'n1', 'n2', 'n10'],
    edges: [
        { id: 'a', source: 0, target: 1, weight: 2, synthetic: true },
        { id: 'b', source: 1, target: 2 },
        { id: 'c', source: 2, target: 3 },
    ],
    degrees: [1, 2, 2, 1],
    positions: new Float64Array(8),
    nodes: [
        { kind: 'node', label: 'Alpha', leafCount: 1 },
        { kind: 'group', label: 'Group 1', leafCount: 3, height: 1 },
        { kind: 'node', label: 'n2', leafCount: 1 },
        { kind: 'node', label: 'n10', leafCount: 1 },
    ],
};

describe('selection summary rows', () => {
    const rows = selectionRows(graph, [0, 1, 2, 3], [0, 2]);

    it('describes picked nodes, groups and edges', () => {
        expect(kindCounts(rows)).toEqual({ all: 6, node: 3, group: 1, edge: 2 });
        const edge = rows.find((r) => r.id === 'a')!;
        expect(edge).toMatchObject({ kind: 'edge', label: 'Alpha — Group 1', degree: 1, size: 2 });
        expect(rows.find((r) => r.id === 'n1')).toMatchObject({ kind: 'group', size: 3, degree: 2 });
    });

    it('searches labels and ids, every word, ignoring case', () => {
        const q = (search: string) => querySelection(rows, { ...defaultSelectionQuery, search }).map((r) => r.id);
        expect(q('alpha')).toEqual(['n0', 'a']);
        expect(q('ALPHA group')).toEqual(['a']);
        // The edge n2 — n10 matches too
        expect(q('n1')).toEqual(['n1', 'c', 'n10']);
    });

    it('filters by kind and sorts, with numbers in numeric order', () => {
        const nodes = querySelection(rows, { ...defaultSelectionQuery, kind: 'node' }).map((r) => r.id);
        expect(nodes).toEqual(['n0', 'n2', 'n10']);
        const bySize = querySelection(rows, { ...defaultSelectionQuery, sort: 'size', descending: true }).map((r) => r.id);
        expect(bySize.slice(0, 2)).toEqual(['n1', 'a']);
    });
});
