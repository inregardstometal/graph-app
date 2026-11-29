import type { GraphHierarchy, GroupOptions } from './GraphHierarchy';

/**
 * Editing a hierarchy that is laid out: the same operations as on
 * GraphHierarchy, keeping a position for every visible node.
 *
 * A new group sits at its members' centre and remembers where each member was
 * relative to it; ungrouping puts the children back at those offsets around
 * wherever the group has moved since.
 */
export interface Point {
    x: number;
    y: number;
}

/** Positions of visible nodes by id */
export type PositionMap = Map<string, Point>;

/** Spacing for children laid out on a ring, when their old offsets are unknown */
const DEFAULT_RING_SPACING = 30;

export function groupPositioned(
    hierarchy: GraphHierarchy,
    members: readonly string[],
    positions: PositionMap,
    options: Omit<GroupOptions, 'offsets'> = {}
): string {
    const unique = Array.from(new Set(members));
    const known = unique.map((id) => positions.get(id));
    const placed = known.filter((p): p is Point => p !== undefined);
    const centre = placed.length
        ? {
              x: placed.reduce((sum, p) => sum + p.x, 0) / placed.length,
              y: placed.reduce((sum, p) => sum + p.y, 0) / placed.length,
          }
        : { x: 0, y: 0 };
    const offsets = placed.length === unique.length ? known.flatMap((p) => [p!.x - centre.x, p!.y - centre.y]) : undefined;

    const id = hierarchy.group(unique, { ...options, offsets });
    for (const member of unique) positions.delete(member);
    positions.set(id, centre);
    return id;
}

export function ungroupPositioned(
    hierarchy: GraphHierarchy,
    id: string,
    positions: PositionMap,
    ringSpacing = DEFAULT_RING_SPACING
): readonly string[] {
    const group = hierarchy.getGroup(id);
    const centre = positions.get(id) ?? { x: 0, y: 0 };
    const children = hierarchy.ungroup(id);
    const offsets = group?.offsets ?? [];
    const radius = (ringSpacing * children.length) / (2 * Math.PI);
    children.forEach((child, i) => {
        const [dx, dy] =
            offsets.length === children.length * 2
                ? [offsets[2 * i], offsets[2 * i + 1]]
                : [radius * Math.cos((2 * Math.PI * i) / children.length), radius * Math.sin((2 * Math.PI * i) / children.length)];
        positions.set(child, { x: centre.x + dx, y: centre.y + dy });
    });
    positions.delete(id);
    return children;
}

/** Back to the ground truth, unfolding groups level by level so nested offsets compose */
export function flattenPositioned(hierarchy: GraphHierarchy, positions: PositionMap, ringSpacing?: number): void {
    for (;;) {
        const visibleGroups = hierarchy.view().ids.filter((id) => hierarchy.isGroup(id));
        if (visibleGroups.length === 0) return;
        for (const id of visibleGroups) ungroupPositioned(hierarchy, id, positions, ringSpacing);
    }
}

/** Positions by id from an array aligned with `ids` (x at 2i, y at 2i + 1) */
export function positionMapOf(ids: readonly string[], xy: ArrayLike<number>): PositionMap {
    const map: PositionMap = new Map();
    ids.forEach((id, i) => map.set(id, { x: xy[2 * i], y: xy[2 * i + 1] }));
    return map;
}

/** An array aligned with `ids` from positions by id; unknown ids get `fallback` */
export function positionArrayOf(ids: readonly string[], positions: PositionMap, fallback: Point = { x: 0, y: 0 }): Float64Array {
    const xy = new Float64Array(ids.length * 2);
    ids.forEach((id, i) => {
        const p = positions.get(id) ?? fallback;
        xy[2 * i] = p.x;
        xy[2 * i + 1] = p.y;
    });
    return xy;
}
