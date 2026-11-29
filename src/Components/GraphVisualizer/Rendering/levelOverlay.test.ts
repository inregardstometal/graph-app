import { levelOverlay } from './levelOverlay';

// 0-1-2 triangle, 2-3, 3-4, 4-5; levels group {0,1,2} and {4,5}, 3 alone
const view = {
    ids: ['a', 'b', 'c', 'd', 'e', 'f'],
    edges: [
        { id: 'ab', source: 0, target: 1 },
        { id: 'bc', source: 1, target: 2 },
        { id: 'ca', source: 2, target: 0 },
        { id: 'cd', source: 2, target: 3 },
        { id: 'de', source: 3, target: 4 },
        { id: 'ef', source: 4, target: 5 },
        { id: 'bd', source: 1, target: 3 },
    ],
};

describe('levelOverlay', () => {
    const overlay = levelOverlay(view, Int32Array.from([0, 0, 0, 1, 2, 2]));

    it('draws each coarse node by its first member, as a group of its leaves', () => {
        expect([...overlay.nodeHidden]).toEqual([0, 1, 1, 0, 0, 1]);
        expect([...overlay.leafCount]).toEqual([3, 0, 0, 0, 2, 0]);
        expect(overlay.groupCount).toBe(2);
    });

    it('hides edges inside coarse nodes and replaces those between them with stand-ins', () => {
        expect([...overlay.edgeHidden]).toEqual([1, 1, 1, 1, 1, 1, 1]);
        expect(overlay.standIns).toEqual(
            expect.arrayContaining([
                { source: 0, target: 3, weight: 2 },
                { source: 3, target: 4, weight: 1 },
            ])
        );
        expect(overlay.standIns).toHaveLength(2);
    });

    it('leaves a lone edge between plain nodes as it is', () => {
        const flat = levelOverlay(view, Int32Array.from([0, 0, 0, 1, 2, 3]));
        expect(flat.edgeHidden[5]).toBe(0);
        expect(flat.edgeHidden[4]).toBe(0);
        expect(flat.standIns).toEqual([{ source: 0, target: 3, weight: 2 }]);
    });

    it('counts the leaves of manual groups it swallows', () => {
        const grouped = { ...view, nodes: view.ids.map((id, i) => ({ kind: i === 1 ? ('group' as const) : ('node' as const), label: id, leafCount: i === 1 ? 5 : 1 })) };
        expect(levelOverlay(grouped, Int32Array.from([0, 0, 0, 1, 2, 2])).leafCount[0]).toBe(7);
    });
});
