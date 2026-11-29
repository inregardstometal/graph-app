import { autoNodeSize, groupScale, MAX_RADIUS_PX, MIN_RADIUS_PX, RADIUS_SHARE } from './nodeSizing';

/** A side × side grid at the given spacing, with its edges */
const grid = (side: number, spacing: number) => {
    const positions = new Float64Array(side * side * 2);
    const edges: { source: number; target: number }[] = [];
    for (let r = 0; r < side; r++)
        for (let c = 0; c < side; c++) {
            const i = r * side + c;
            positions[2 * i] = c * spacing;
            positions[2 * i + 1] = r * spacing;
            if (c < side - 1) edges.push({ source: i, target: i + 1 });
            if (r < side - 1) edges.push({ source: i, target: i + side });
        }
    return { positions, edges };
};

const base = { compoundAware: true, area: { width: 1000, height: 1000 }, maxZoom: 2, scale: 1 };

describe('autoNodeSize', () => {
    it('makes nodes a fixed share of the spacing, whatever the layout scale', () => {
        // Fitted small enough that the on-screen limits don't engage
        const unclamped = { ...base, area: { width: 400, height: 400 } };
        const small = autoNodeSize({ ...unclamped, ...grid(10, 100) })!;
        const scaled = autoNodeSize({ ...unclamped, ...grid(10, 300) })!;
        expect(small.spacing).toBeCloseTo(100);
        expect(small.nodeSize).toBeCloseTo(2 * RADIUS_SHARE * 100);
        // Same picture at any scale: three times the spacing, three times the size
        expect(scaled.nodeSize / small.nodeSize).toBeCloseTo(3);
    });

    it('keeps nodes visible on screen in large graphs, and not huge in tiny ones', () => {
        const big = autoNodeSize({ ...base, ...grid(80, 100), area: { width: 300, height: 300 } })!;
        expect(big.nodeSize * big.pixelsPerUnit).toBeCloseTo(2 * MIN_RADIUS_PX);
        const tiny = autoNodeSize({ ...base, ...grid(2, 100), maxZoom: 10 })!;
        expect(tiny.nodeSize * tiny.pixelsPerUnit).toBeCloseTo(2 * MAX_RADIUS_PX);
    });

    it('scales by the user’s multiplier', () => {
        const one = autoNodeSize({ ...base, ...grid(10, 100) })!;
        const two = autoNodeSize({ ...base, ...grid(10, 100), scale: 2 })!;
        expect(two.nodeSize / one.nodeSize).toBeCloseTo(2);
    });

    it('caps by nearest-neighbour distance in dense graphs, so nodes don’t overlap', () => {
        // A complete graph on a 6 × 6 grid: most edges span the drawing
        const { positions } = grid(6, 50);
        const edges: { source: number; target: number }[] = [];
        for (let i = 0; i < 36; i++) for (let j = i + 1; j < 36; j++) edges.push({ source: i, target: j });
        const sizing = autoNodeSize({ ...base, positions, edges })!;
        expect(sizing.spacing).toBeCloseTo(100); // 2 × nearest neighbour
        expect(sizing.nodeSize).toBeLessThan(50);
    });

    it('works on a line (no area) and on graphs without edges', () => {
        const line = new Float64Array(20).map((_, i) => (i % 2 === 0 ? (i / 2) * 40 : 0));
        expect(autoNodeSize({ ...base, positions: line, edges: [] })!.spacing).toBeCloseTo(40);
        expect(autoNodeSize({ ...base, positions: new Float64Array([5, 5]), edges: [] })!.nodeSize).toBeGreaterThan(0);
        expect(autoNodeSize({ ...base, positions: new Float64Array(0), edges: [] })).toBeNull();
    });

    it('ignores how far stand-in edges hold groups away, when forces are compound-aware', () => {
        // Node 0 is a group of 27 held ∛27 = 3 times further from its neighbours
        const positions = new Float64Array([0, 0, 300, 0, 0, 300, 400, 0, 500, 0]);
        const edges = [
            { source: 0, target: 1 },
            { source: 0, target: 2 },
            { source: 1, target: 3 },
            { source: 3, target: 4 },
        ];
        const leafCounts = [27, 1, 1, 1, 1];
        expect(autoNodeSize({ ...base, positions, edges, leafCounts })!.spacing).toBeCloseTo(100);
    });
});

describe('groupScale', () => {
    it('follows the room a group holds under compound-aware forces', () => {
        expect(groupScale(1, true)).toBe(1);
        expect(groupScale(27, true)).toBeCloseTo(3);
    });

    it('grows only a little, and is capped, when groups sit as close as any node', () => {
        expect(groupScale(8, false)).toBe(2);
        expect(groupScale(1000, false)).toBe(2);
        expect(groupScale(2, false)).toBeCloseTo(1.35);
    });
});
