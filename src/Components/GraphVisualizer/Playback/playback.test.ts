import { SnapshotInterpolator, formatSpeed, nearestStop, playbackRate, speedStops, stepSpeed } from './playback';

const xy = (...values: number[]) => Float64Array.from(values);

describe('playbackRate', () => {
    it('matches the per-frame rate on a 60 Hz display at 1×', () => {
        expect(playbackRate(1, 2)).toBe(120);
        expect(playbackRate(0.25, 2)).toBe(30);
    });
});

describe('SnapshotInterpolator', () => {
    it('shows the first snapshot as is', () => {
        const interp = new SnapshotInterpolator();
        interp.push(xy(1, 2), false, 0);
        const out = new Float64Array(2);
        interp.sample(0, out);
        expect(Array.from(out)).toEqual([1, 2]);
    });

    it('glides to each new snapshot over the typical gap between snapshots', () => {
        const interp = new SnapshotInterpolator();
        const out = new Float64Array(2);
        interp.push(xy(0, 0), true, 0);
        // Snapshots every 100 ms
        interp.push(xy(10, 0), false, 100);
        interp.sample(100, out);
        expect(out[0]).toBe(0);
        interp.sample(150, out);
        expect(out[0]).toBeCloseTo(5, 9);
        interp.sample(200, out);
        expect(out[0]).toBe(10);
        expect(interp.moving(250)).toBe(false);
    });

    it('stays continuous when a snapshot arrives mid-glide', () => {
        const interp = new SnapshotInterpolator();
        const out = new Float64Array(2);
        interp.push(xy(0, 0), true, 0);
        interp.push(xy(10, 0), false, 100);
        interp.sample(150, out);
        const before = out[0];
        interp.push(xy(20, 0), false, 150);
        interp.sample(150, out);
        expect(out[0]).toBeCloseTo(before, 9);
    });

    it('jumps straight to a snap, or to a snapshot of a different size', () => {
        const interp = new SnapshotInterpolator();
        const out = new Float64Array(2);
        interp.push(xy(0, 0), true, 0);
        interp.push(xy(10, 0), false, 100);
        interp.push(xy(50, 50), true, 120);
        interp.sample(120, out);
        expect(Array.from(out)).toEqual([50, 50]);
        interp.push(xy(1, 1, 2, 2), false, 130);
        const wide = new Float64Array(4);
        interp.sample(130, wide);
        expect(Array.from(wide)).toEqual([1, 1, 2, 2]);
    });

    it('caps a glide, so a long pause is not mistaken for slow motion', () => {
        const interp = new SnapshotInterpolator();
        const out = new Float64Array(2);
        interp.push(xy(0, 0), true, 0);
        interp.push(xy(10, 0), false, 5000);
        interp.sample(5000 + SnapshotInterpolator.MAX_GLIDE_MS, out);
        expect(out[0]).toBe(10);
    });
});

describe('speed stops', () => {
    it('steps between stops and clamps at the ends', () => {
        expect(stepSpeed(1, 1)).toBe(1.5);
        expect(stepSpeed(1, -1)).toBe(0.75);
        expect(stepSpeed(speedStops[0], -1)).toBe(speedStops[0]);
        expect(stepSpeed(8, 1)).toBe(8);
        expect(speedStops[nearestStop(0.3)]).toBe(0.35);
    });

    it('formats speeds compactly', () => {
        expect(formatSpeed(1)).toBe('1×');
        expect(formatSpeed(1.5)).toBe('1.5×');
        expect(formatSpeed(0.05)).toBe('0.05×');
        expect(formatSpeed(8)).toBe('8×');
    });
});
