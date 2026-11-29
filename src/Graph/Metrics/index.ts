import { EdgeCrossingsMetric } from './Quality/EdgeCrossings';
import { EdgeLengthVariationMetric } from './Quality/EdgeLengthVariation';
import { NeighbourhoodPreservationMetric } from './Quality/NeighbourhoodPreservation';
import { StressMetric } from './Quality/Stress';
import { CompoundQualityMetric, type QualityComponent } from './Compound/CompoundQualityMetric';
import { QualityScales } from './Compound/QualityScale';
import type { LayoutMetric } from './Core/LayoutMetric';

export * from './Core/LayoutMetric';
export * from './Core/MetricInput';
export * from './Quality/EdgeCrossings';
export * from './Quality/EdgeLengthVariation';
export * from './Quality/Stress';
export * from './Quality/NeighbourhoodPreservation';
export * from './Compound/QualityScale';
export * from './Compound/CompoundQualityMetric';
export * from './Stability/StabilityMonitor';

const crossings = new EdgeCrossingsMetric();
const edgeLength = new EdgeLengthVariationMetric();
const stress = new StressMetric();
const preservation = new NeighbourhoodPreservationMetric();

/**
 * Every available layout metric. The UI lists these, so a new metric only
 * needs adding here to show up.
 */
export const layoutMetrics: readonly LayoutMetric[] = [crossings, edgeLength, stress, preservation];

/**
 * Default ingredients of the overall quality. Scales were calibrated on
 * random graphs (sparse, grid, wheel, dandelion, complete), comparing
 * random scatters with settled Barnes-Hut layouts:
 * - Crossings (share of crossable edge pairs): about 0.22 scattered, 0.005 to
 *   0.06 settled. The hyperbola gives about 0.06, 0.75 and 0.2 for those, and
 *   1 for none. Weighted highest: it separated good from bad layouts best.
 * - Neighbourhood preservation: 0.01 scattered, 0.1 to 0.4 settled, and
 *   rarely near 1 even when good, so it gets a square root.
 * - Stress (normalized to [0, 1]): 0.2 to 0.7 scattered, 0.16 to 0.42
 *   settled. Used as 1 − x.
 * - Edge length variation (coefficient of variation): about 0.5 both
 *   scattered and settled, so it says little about overall quality; low
 *   weight. ½ at CV 0.5.
 */
export const defaultQualityComponents: readonly QualityComponent[] = [
    { metric: crossings, weight: 2, scale: QualityScales.hyperbolic(0.015), source: 'normalized' },
    { metric: preservation, weight: 1, scale: QualityScales.power(0.5), source: 'normalized' },
    { metric: stress, weight: 1, scale: QualityScales.complement(), source: 'normalized' },
    { metric: edgeLength, weight: 0.5, scale: QualityScales.hyperbolic(0.5), source: 'value' },
];

/** Overall layout quality in [0, 1], from {@link defaultQualityComponents} */
export const qualityMetric = new CompoundQualityMetric(defaultQualityComponents);
