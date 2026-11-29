import { colors } from '../../UI/theme';

/** Colors for grouping, shared by the renderers */
export const pickColors = {
    /** Compound nodes */
    group: colors.success,
    groupRing: 'rgba(94, 230, 168, 0.22)',
    /** Stand-in edges */
    synthetic: '#7fe3bd',
    /** Picked nodes' halo, picked edges, and the selection box */
    backdrop: 'rgba(127, 220, 255, 0.55)',
    edge: '#7fdcff',
    boxFill: 'rgba(127, 220, 255, 0.08)',
};

/**
 * How much bigger a compound node is drawn than a plain one: grows with the
 * number of ground-truth nodes it holds, slowly enough that big groups don't
 * swamp the view
 */
export const groupRadiusScale = (leafCount: number) => 1 + 0.5 * Math.log2(Math.max(1, leafCount));
