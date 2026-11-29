import { labelOf, leavesOf, propertyRows, summarizeAttributes } from './inspect';

describe('node inspection', () => {
    it('summarises numbers by range and mean, and text by its most common values', () => {
        const summary = summarizeAttributes([
            { age: 30, team: 'red', x: 1 },
            { age: 40, team: 'blue' },
            { age: 20, team: 'red' },
            { team: 'red', note: 'x', name: 'Dee' },
        ]);
        // Names are listed as members, not summarised
        expect(summary.some((s) => s.key === 'name')).toBe(false);
        expect(summary[0]).toEqual({ key: 'team', kind: 'category', count: 4, distinct: 2, top: [['red', 3], ['blue', 1]] });
        expect(summary[1]).toEqual({ key: 'age', kind: 'number', count: 3, min: 20, max: 40, mean: 30 });
        // Placement isn't a property worth summarising
        expect(summary.some((s) => s.key === 'x')).toBe(false);
    });

    it('lists one node’s properties without its coordinates, sorted', () => {
        expect(propertyRows({ b: 2, x: 5, a: 'one', y: 1 })).toEqual([
            ['a', 'one'],
            ['b', 2],
        ]);
    });

    it('names nodes from common label attributes', () => {
        expect(labelOf('n1', { name: 'Alice' })).toBe('Alice');
        expect(labelOf('n1', { label: 'A', name: 'B' })).toBe('A');
        expect(labelOf('n1', {})).toBe('n1');
        expect(labelOf('n1', undefined)).toBe('n1');
    });

    it('finds the ground-truth nodes under nested groups', () => {
        const children = new Map([
            ['group:2', ['group:1', 'c']],
            ['group:1', ['a', 'b']],
        ]);
        expect(leavesOf('group:2', children)).toEqual(['a', 'b', 'c']);
        expect(leavesOf('a', children)).toEqual(['a']);
    });
});
