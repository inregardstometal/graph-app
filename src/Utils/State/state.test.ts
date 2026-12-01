import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { LocalStorageStore } from './LocalStorageStore';
import { MemoryStore, choiceSlot, readSlot, restoreLike, slot } from './StateStore';
import { StateStoreContext, usePersistentState } from './usePersistentState';

describe('restoreLike', () => {
    const defaults = { algorithm: 'bh', theta: 1.2, live: true, weights: {} as Record<string, number>, excluded: [] as string[] };

    it('keeps stored fields of the right type, and defaults the rest', () => {
        const restored = restoreLike({ algorithm: 'fr', theta: 'fast', removed: 1, weights: { a: 2, b: {} }, excluded: ['x'] }, defaults);
        expect(restored).toEqual({ algorithm: 'fr', theta: 1.2, live: true, weights: { a: 2 }, excluded: ['x'] });
    });

    it('rejects values outside the choices, non-finite numbers, and mixed arrays', () => {
        expect(restoreLike({ algorithm: 'nope' }, defaults, { algorithm: ['bh', 'fr'] }).algorithm).toBe('bh');
        expect(restoreLike(null, 3)).toBe(3);
        expect(restoreLike([1, 'a'], [0])).toEqual([0]);
        expect(restoreLike('not an object', defaults)).toBe(defaults);
    });

    it('restores choice slots only to known values', () => {
        const store = new MemoryStore();
        const s = choiceSlot('kind', 'a', ['a', 'b'] as const);
        store.write('kind', 'b');
        expect(readSlot(store, s)).toBe('b');
        store.write('kind', 'c');
        expect(readSlot(store, s)).toBe('a');
    });
});

describe('LocalStorageStore', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips values under its namespace', () => {
        const store = new LocalStorageStore({ namespace: 'test', version: 1, writeDelay: 0 });
        store.write('settings', { a: 1 });
        expect(JSON.parse(localStorage.getItem('test:settings')!)).toEqual({ v: 1, data: { a: 1 } });
        expect(new LocalStorageStore({ namespace: 'test', version: 1 }).read('settings')).toEqual({ a: 1 });
        expect(store.keys()).toEqual(['settings']);
        store.dispose();
    });

    it('ignores values written by another format version, and garbage', () => {
        localStorage.setItem('test:old', JSON.stringify({ v: 0, data: 5 }));
        localStorage.setItem('test:broken', '{not json');
        const store = new LocalStorageStore({ namespace: 'test', version: 1 });
        expect(store.read('old')).toBeUndefined();
        expect(store.read('broken')).toBeUndefined();
        store.dispose();
    });

    it('batches writes, reading its own pending ones, until flushed', () => {
        vi.useFakeTimers();
        const store = new LocalStorageStore({ namespace: 'test', version: 1, writeDelay: 100 });
        store.write('n', 1);
        store.write('n', 2);
        expect(store.read('n')).toBe(2);
        expect(localStorage.getItem('test:n')).toBeNull();
        vi.advanceTimersByTime(100);
        expect(JSON.parse(localStorage.getItem('test:n')!).data).toBe(2);
        store.remove('n');
        store.flush();
        expect(localStorage.getItem('test:n')).toBeNull();
        store.dispose();
        vi.useRealTimers();
    });

    it("survives storage that throws, and clears only its own keys", () => {
        localStorage.setItem('other', 'kept');
        const store = new LocalStorageStore({ namespace: 'test', version: 1, writeDelay: 0 });
        store.write('a', 1);
        store.clear();
        expect(store.keys()).toEqual([]);
        expect(localStorage.getItem('other')).toBe('kept');
        store.dispose();

        const broken = {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('full');
            },
        } as unknown as Storage;
        const failing = new LocalStorageStore({ namespace: 'test', version: 1, writeDelay: 0, storage: broken });
        expect(() => failing.write('a', 1)).not.toThrow();
        expect(failing.read('a')).toBeUndefined();
        failing.dispose();
    });
});

describe('usePersistentState', () => {
    it('starts from the stored value and saves changes', () => {
        const store = new MemoryStore();
        store.write('count', 4);
        const wrapper = ({ children }: { children: ReactNode }) => createElement(StateStoreContext.Provider, { value: store }, children);
        const countSlot = slot('count', 0);
        const { result } = renderHook(() => usePersistentState(countSlot), { wrapper });
        expect(result.current[0]).toBe(4);
        act(() => result.current[1]((n) => n + 1));
        expect(store.read('count')).toBe(5);
    });
});
