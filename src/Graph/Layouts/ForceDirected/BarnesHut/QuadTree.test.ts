import { QuadTree, QuadCell, Body } from './QuadTree';
import { Vec2D } from '../../../../Utils';

const body = (x: number, y: number): Body => ({ r: new Vec2D([x, y]) });

const randomBodies = (n: number, spread = 1000): Body[] =>
    Array.from({ length: n }, () =>
        body(Math.random() * spread, Math.random() * spread)
    );

describe('QuadTree', () => {
    it('handles an empty set of bodies', () => {
        const tree = new QuadTree<Body>([]);
        expect(tree.size).toBe(0);
        expect(tree.root.mass).toBe(0);
        expect(tree.root.isLeaf).toBe(true);
    });

    it('stores a single body in the root leaf', () => {
        const b = body(5, 7);
        const tree = new QuadTree([b]);
        expect(tree.root.isLeaf).toBe(true);
        expect(tree.root.bodies).toEqual([b]);
        expect(tree.root.comX).toBe(5);
        expect(tree.root.comY).toBe(7);
    });

    it('tracks total mass and center of mass at the root', () => {
        const bodies = randomBodies(500);
        const tree = new QuadTree(bodies);

        const meanX = bodies.reduce((s, b) => s + b.r.x, 0) / bodies.length;
        const meanY = bodies.reduce((s, b) => s + b.r.y, 0) / bodies.length;

        expect(tree.size).toBe(500);
        expect(tree.root.mass).toBe(500);
        expect(tree.root.comX).toBeCloseTo(meanX, 6);
        expect(tree.root.comY).toBeCloseTo(meanY, 6);
    });

    it('keeps every cell consistent with the bodies beneath it', () => {
        const tree = new QuadTree(randomBodies(300));
        const seen = new Set<Body>();

        const collect = (cell: QuadCell<Body>): Body[] => {
            if (cell.isLeaf) return cell.bodies;
            expect(cell.bodies).toHaveLength(0);
            return cell.children!.flatMap((c) => (c ? collect(c) : []));
        };

        tree.visit((cell) => {
            const inside = collect(cell);
            expect(cell.mass).toBe(inside.length);
            for (const b of inside) {
                expect(cell.contains(b.r.x, b.r.y)).toBe(true);
            }
            if (inside.length > 0) {
                const mx = inside.reduce((s, b) => s + b.r.x, 0) / inside.length;
                const my = inside.reduce((s, b) => s + b.r.y, 0) / inside.length;
                expect(cell.comX).toBeCloseTo(mx, 6);
                expect(cell.comY).toBeCloseTo(my, 6);
            }
            if (cell.isLeaf) {
                cell.bodies.forEach((b) => seen.add(b));
            }
        });

        expect(seen.size).toBe(300);
    });

    it('buckets coincident bodies instead of subdividing forever', () => {
        const bodies = [body(1, 1), body(1, 1), body(1, 1), body(50, 50)];
        const tree = new QuadTree(bodies);

        let maxDepth = 0;
        tree.visit((cell) => {
            maxDepth = Math.max(maxDepth, cell.depth);
        });

        expect(tree.root.mass).toBe(4);
        expect(maxDepth).toBeLessThan(5);
    });

    it('respects the depth limit for nearly coincident bodies', () => {
        const bodies = [body(0, 0), body(1e-12, 1e-12), body(100, 100)];
        const tree = new QuadTree(bodies, 8);

        tree.visit((cell) => {
            expect(cell.depth).toBeLessThanOrEqual(8);
        });
        expect(tree.root.mass).toBe(3);
    });

    it('rejects bodies outside the bounds or with non-finite positions', () => {
        const tree = new QuadTree([body(0, 0), body(10, 10)]);
        expect(() => tree.insert(body(1000, 1000))).toThrow(RangeError);
        expect(() => tree.insert(body(NaN, 0))).toThrow(RangeError);
    });
});
