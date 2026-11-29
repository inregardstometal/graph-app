import { SimulationHost } from './SimulationHost';
import { SharedPositions, type PositionsRead } from './SharedPositions';
import type { SimCommand, SimEvent, Transport } from './protocol';

/**
 * The UI's handle on the simulation, wherever it runs. Commands go in,
 * events come out, and the renderer pulls the latest positions whenever it
 * draws. Nothing on the UI side needs to know which transport is in use.
 */
export interface SimulationClient {
    readonly transport: Transport;
    send(command: SimCommand): void;
    subscribe(listener: (event: SimEvent) => void): () => void;
    /**
     * Copy the latest positions into `target` (x at 2i, y at 2i + 1). Returns
     * their version, or null when nothing (new) is available yet.
     */
    readPositions(target: Float64Array): PositionsRead | null;
    dispose(): void;
}

/** The UI thread's share of each simulation tick: keep frames flowing */
const MAIN_THREAD_TICK_BUDGET_MS = 8;

abstract class BaseClient implements SimulationClient {
    abstract readonly transport: Transport;
    private listeners = new Set<(event: SimEvent) => void>();

    abstract send(command: SimCommand): void;
    abstract readPositions(target: Float64Array): PositionsRead | null;
    abstract dispose(): void;

    subscribe(listener: (event: SimEvent) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    protected emit(event: SimEvent) {
        for (const listener of this.listeners) listener(event);
    }
}

/**
 * Runs the simulation on the UI thread, sharing it with rendering. Events
 * are delivered asynchronously, as they would be from a worker.
 */
export class MainThreadClient extends BaseClient {
    readonly transport = 'main' as const;
    private readonly host: SimulationHost;
    private disposed = false;
    /** The structure the UI has been told about; positions of a newer one wait until it has */
    private delivered = -1;

    constructor() {
        super();
        this.host = new SimulationHost(
            'main',
            {
                post: (event) =>
                    queueMicrotask(() => {
                        if (this.disposed) return;
                        if (event.type === 'structure') this.delivered = event.structureVersion;
                        this.emit(event);
                    }),
            },
            MAIN_THREAD_TICK_BUDGET_MS
        );
    }

    send(command: SimCommand): void {
        this.host.handle(command);
    }

    readPositions(target: Float64Array): PositionsRead | null {
        const { core } = this.host;
        if (!core.loaded || core.structureVersion !== this.delivered || target.length !== core.nodeCount * 2) return null;
        core.writePositions(target);
        return { version: core.version, snapVersion: core.snapVersion };
    }

    dispose(): void {
        this.disposed = true;
        this.host.dispose();
    }
}

/**
 * Runs the simulation in a worker. Positions arrive either in messages
 * (`message`) or through shared memory (`shared`).
 */
export class WorkerClient extends BaseClient {
    private readonly worker: Worker;
    private shared: SharedPositions | null = null;
    /** Message transport: the latest positions received */
    private latest: { positions: Float64Array; version: number; snapVersion: number } | null = null;

    constructor(readonly transport: 'message' | 'shared') {
        super();
        this.worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<SimEvent>) => this.receive(e.data);
        this.worker.onerror = (e) => this.emit({ type: 'error', message: e.message });
        this.worker.postMessage({ type: 'init', transport });
    }

    private receive(event: SimEvent) {
        if (event.type === 'structure') {
            this.shared = event.shared ? new SharedPositions(event.shared) : null;
            this.latest = null;
        } else if (event.type === 'frame' && event.positions) {
            this.latest = {
                positions: event.positions,
                version: event.version ?? 0,
                snapVersion: event.snapVersion ?? 0,
            };
        }
        this.emit(event);
    }

    send(command: SimCommand): void {
        // Positions in a load are copied, not transferred: the UI keeps its own
        this.worker.postMessage(command);
    }

    readPositions(target: Float64Array): PositionsRead | null {
        if (this.shared) {
            if (this.shared.nodeCount * 2 !== target.length) return null;
            return this.shared.read(target);
        }
        const latest = this.latest;
        if (!latest || latest.positions.length !== target.length) return null;
        target.set(latest.positions);
        return { version: latest.version, snapVersion: latest.snapVersion };
    }

    dispose(): void {
        this.worker.terminate();
    }
}

/** Whether shared memory is usable: needs a cross-origin isolated page */
export const sharedMemoryAvailable = () =>
    typeof SharedArrayBuffer !== 'undefined' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;

/**
 * Create a client for the requested transport. Shared memory falls back to
 * messages when the page isn't cross-origin isolated.
 */
export function createSimulationClient(transport: Transport): SimulationClient {
    if (transport === 'main') return new MainThreadClient();
    if (transport === 'shared' && !sharedMemoryAvailable()) return new WorkerClient('message');
    return new WorkerClient(transport);
}
