import { createContext, useCallback, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createBrowserStore } from './LocalStorageStore';
import { readSlot, type StateSlot, type StateStore } from './StateStore';

let defaultStore: StateStore | null = null;

/** The app's store: localStorage where it works, created on first use */
export function appStateStore(): StateStore {
    defaultStore ??= createBrowserStore({ namespace: 'graph-app', version: 1 });
    return defaultStore;
}

/**
 * The store components keep their state in. Defaults to `appStateStore()`;
 * provide another (a `MemoryStore`, say) to isolate tests or embeds.
 */
export const StateStoreContext = createContext<StateStore | null>(null);

export function useStateStore(): StateStore {
    return useContext(StateStoreContext) ?? appStateStore();
}

export interface PersistentStateOptions {
    /** Follow changes made elsewhere (another tab); off by default, so tabs keep their own settings while open */
    sync?: boolean;
}

/**
 * `useState` that outlives the page: starts from the slot's stored value (or
 * its default) and saves every change to the store.
 */
export function usePersistentState<T>(
    slot: StateSlot<T>,
    options: PersistentStateOptions = {}
): [T, Dispatch<SetStateAction<T>>] {
    const store = useStateStore();
    const [value, setValue] = useState<T>(() => readSlot(store, slot));
    // Skip saving what was just loaded
    const loaded = useRef(value);

    useEffect(() => {
        if (value === loaded.current) return;
        loaded.current = value;
        store.write(slot.key, value);
    }, [store, slot.key, value]);

    const { sync = false } = options;
    useEffect(() => {
        if (!sync) return;
        return store.subscribe((key) => {
            if (key !== slot.key) return;
            const next = readSlot(store, slot);
            loaded.current = next;
            setValue(next);
        });
    }, [store, slot, sync]);

    return [value, setValue];
}

/** Forget every saved value, e.g. to go back to the defaults on the next load */
export function useResetPersistentState(): () => void {
    const store = useStateStore();
    return useCallback(() => store.clear(), [store]);
}
