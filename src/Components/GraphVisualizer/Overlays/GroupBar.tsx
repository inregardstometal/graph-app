import styled from '@emotion/styled';
import { memo } from 'react';
import { colors, glass, radius } from '../../UI/theme';
import { Button, Kbd } from '../../UI/controls';
import { pickColors } from '../Rendering/picking';

const Root = styled.div`
    ${glass}
    position: absolute;
    /* Just above the playback dock */
    bottom: 92px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 14px;
    border-radius: ${radius.pill};
    font-size: 12.5px;
    color: ${colors.muted};
    white-space: nowrap;
    z-index: 10;

    strong {
        color: ${colors.text};
        font-weight: 600;
    }
    .swatch {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: ${pickColors.edge};
        box-shadow: 0 0 0 3px rgba(127, 220, 255, 0.2);
    }
    .group {
        background: ${pickColors.group};
        box-shadow: 0 0 0 3px ${pickColors.groupRing};
    }
    button {
        padding: 6px 12px;
        border-radius: ${radius.pill};
        font-size: 12px;
    }
    kbd {
        margin-left: 2px;
    }
    .divider {
        width: 1px;
        height: 20px;
        margin: 0 4px;
        background: ${colors.line};
    }

    @media (max-width: 1060px) {
        left: 16px;
        transform: none;
    }
`;

interface Props {
    pickedNodes: number;
    pickedEdges: number;
    /** Nodes the selection would group (picked nodes plus ends of picked edges) */
    groupSize: number;
    /** Visible groups among the picked or focused nodes */
    ungroupable: number;
    /** The focused node, when it's a group and nothing is picked */
    focusedGroup: { label: string; leafCount: number } | null;
    /** Groups in the hierarchy, deepest nesting, and visible vs ground-truth node counts */
    grouping: { groups: number; depth: number; visible: number; leaves: number };
    onGroup: () => void;
    onUngroup: () => void;
    onClear: () => void;
    /** Dissolve every group */
    onRestore: () => void;
}

/**
 * What's selected for grouping, and what can be done with it. Hidden when
 * there's nothing to act on.
 */
function GroupBarImpl({
    pickedNodes,
    pickedEdges,
    groupSize,
    ungroupable,
    focusedGroup,
    grouping,
    onGroup,
    onUngroup,
    onClear,
    onRestore,
}: Props) {
    const picking = pickedNodes + pickedEdges > 0;
    const coarsened = grouping.groups > 0;
    if (!picking && !focusedGroup && !coarsened) return null;
    return (
        <Root role="toolbar" aria-label="Grouping">
            {picking ? (
                <>
                    <span className="swatch" aria-hidden="true" />
                    <span>
                        <strong>{pickedNodes}</strong> {pickedNodes === 1 ? 'node' : 'nodes'}
                        {pickedEdges > 0 && (
                            <>
                                {' '}
                                · <strong>{pickedEdges}</strong> {pickedEdges === 1 ? 'edge' : 'edges'}
                            </>
                        )}
                    </span>
                    <Button
                        type="button"
                        variant="primary"
                        onClick={onGroup}
                        disabled={groupSize < 2}
                        title={groupSize < 2 ? 'Select at least two nodes (or an edge)' : `Group ${groupSize} nodes into one`}
                    >
                        Group {groupSize >= 2 ? groupSize : ''} <Kbd>⇧G</Kbd>
                    </Button>
                </>
            ) : focusedGroup ? (
                <>
                    <span className="swatch group" aria-hidden="true" />
                    <span>
                        <strong>{focusedGroup.label}</strong> · {focusedGroup.leafCount} nodes
                    </span>
                </>
            ) : null}
            {ungroupable > 0 && (
                <Button type="button" onClick={onUngroup} title="Dissolve one level of grouping">
                    Ungroup{ungroupable > 1 ? ` ${ungroupable}` : ''} <Kbd>U</Kbd>
                </Button>
            )}
            {picking && (
                <Button type="button" onClick={onClear} title="Clear the selection">
                    Clear <Kbd>Esc</Kbd>
                </Button>
            )}
            {coarsened && (
                <>
                    {(picking || focusedGroup) && <span className="divider" aria-hidden="true" />}
                    <span>
                        <strong>{grouping.groups}</strong> {grouping.groups === 1 ? 'group' : 'groups'}
                        {grouping.depth > 1 ? `, ${grouping.depth} deep` : ''} · showing{' '}
                        <strong>{grouping.visible}</strong> of {grouping.leaves}
                    </span>
                    <Button type="button" onClick={onRestore} title="Dissolve every group and show the original topology">
                        Restore ground truth
                    </Button>
                </>
            )}
        </Root>
    );
}

export const GroupBar = memo(GroupBarImpl);
