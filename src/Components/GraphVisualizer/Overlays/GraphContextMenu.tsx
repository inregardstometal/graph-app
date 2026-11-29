import { memo } from 'react';
import { coarseningAlgorithms } from 'Graph';
import type { ContextTarget, ViewGraph } from '../Rendering/GraphView';
import { ContextMenu, type MenuEntry } from './ContextMenu';

/** What the menu can do; all by node and edge index in the visible graph unless noted */
export interface GraphMenuActions {
    /** Replace the picked set */
    pick(nodes: readonly number[], edges: readonly number[]): void;
    /** Group these nodes */
    group(nodes: readonly number[]): void;
    groupPicked(): void;
    clearPicks(): void;
    /** Dissolve a group one level, or entirely (by id) */
    ungroup(id: string): void;
    expand(id: string): void;
    /** One level of a coarsening algorithm (by id) */
    coarsen(algorithm: string): void;
    restoreGroundTruth(): void;
    multilevel(): void;
    resetToGrid(): void;
    fit(): void;
}

interface Props {
    x: number;
    y: number;
    target: ContextTarget;
    graph: ViewGraph;
    /** Picked nodes and edges, by id */
    picked: { nodes: readonly string[]; edges: readonly string[]; size: number };
    groups: number;
    actions: GraphMenuActions;
    onClose: () => void;
}

/** The right-click menu for a node, an edge, or the empty stage */
function GraphContextMenuImpl({ x, y, target, graph, picked, groups, actions, onClose }: Props) {
    const nodeAt = new Map(graph.ids.map((id, i) => [id, i]));
    const edgeAt = new Map(graph.edges.map((e, i) => [e.id, i]));
    const pickedNodes = picked.nodes.map((id) => nodeAt.get(id)).filter((i): i is number => i !== undefined);
    const pickedEdges = picked.edges.map((id) => edgeAt.get(id)).filter((i): i is number => i !== undefined);
    const neighbours = (i: number) => [
        ...new Set(graph.edges.flatMap((e) => (e.source === i ? [e.target] : e.target === i ? [e.source] : [])).filter((j) => j !== i)),
    ];
    const selection: MenuEntry[] =
        pickedNodes.length + pickedEdges.length > 0
            ? [
                  {
                      label: `Group selection (${picked.size})`,
                      keys: '⇧G',
                      disabled: picked.size < 2,
                      onSelect: actions.groupPicked,
                  },
                  { label: 'Clear selection', keys: 'Esc', onSelect: actions.clearPicks },
              ]
            : [];
    const withSelection = (entries: MenuEntry[]): MenuEntry[] =>
        selection.length ? [...entries, { kind: 'separator' }, ...selection] : entries;

    let entries: MenuEntry[];
    if (target.kind === 'node') {
        const i = target.index;
        const id = graph.ids[i];
        const meta = graph.nodes?.[i];
        const isGroup = meta?.kind === 'group';
        const isPicked = pickedNodes.includes(i);
        const around = neighbours(i);
        entries = withSelection([
            { kind: 'heading', label: isGroup ? `${meta!.label} · ${meta!.leafCount} nodes` : `Node ${id}` },
            {
                label: isPicked ? 'Deselect' : 'Select',
                keys: '⇧ click',
                onSelect: () => actions.pick(isPicked ? pickedNodes.filter((j) => j !== i) : [...pickedNodes, i], pickedEdges),
            },
            {
                label: `Select with neighbours (${around.length})`,
                disabled: around.length === 0,
                onSelect: () => actions.pick([...new Set([...pickedNodes, i, ...around])], pickedEdges),
            },
            {
                label: 'Group with neighbours',
                hint: 'This node and everything it connects to, as one group',
                disabled: around.length === 0,
                onSelect: () => actions.group([i, ...around]),
            },
            ...(isGroup
                ? ([
                      { kind: 'separator' },
                      { label: 'Ungroup one level', keys: 'U', onSelect: () => actions.ungroup(id) },
                      {
                          label: 'Expand fully',
                          hint: 'Dissolve this group and every group inside it',
                          disabled: (meta?.height ?? 1) < 2,
                          onSelect: () => actions.expand(id),
                      },
                  ] satisfies MenuEntry[])
                : []),
        ]);
    } else if (target.kind === 'edge') {
        const e = graph.edges[target.index];
        const isPicked = pickedEdges.includes(target.index);
        entries = withSelection([
            {
                kind: 'heading',
                label: e.synthetic ? `Stand-in for ${e.weight} edges` : `Edge ${graph.ids[e.source]} – ${graph.ids[e.target]}`,
            },
            {
                label: isPicked ? 'Deselect edge' : 'Select edge',
                keys: '⇧ click',
                onSelect: () =>
                    actions.pick(
                        pickedNodes,
                        isPicked ? pickedEdges.filter((j) => j !== target.index) : [...pickedEdges, target.index]
                    ),
            },
            { label: 'Group its ends', onSelect: () => actions.group([e.source, e.target]) },
        ]);
    } else {
        entries = [
            ...(selection.length ? [{ kind: 'heading', label: 'Selection' } satisfies MenuEntry, ...selection] : []),
            { kind: 'heading', label: 'Coarsen one level' },
            ...coarseningAlgorithms().map(
                (a): MenuEntry => ({ label: a.label, hint: a.description, onSelect: () => actions.coarsen(a.id) })
            ),
            { label: 'Restore ground truth', disabled: groups === 0, onSelect: actions.restoreGroundTruth },
            { kind: 'heading', label: 'Layout' },
            {
                label: 'Multilevel layout (Yifan Hu)',
                hint: 'Coarsen until tiny, lay that out, and refine level by level back to the full graph',
                onSelect: actions.multilevel,
            },
            { label: 'Reset to grid', keys: 'G', onSelect: actions.resetToGrid },
            { label: 'Fit to view', keys: 'F', onSelect: actions.fit },
        ];
    }

    return <ContextMenu x={x} y={y} entries={entries} onClose={onClose} />;
}

export const GraphContextMenu = memo(GraphContextMenuImpl);
