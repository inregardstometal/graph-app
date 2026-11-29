import type cytoscape from 'cytoscape';
import { colors } from '../../UI/theme';
import type { DisplayParams } from '../params';
import { pickColors } from '../Rendering/picking';

/**
 * Build the cytoscape stylesheet for the current display settings.
 * @param degreeRange min and max node degree in the graph, used for coloring
 */
export function buildStylesheet(
    display: DisplayParams,
    [minDegree, maxDegree]: [number, number]
): cytoscape.StylesheetJson {
    const size = display.nodeSize;
    const byHeat = display.colorBy !== 'degree' && display.colorBy !== 'none';
    const nodeColor =
        display.colorBy === 'degree' && maxDegree > minDegree
            ? `mapData(degree, ${minDegree}, ${maxDegree}, ${colors.nodeLow}, ${colors.nodeHigh})`
            : colors.accent;

    // Per-node signals: data(score) is heat in [0, 1], or -1 where undefined.
    // mapData blends two colors, so the three-stop ramp is split in halves.
    const heatStyles: cytoscape.StylesheetJson = byHeat
        ? [
              // Hot nodes also grow, so hot spots stand out when zoomed out
              {
                  selector: 'node[score >= 0]',
                  style: {
                      width: `mapData(score, 0, 1, ${size * 0.7}, ${size * 1.6})`,
                      height: `mapData(score, 0, 1, ${size * 0.7}, ${size * 1.6})`,
                  },
              },
              {
                  selector: 'node[score >= 0][score <= 0.5]',
                  style: { 'background-color': `mapData(score, 0, 0.5, ${colors.heatCold}, ${colors.heatMid})` },
              },
              {
                  selector: 'node[score > 0.5]',
                  style: { 'background-color': `mapData(score, 0.5, 1, ${colors.heatMid}, ${colors.heatHot})` },
              },
              {
                  selector: 'node[score < 0]',
                  style: { 'background-color': colors.heatNone },
              },
          ]
        : [];

    return [
        {
            selector: 'node',
            style: {
                width: size,
                height: size,
                'background-color': nodeColor,
                'border-width': Math.max(1, size / 10),
                'border-color': '#ffffff',
                'border-opacity': 0.35,
                label: display.showLabels ? 'data(label)' : '',
                color: colors.muted,
                'font-family': 'Inter, system-ui, sans-serif',
                'font-size': Math.max(7, size * 0.6),
                'text-valign': 'bottom',
                'text-margin-y': 4,
                'min-zoomed-font-size': 6,
                'transition-property': 'opacity',
                'transition-duration': 150,
            },
        },
        ...heatStyles,
        {
            // Compound nodes: bigger with more nodes inside, a double ring, always labelled
            selector: 'node[kind = "group"]',
            style: {
                // Linear over [1, 21]: exactly size × sizeScale
                width: `mapData(sizeScale, 1, 21, ${size}, ${size * 21})`,
                height: `mapData(sizeScale, 1, 21, ${size}, ${size * 21})`,
                'border-width': Math.max(2, size / 5),
                'border-style': 'double',
                'border-color': pickColors.group,
                'border-opacity': 0.9,
                label: 'data(groupLabel)',
            },
        },
        ...(byHeat ? [] : [{ selector: 'node[kind = "group"]', style: { 'background-color': pickColors.group } }]),
        {
            // The region a Monte Carlo trial is perturbing
            selector: 'node.mc-region',
            style: {
                'underlay-color': colors.heatHot,
                'underlay-opacity': 0.55,
                'underlay-padding': Math.max(6, size * 0.7),
                'underlay-shape': 'ellipse',
            },
        },
        {
            selector: 'node.focused, node:grabbed',
            style: {
                'border-width': Math.max(2, size / 6),
                'border-opacity': 1,
                'underlay-color': colors.accent2,
                'underlay-opacity': 0.35,
                'underlay-padding': size * 0.45,
                'underlay-shape': 'ellipse',
                'z-index': 10,
            },
        },
        {
            selector: 'edge',
            style: {
                width: Math.max(0.75, size / 12),
                'line-color': colors.edge,
                opacity: display.edgeOpacity,
                'curve-style': 'haystack',
                'haystack-radius': 0,
                'transition-property': 'opacity',
                'transition-duration': 150,
            },
        },
        {
            // Stand-ins for edges hidden inside groups: dashed, thicker with more edges behind them
            selector: 'edge[?synthetic]',
            style: {
                'line-color': pickColors.synthetic,
                'line-style': 'dashed',
                width: `mapData(weightScale, 1, 21, ${Math.max(0.75, size / 12)}, ${Math.max(0.75, size / 12) * 21})`,
                opacity: Math.min(1, display.edgeOpacity * 1.5),
            },
        },
        {
            selector: 'edge.highlight',
            style: {
                'line-color': colors.accent2,
                opacity: 0.95,
                width: Math.max(1.5, size / 7),
                'z-index': 5,
            },
        },
        {
            selector: 'node.picked',
            style: {
                'underlay-color': pickColors.edge,
                'underlay-opacity': 0.5,
                'underlay-padding': Math.max(5, size * 0.5),
                'underlay-shape': 'ellipse',
                'z-index': 9,
            },
        },
        {
            selector: 'edge.picked',
            style: {
                'line-color': pickColors.edge,
                opacity: 1,
                width: Math.max(2, size / 6),
                'z-index': 8,
            },
        },
        {
            selector: 'node.faded',
            style: { opacity: 0.25 },
        },
        {
            // Members of a multilevel layout's coarse nodes, and the edges a coarse level replaces
            selector: '.level-hidden',
            style: { display: 'none' },
        },
        {
            selector: 'edge.faded',
            style: { opacity: Math.min(display.edgeOpacity, 0.06) },
        },
    ];
}
