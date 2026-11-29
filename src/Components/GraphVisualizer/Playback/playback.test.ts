import { Vec2D } from 'Utils';
import {
    PlaybackClock,
    PositionInterpolator,
    formatSpeed,
    nearestStop,
    speedStops,
    stepSpeed,
} from './playback';

describe('PlaybackClock', () => {
    it('runs the normal number of iterations at 1×', () => {
        const clock = new PlaybackClock();
        for (let f = 0; f < 10; f++) expect(clock.tick(3, 1)).toBe(3);
        expect(clock.fraction).toBe(0);
    });

    it('spreads slow speeds over several frames', () => {
        const clock = new PlaybackClock();
        const due = Array.from({ length: 8 }, () => clock.tick(1, 0.25));
        expect(due).toEqual([0, 0, 0, 1, 0, 0, 0, 1]);
    });

    it('reports progress towards the next iteration', () => {
        const clock = new PlaybackClock();
        const fractions = Array.from({ length: 4 }, () => (clock.tick(1, 0.25), clock.fraction));
        expect(fractions).toEqual([0.25, 0.5, 0.75, 0]);
    });

    it('keeps the long-run rate exact despite floating point', () => {
        const clock = new PlaybackClock();
        let total = 0;
        for (let f = 0; f < 1000; f++) total += clock.tick(2, 0.1);
        expect(total).toBe(200);
    });

    it('handles fractional fast speeds', () => {
        const clock = new PlaybackClock();
        let total = 0;
        for (let f = 0; f < 100; f++) total += clock.tick(2, 1.5);
        expect(total).toBe(300);
    });
});

describe('PositionInterpolator', () => {
    const nodes = [{ r: new Vec2D([0, 0]) }, { r: new Vec2D([10, 20]) }];

    it('interpolates from the captured positions to the current ones', () => {
        const interp = new PositionInterpolator();
        interp.capture(nodes);
        const moved = [new Vec2D([4, 8]), new Vec2D([10, 0])];
        expect(interp.at(0, moved[0], 0, 2)).toEqual({ x: 0, y: 0 });
        expect(interp.at(0, moved[0], 0.5, 2)).toEqual({ x: 2, y: 4 });
        expect(interp.at(1, moved[1], 0.25, 2)).toEqual({ x: 10, y: 15 });
        expect(interp.at(1, moved[1], 1, 2)).toEqual({ x: 10, y: 0 });
    });

    it('uses current positions when the node count changed', () => {
        const interp = new PositionInterpolator();
        interp.capture(nodes);
        expect(interp.at(0, new Vec2D([5, 5]), 0, 3)).toEqual({ x: 5, y: 5 });
    });

    it('holds a dragged node in place', () => {
        const interp = new PositionInterpolator();
        interp.capture(nodes);
        interp.hold(0, 7, 7);
        expect(interp.at(0, new Vec2D([7, 7]), 0.3, 2)).toEqual({ x: 7, y: 7 });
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
