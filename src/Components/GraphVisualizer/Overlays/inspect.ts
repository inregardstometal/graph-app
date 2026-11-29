import type { AttributeValue, Attributes } from 'Graph';

/** One attribute across a group's members */
export type AttributeSummary =
    | { key: string; kind: 'number'; count: number; min: number; max: number; mean: number }
    | { key: string; kind: 'category'; count: number; distinct: number; top: [value: string, count: number][] };

/** Attributes that only place nodes, not worth summarising */
const HIDDEN = new Set(['x', 'y', 'graphics.x', 'graphics.y', 'viz.x', 'viz.y']);
/** Names: listed as members already, and different for every node */
const NAMES = new Set(['label', 'name', 'title', 'Label', 'Name']);

/**
 * Summarise attributes over many nodes: numbers by range and mean, anything
 * else by its most common values. Keys present on few members still count;
 * `count` says how many had them. Sorted by how many members have the key.
 */
export function summarizeAttributes(members: readonly Attributes[], topValues = 3): AttributeSummary[] {
    const byKey = new Map<string, AttributeValue[]>();
    for (const attributes of members) {
        for (const [key, value] of Object.entries(attributes)) {
            if (HIDDEN.has(key) || NAMES.has(key)) continue;
            const list = byKey.get(key);
            if (list) list.push(value);
            else byKey.set(key, [value]);
        }
    }
    const summaries: AttributeSummary[] = [];
    for (const [key, values] of byKey) {
        if (values.every((v) => typeof v === 'number')) {
            const nums = values as number[];
            let min = Infinity, max = -Infinity, sum = 0;
            for (const v of nums) {
                if (v < min) min = v;
                if (v > max) max = v;
                sum += v;
            }
            summaries.push({ key, kind: 'number', count: nums.length, min, max, mean: sum / nums.length });
        } else {
            const counts = new Map<string, number>();
            for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
            const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, topValues);
            summaries.push({ key, kind: 'category', count: values.length, distinct: counts.size, top });
        }
    }
    return summaries.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** Properties to show for one node: everything but placement, in a stable order */
export function propertyRows(attributes: Attributes): [string, AttributeValue][] {
    return Object.entries(attributes)
        .filter(([key]) => !HIDDEN.has(key))
        .sort(([a], [b]) => a.localeCompare(b));
}

/** A node's display name from common label attributes, or its id */
export function labelOf(id: string, attributes: Attributes | undefined): string {
    const label = attributes?.label ?? attributes?.name ?? attributes?.title ?? attributes?.Label ?? attributes?.Name;
    return label === undefined || label === '' ? id : String(label);
}

/** Ground-truth nodes under a group, from its children lists */
export function leavesOf(id: string, children: ReadonlyMap<string, readonly string[]>): string[] {
    const out: string[] = [];
    const stack = [id];
    while (stack.length > 0) {
        const next = stack.pop()!;
        const kids = children.get(next);
        if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
        else out.push(next);
    }
    return out;
}
