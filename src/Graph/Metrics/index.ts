import { EdgeCrossingsMetric } from './EdgeCrossings';
import { EdgeLengthVariationMetric } from './EdgeLengthVariation';
import { NeighbourhoodPreservationMetric } from './NeighbourhoodPreservation';
import { StressMetric } from './Stress';
import type { LayoutMetric } from './LayoutMetric';

export * from './LayoutMetric';
export * from './MetricInput';
export * from './EdgeCrossings';
export * from './EdgeLengthVariation';
export * from './Stress';
export * from './NeighbourhoodPreservation';
export * from './NodeSignals';

/**
 * Every available layout metric. The UI lists these, so a new metric only
 * needs adding here to show up.
 */
export const layoutMetrics: readonly LayoutMetric[] = [
    new EdgeCrossingsMetric(),
    new EdgeLengthVariationMetric(),
    new StressMetric(),
    new NeighbourhoodPreservationMetric(),
];
