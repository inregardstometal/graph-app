import type { CoarseningAlgorithm, CoarseningOptions } from './CoarseningAlgorithm';
import { ManualGrouping } from './ManualGrouping';
import { HeavyEdgeMatching, LouvainCommunities, StructuralFolding } from './Algorithms';

/**
 * Coarsening algorithms by id, for picking one by name across a worker
 * boundary (commands carry the id, not the algorithm).
 *
 * Register algorithms in a module that both the UI and the simulation worker
 * import (e.g. this one), since each thread has its own copy of the registry.
 */
const algorithms = new Map<string, CoarseningAlgorithm>();

export function registerCoarseningAlgorithm<O extends CoarseningOptions>(algorithm: CoarseningAlgorithm<O>): void {
    algorithms.set(algorithm.id, algorithm as unknown as CoarseningAlgorithm);
}

export function getCoarseningAlgorithm(id: string): CoarseningAlgorithm | undefined {
    return algorithms.get(id);
}

/** Registered algorithms, manual grouping excluded (it needs a selection) */
export function coarseningAlgorithms(): CoarseningAlgorithm[] {
    return Array.from(algorithms.values()).filter((a) => a.id !== 'manual');
}

registerCoarseningAlgorithm(new ManualGrouping());
registerCoarseningAlgorithm(new StructuralFolding());
registerCoarseningAlgorithm(new LouvainCommunities());
registerCoarseningAlgorithm(new HeavyEdgeMatching());
