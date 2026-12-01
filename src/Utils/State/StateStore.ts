/**
 * Where state outlives a session: a store of JSON-compatible values by key.
 *
 * Stores never throw: an unreadable or missing value reads as `undefined`,
 * and a write that can't be kept (storage full, disabled, private mode) is
 * dropped. What a value means, and whether a stored one is still valid, is
 * the caller's business (see `StateSlot`).
 */
export interface StateStore {
    /** The stored value, or undefined when there is none (or it can't be read) */
    read(key: string): unknown;
    write(key: string, value: unknown): void;
    remove(key: string): void;
    /** Every key this store holds */
    keys(): string[];
    /** Forget every key */
    clear(): void;
    /** Persist writes still held back (stores may batch them); called before the page goes away */
    flush(): void;
    /**
     * Hear about keys changed from elsewhere (another tab, say); not about
     * this store's own writes. Returns the unsubscribe function.
     */
    subscribe(listener: (key: string) => void): () => void;
}

/** A store that lasts as long as the page: for tests, and where nothing else is available */
export class MemoryStore implements StateStore {
    private readonly values = new Map<string, string>();

    read(key: string): unknown {
        const raw = this.values.get(key);
        return raw === undefined ? undefined : JSON.parse(raw);
    }
    write(key: string, value: unknown): void {
        // Stored as JSON, so callers get copies and the same values back as from storage
        this.values.set(key, JSON.stringify(value));
    }
    remove(key: string): void {
        this.values.delete(key);
    }
    keys(): string[] {
        return [...this.values.keys()];
    }
    clear(): void {
        this.values.clear();
    }
    flush(): void {}
    subscribe(): () => void {
        return () => {};
    }
}

/**
 * A named, typed value in a store: its key, the value to use when nothing
 * (valid) is stored, and how to turn whatever is stored back into a value.
 */
export interface StateSlot<T> {
    readonly key: string;
    readonly defaultValue: T;
    /** A valid value from what was stored, falling back to (parts of) the default */
    restore(stored: unknown, fallback: T): T;
}

/** Read a slot: the stored value, restored, or the default */
export function readSlot<T>(store: StateStore, slot: StateSlot<T>): T {
    const stored = store.read(slot.key);
    if (stored === undefined) return slot.defaultValue;
    try {
        return slot.restore(stored, slot.defaultValue);
    } catch {
        return slot.defaultValue;
    }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);

/** Allowed values for some fields of an object, e.g. a union of strings */
export type Choices<T> = { readonly [K in keyof T]?: readonly T[K][] };

/**
 * `stored`, kept only where it has the same shape as `fallback`; everything
 * else comes from `fallback`. So settings saved by an older version still
 * load: fields added since get their defaults, fields removed are dropped,
 * and a field whose type changed is reset.
 *
 * - Primitives must have the same type (numbers must be finite), and be
 *   among `choices` for that field when given.
 * - Objects are merged field by field. An empty fallback object is a record
 *   of anything: stored fields with primitive values are kept as they are.
 * - Arrays are kept when every element is a primitive of the type of the
 *   fallback's first element (any primitive when the fallback is empty).
 */
export function restoreLike<T>(stored: unknown, fallback: T, choices?: Choices<T>): T {
    if (isPlainObject(fallback)) {
        if (!isPlainObject(stored)) return fallback;
        const keys = Object.keys(fallback);
        if (keys.length === 0) {
            const record = Object.fromEntries(Object.entries(stored).filter(([, v]) => isPrimitive(v)));
            return record as T;
        }
        const result: Record<string, unknown> = {};
        for (const key of keys) {
            const allowed = (choices as Record<string, readonly unknown[] | undefined> | undefined)?.[key];
            const value = key in stored ? restoreLike(stored[key], fallback[key]) : fallback[key];
            result[key] = allowed && !allowed.includes(value) ? fallback[key] : value;
        }
        return result as T;
    }
    if (Array.isArray(fallback)) {
        if (!Array.isArray(stored)) return fallback;
        const type = fallback.length ? typeof fallback[0] : undefined;
        const ok = stored.every((v) => isPrimitive(v) && (type === undefined || typeof v === type));
        return (ok ? stored : fallback) as T;
    }
    if (typeof stored !== typeof fallback) return fallback;
    if (typeof stored === 'number' && !Number.isFinite(stored)) return fallback;
    return stored as T;
}

const isPrimitive = (v: unknown) =>
    typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** A slot whose stored value is kept where it has the default's shape (see `restoreLike`) */
export function slot<T>(key: string, defaultValue: T, choices?: Choices<T>): StateSlot<T> {
    return { key, defaultValue, restore: (stored, fallback) => restoreLike(stored, fallback, choices) };
}

/** A slot for one of a fixed set of values */
export function choiceSlot<T extends string | number>(key: string, defaultValue: T, values: readonly T[]): StateSlot<T> {
    return {
        key,
        defaultValue,
        restore: (stored, fallback) => (values.includes(stored as T) ? (stored as T) : fallback),
    };
}
