import {
    BaseCoarsening,
    defaultCoarseningOptions,
    groupsFromLabels,
    type CoarseningInput,
    type CoarseningOptions,
} from './CoarseningAlgorithm';
import { GraphHierarchy, HierarchyError, type IndexedGraph } from './GraphHierarchy';
import { ManualGrouping } from './ManualGrouping';
import { MultilevelCoarsener } from './MultilevelCoarsener';
import { flattenPositioned, groupPositioned, positionMapOf, ungroupPositioned } from './positioned';

/**
 * A path a-b-c-d-e plus a chord a-c:
 *   a — b — c — d — e
 *    \______/
 */
const path: IndexedGraph = {
    ids: ['a', 'b', 'c', 'd', 'e'],
    edges: [
        { id: 'ab', source: 0, target: 1 },
        { id: 'bc', source: 1, target: 2 },
        { id: 'cd', source: 2, target: 3 },
        { id: 'de', source: 3, target: 4 },
        { id: 'ac', source: 0, target: 2 },
    ],
};

const edgesOf = (h: GraphHierarchy) =>
    h
        .view()
        .edges.map((e) => `${h.view().ids[e.source]}-${h.view().ids[e.target]}:${e.weight}${e.synthetic ? '*' : ''}`)
        .sort();

describe('GraphHierarchy', () => {
    it('shows the ground truth unchanged when flat', () => {
        const h = new GraphHierarchy(path);
        const view = h.view();
        expect(view.ids).toEqual(path.ids);
        expect(view.edges.map((e) => e.id)).toEqual(path.edges.map((e) => e.id));
        expect(view.edges.every((e) => !e.synthetic && e.weight === 1)).toBe(true);
        expect(h.isFlat).toBe(true);
    });

    it('folds a group into one node with stand-in edges that remember what they replace', () => {
        const h = new GraphHierarchy(path);
        const g = h.group(['a', 'b', 'c'], { label: 'abc' });
        const view = h.view();
        expect(view.ids).toEqual([g, 'd', 'e']);
        expect(view.nodes[0]).toMatchObject({ kind: 'group', label: 'abc', leafCount: 3, height: 1, childCount: 3 });
        // ab, bc, ac are inside; cd becomes a stand-in; de is untouched
        expect(edgesOf(h)).toEqual(['d-e:1', `${g}-d:1*`]);
        expect(view.edges.find((e) => e.synthetic)?.members).toEqual(['cd']);
        expect(h.internalEdges(g).sort()).toEqual(['ab', 'ac', 'bc']);
    });

    it('aggregates parallel edges between groups into one weighted stand-in', () => {
        const h = new GraphHierarchy(path);
        const left = h.group(['a', 'b']);
        const right = h.group(['c', 'd']);
        // bc and ac both cross from {a, b} to {c, d}
        expect(edgesOf(h)).toEqual([`${left}-${right}:2*`, `${right}-e:1*`]);
    });

    it('nests groups, and ungroups one level at a time', () => {
        const h = new GraphHierarchy(path);
        const inner = h.group(['a', 'b']);
        const outer = h.group([inner, 'c']);
        expect(h.view().ids).toEqual([outer, 'd', 'e']);
        expect(h.heightOf(outer)).toBe(2);
        expect(h.depth).toBe(2);
        expect(h.leavesOf(outer)).toEqual(['a', 'b', 'c']);
        expect(h.rootOf('a')).toBe(outer);
        expect(h.ancestorsOf('a')).toEqual([inner, outer]);

        expect(h.ungroup(outer)).toEqual([inner, 'c']);
        expect(h.view().ids).toEqual([inner, 'c', 'd', 'e']);
        h.ungroup(inner);
        expect(h.view().edges.map((e) => e.id)).toEqual(path.edges.map((e) => e.id));
    });

    it('flattens back to the ground truth from any depth', () => {
        const h = new GraphHierarchy(path);
        h.group([h.group(['a', 'b']), h.group(['d', 'e'])]);
        h.flatten();
        expect(h.isFlat).toBe(true);
        expect(h.view().ids).toEqual(path.ids);
        expect(h.view().edges.map((e) => e.id)).toEqual(path.edges.map((e) => e.id));
    });

    it('rejects invalid groups', () => {
        const h = new GraphHierarchy(path);
        expect(() => h.group(['a'])).toThrow(HierarchyError);
        expect(() => h.group(['a', 'nope'])).toThrow(HierarchyError);
        const g = h.group(['a', 'b']);
        // Hidden nodes can't be grouped again, and inner groups can't be dissolved
        expect(() => h.group(['a', 'c'])).toThrow(HierarchyError);
        const outer = h.group([g, 'c']);
        expect(() => h.ungroup(g)).toThrow(HierarchyError);
        expect(() => h.ungroup('a')).toThrow(HierarchyError);
        expect(h.view().ids[0]).toBe(outer);
    });

    it('round-trips through a plain-data spec', () => {
        const h = new GraphHierarchy(path);
        const inner = h.group(['a', 'b'], { label: 'pair', offsets: [1, 2, 3, 4] });
        h.group([inner, 'c']);
        const spec = structuredClone(h.toSpec());
        const copy = GraphHierarchy.fromSpec(path, spec);
        expect(copy.view()).toEqual(h.view());
        expect(copy.getGroup(inner)?.offsets).toEqual([1, 2, 3, 4]);
        // New ids don't collide with restored ones
        copy.ungroup(copy.view().ids[0]);
        expect(copy.group(['d', 'e'])).not.toBe(inner);
    });

    it('keeps ground-truth self-loops and parallel edges while they are visible', () => {
        const multi: IndexedGraph = {
            ids: ['x', 'y'],
            edges: [
                { id: 'xy1', source: 0, target: 1 },
                { id: 'xy2', source: 1, target: 0 },
                { id: 'xx', source: 0, target: 0 },
            ],
        };
        const h = new GraphHierarchy(multi);
        expect(h.view().edges.map((e) => e.id)).toEqual(['xy1', 'xy2', 'xx']);
        h.group(['x', 'y']);
        expect(h.view().edges).toHaveLength(0);
    });
});

describe('positioned editing', () => {
    it('places a group at its members’ centre and restores them around it on ungroup', () => {
        const h = new GraphHierarchy(path);
        const positions = positionMapOf(path.ids, [0, 0, 10, 0, 20, 0, 30, 0, 40, 0]);
        const g = groupPositioned(h, ['a', 'b', 'c'], positions);
        expect(positions.get(g)).toEqual({ x: 10, y: 0 });
        expect(positions.has('a')).toBe(false);

        // The group moves; its children come back around the new spot
        positions.set(g, { x: 100, y: 50 });
        ungroupPositioned(h, g, positions);
        expect(positions.get('a')).toEqual({ x: 90, y: 50 });
        expect(positions.get('c')).toEqual({ x: 110, y: 50 });
    });

    it('composes offsets through nested groups when flattening', () => {
        const h = new GraphHierarchy(path);
        const positions = positionMapOf(path.ids, [0, 0, 10, 0, 20, 0, 30, 0, 40, 0]);
        const inner = groupPositioned(h, ['a', 'b'], positions); // at 5
        groupPositioned(h, [inner, 'c'], positions); // at 12.5
        flattenPositioned(h, positions);
        expect(h.isFlat).toBe(true);
        expect([...path.ids].map((id) => positions.get(id)?.x)).toEqual([0, 10, 20, 30, 40]);
    });
});

/** Groups consecutive pairs of nodes: 0-1, 2-3, ... */
class PairUp extends BaseCoarsening {
    readonly id = 'pairs';
    readonly label = 'Pairs';
    readonly description = 'Test algorithm';
    readonly relativeCost = 1;
    readonly defaults: CoarseningOptions = defaultCoarseningOptions;
    protected partition({ graph }: CoarseningInput) {
        return graph.nodes.map((_, i) => i >> 1);
    }
}

describe('coarsening algorithms', () => {
    it('turn cluster labels into groups within size bounds', () => {
        expect(groupsFromLabels([0, 0, 1, -1, 0, 2, 2, 2], { minGroupSize: 2, maxGroupSize: Infinity })).toEqual([
            [0, 1, 4],
            [5, 6, 7],
        ]);
        expect(groupsFromLabels([0, 0, 0, 0, 0], { minGroupSize: 2, maxGroupSize: 2 })).toEqual([
            [0, 1],
            [2, 3],
        ]);
    });

    it('rejects a partition of the wrong size', () => {
        class Broken extends PairUp {
            protected override partition() {
                return [0];
            }
        }
        expect(() => new Broken().coarsen({ graph: new GraphHierarchy(path).view() })).toThrow(RangeError);
    });

    it('manual grouping takes selected nodes plus both ends of selected edges', () => {
        const graph = new GraphHierarchy(path).view();
        // Node e, and edge bc (index 1)
        const result = new ManualGrouping().coarsen({ graph }, { nodes: [4], edges: [1], name: 'mine' });
        expect(result.groups).toEqual([{ members: [1, 2, 4], label: 'mine' }]);
    });

    it('coarsen recursively, level after level, until the graph stops shrinking', () => {
        const h = new GraphHierarchy(path);
        const positions = positionMapOf(path.ids, [0, 0, 10, 0, 20, 0, 30, 0, 40, 0]);
        const levels = new MultilevelCoarsener(new PairUp(), { maxLevels: 10, minNodes: 1, minReduction: 0.05 }).run(h, positions);
        // 5 → 3 → 2 → 1
        expect(levels.map((l) => l.nodesAfter)).toEqual([3, 2, 1]);
        expect(h.depth).toBe(3);
        expect(h.view().nodes[0].leafCount).toBe(5);
        expect(h.getGroup(h.view().ids[0])?.origin).toBe('pairs');
        // Everything still unfolds back to where it was
        flattenPositioned(h, positions);
        expect([...path.ids].map((id) => positions.get(id)?.x)).toEqual([0, 10, 20, 30, 40]);
    });
});
