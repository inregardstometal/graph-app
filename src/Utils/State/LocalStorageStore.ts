import { MemoryStore, type StateStore } from './StateStore';

export interface LocalStorageStoreOptions {
    /** Prefix of every key, so apps (and other code) sharing the origin don't collide */
    namespace: string;
    /**
     * Format version: values written under another version read as missing.
     * Bump it when stored values can no longer be restored.
     */
    version: number;
    /**
     * Writes are held this long (ms) and the last one per key kept, so a
     * dragged slider doesn't write on every step. 0 writes at once.
     */
    writeDelay?: number;
    /** Defaults to `window.localStorage` */
    storage?: Storage;
}

/** What's stored under each key: the value, tagged with the format version */
interface Envelope {
    v: number;
    data: unknown;
}

/**
 * A `StateStore` on Web Storage (localStorage by default): values outlive
 * reloads and are shared between tabs of the same origin, which hear about
 * each other's changes.
 *
 * Batched writes are flushed when the page is hidden or unloaded, so a
 * change made just before closing the tab isn't lost.
 */
export class LocalStorageStore implements StateStore {
    private readonly prefix: string;
    private readonly version: number;
    private readonly writeDelay: number;
    private readonly storage: Storage;
    /** Writes not yet made, by key (undefined: a removal) */
    private readonly pending = new Map<string, unknown>();
    private timer: ReturnType<typeof setTimeout> | null = null;
    private readonly listeners = new Set<(key: string) => void>();
    private readonly onStorage = (e: StorageEvent) => {
        if (e.storageArea !== this.storage || this.listeners.size === 0) return;
        let keys: string[];
        if (e.key === null) keys = [...this.known]; // the whole storage was cleared
        else if (e.key.startsWith(this.prefix)) keys = [e.key.slice(this.prefix.length)];
        else return;
        for (const key of keys) for (const listener of this.listeners) listener(key);
    };
    /** Keys read or written here, to report when another tab clears the storage */
    private readonly known = new Set<string>();
    private readonly onHide = () => {
        if (document.visibilityState === 'hidden') this.flush();
    };
    private readonly onPageHide = () => this.flush();

    constructor({ namespace, version, writeDelay = 250, storage = window.localStorage }: LocalStorageStoreOptions) {
        this.prefix = `${namespace}:`;
        this.version = version;
        this.writeDelay = writeDelay;
        this.storage = storage;
        if (typeof window !== 'undefined') {
            window.addEventListener('storage', this.onStorage);
            window.addEventListener('pagehide', this.onPageHide);
            document.addEventListener('visibilitychange', this.onHide);
        }
    }

    read(key: string): unknown {
        this.known.add(key);
        if (this.pending.has(key)) return this.pending.get(key);
        let raw: string | null;
        try {
            raw = this.storage.getItem(this.prefix + key);
        } catch {
            return undefined;
        }
        if (raw === null) return undefined;
        try {
            const envelope = JSON.parse(raw) as Envelope;
            return envelope && typeof envelope === 'object' && envelope.v === this.version ? envelope.data : undefined;
        } catch {
            return undefined;
        }
    }

    write(key: string, value: unknown): void {
        if (value === undefined) {
            this.remove(key);
            return;
        }
        this.known.add(key);
        this.pending.set(key, value);
        this.schedule();
    }

    remove(key: string): void {
        this.pending.set(key, undefined);
        this.schedule();
    }

    keys(): string[] {
        const keys = new Set<string>();
        try {
            for (let i = 0; i < this.storage.length; i++) {
                const key = this.storage.key(i);
                if (key?.startsWith(this.prefix)) keys.add(key.slice(this.prefix.length));
            }
        } catch {
            // Storage unavailable: only the pending writes are known
        }
        for (const [key, value] of this.pending) {
            if (value === undefined) keys.delete(key);
            else keys.add(key);
        }
        return [...keys];
    }

    clear(): void {
        for (const key of this.keys()) this.pending.set(key, undefined);
        this.flush();
    }

    flush(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        for (const [key, value] of this.pending) {
            try {
                if (value === undefined) this.storage.removeItem(this.prefix + key);
                else this.storage.setItem(this.prefix + key, JSON.stringify({ v: this.version, data: value } satisfies Envelope));
            } catch (error) {
                // Full or disabled storage: the value lives on only in memory
                if (import.meta.env.DEV) console.warn(`Couldn't save "${key}":`, error);
            }
        }
        this.pending.clear();
    }

    subscribe(listener: (key: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Stop listening to the page (flushing first) */
    dispose(): void {
        this.flush();
        if (typeof window !== 'undefined') {
            window.removeEventListener('storage', this.onStorage);
            window.removeEventListener('pagehide', this.onPageHide);
            document.removeEventListener('visibilitychange', this.onHide);
        }
    }

    private schedule() {
        if (this.writeDelay <= 0) {
            this.flush();
            return;
        }
        if (this.timer === null) this.timer = setTimeout(() => this.flush(), this.writeDelay);
    }
}

/** Whether Web Storage works here (it throws in some private modes, and can be disabled) */
export function storageAvailable(storage: () => Storage = () => window.localStorage): boolean {
    try {
        const s = storage();
        const probe = '__storage-probe__';
        s.setItem(probe, probe);
        s.removeItem(probe);
        return true;
    } catch {
        return false;
    }
}

/** A localStorage store when storage works, or else one that lasts as long as the page */
export function createBrowserStore(options: Omit<LocalStorageStoreOptions, 'storage'>): StateStore {
    return typeof window !== 'undefined' && storageAvailable() ? new LocalStorageStore(options) : new MemoryStore();
}
