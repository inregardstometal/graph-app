/// <reference lib="webworker" />
import { SimulationHost } from './SimulationHost';
import type { SimCommand, Transport } from './protocol';

/**
 * Worker entry point: hosts the simulation and relays commands and events.
 * The first message picks the transport; everything after is a SimCommand.
 */
declare const self: DedicatedWorkerGlobalScope;

/** A worker has the thread to itself, so ticks can be longer than on the UI thread */
const TICK_BUDGET_MS = 16;

let host: SimulationHost | null = null;

self.onmessage = (event: MessageEvent<{ type: 'init'; transport: Transport } | SimCommand>) => {
    const message = event.data;
    if (message.type === 'init') {
        host?.dispose();
        host = new SimulationHost(
            message.transport,
            { post: (e, transfer) => self.postMessage(e, { transfer: transfer ?? [] }) },
            TICK_BUDGET_MS
        );
        return;
    }
    try {
        host?.handle(message);
    } catch (error) {
        self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};
