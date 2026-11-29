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

/** With more groups than this, their labels follow the label setting like any node's */
export const ALWAYS_LABEL_GROUPS = 40;
