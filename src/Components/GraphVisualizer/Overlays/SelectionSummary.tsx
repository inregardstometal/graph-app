import styled from '@emotion/styled';
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { slot, usePersistentState } from 'Utils/State';
import { colors, fonts, glass, radius } from '../../UI/theme';
import { Kbd } from '../../UI/controls';
import { pickColors } from '../Rendering/picking';
import type { FocusTarget } from '../Rendering/GraphView';
import {
    defaultSelectionQuery,
    kindCounts,
    querySelection,
    type SelectionKindFilter,
    type SelectionRow,
    type SelectionSortKey,
} from './selectionRows';

/** Rows drawn at once; more are reached by searching or filtering */
const MAX_ROWS = 300;

const Card = styled.section`
    ${glass}
    display: flex;
    flex-direction: column;
    /* Shrinks (its list scrolls) to keep the column clear of the stats HUD */
    flex: 0 1 auto;
    min-height: 0;
    overflow: hidden;
    border-radius: ${radius.md};
    animation: summary 160ms ease-out;

    @keyframes summary {
        from {
            opacity: 0;
            transform: translateY(-4px);
        }
    }
`;

const Header = styled.header<{ collapsed: boolean }>`
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 8px 10px 14px;
    border-bottom: ${(p) => (p.collapsed ? 'none' : `1px solid ${colors.line}`)};

    h2 {
        margin: 0;
        font-size: 13px;
        font-weight: 650;
    }
    .counts {
        flex: 1;
        font-size: 11.5px;
        color: ${colors.muted};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .swatch {
        flex: none;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: ${pickColors.edge};
        box-shadow: 0 0 0 3px rgba(127, 220, 255, 0.2);
    }
`;

const IconBtn = styled.button`
    flex: none;
    border: none;
    background: transparent;
    color: ${colors.faint};
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    padding: 3px 6px;
    border-radius: 6px;

    &:hover {
        color: ${colors.text};
        background: rgba(255, 255, 255, 0.08);
    }
    &:focus-visible {
        outline: 2px solid ${colors.accent};
        outline-offset: 1px;
    }
`;

const Controls = styled.div`
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 10px 12px 8px;

    input[type='search'] {
        width: 100%;
        box-sizing: border-box;
        padding: 7px 10px;
        border-radius: ${radius.sm};
        border: 1px solid ${colors.line};
        background: rgba(255, 255, 255, 0.04);
        color: ${colors.text};
        font: 12.5px ${fonts.sans};
        outline: none;
    }
    input[type='search']:focus {
        border-color: rgba(139, 157, 255, 0.55);
    }
    .row {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
    }
    label {
        font-size: 11px;
        color: ${colors.faint};
    }
    select {
        flex: 1;
        padding: 4px 6px;
        border-radius: 6px;
        border: 1px solid ${colors.line};
        background: #151a2c;
        color: ${colors.text};
        font: 12px ${fonts.sans};
    }
`;

const Chip = styled.button<{ active: boolean }>`
    padding: 3px 9px;
    border-radius: ${radius.pill};
    border: 1px solid ${(p) => (p.active ? 'rgba(139, 157, 255, 0.55)' : colors.line)};
    background: ${(p) => (p.active ? 'rgba(139, 157, 255, 0.18)' : 'transparent')};
    color: ${(p) => (p.active ? colors.text : colors.muted)};
    font: 11.5px ${fonts.sans};
    cursor: pointer;

    small {
        margin-left: 4px;
        color: ${colors.faint};
        font-family: ${fonts.mono};
    }
    &:hover {
        color: ${colors.text};
    }
`;

const List = styled.ul`
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 2px 6px 6px;
    list-style: none;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.15) transparent;
    outline: none;
`;

const Row = styled.li<{ active: boolean }>`
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 8px;
    border-radius: 7px;
    font-size: 12px;
    cursor: pointer;
    background: ${(p) => (p.active ? 'rgba(208, 124, 255, 0.18)' : 'transparent')};

    &:hover {
        background: ${(p) => (p.active ? 'rgba(208, 124, 255, 0.24)' : 'rgba(255, 255, 255, 0.05)')};
    }
    .kind {
        flex: none;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: ${colors.accent};
    }
    .kind.group {
        background: ${pickColors.group};
    }
    .kind.edge {
        width: 10px;
        height: 2px;
        border-radius: 1px;
        background: ${pickColors.edge};
    }
    .label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: ${colors.text};
    }
    .label small {
        margin-left: 6px;
        color: ${colors.faint};
        font-family: ${fonts.mono};
        font-size: 10.5px;
    }
    .metric {
        flex: none;
        min-width: 3ch;
        text-align: right;
        font-family: ${fonts.mono};
        font-size: 11px;
        color: ${colors.muted};
        font-variant-numeric: tabular-nums;
    }
    button {
        visibility: hidden;
    }
    &:hover button,
    button:focus-visible {
        visibility: visible;
    }
`;

const Footer = styled.footer`
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px 10px 14px;
    border-top: 1px solid ${colors.line};
    font-size: 11px;
    color: ${colors.faint};

    .shown {
        flex: 1;
        white-space: nowrap;
    }
    button {
        padding: 4px 9px;
        border-radius: ${radius.pill};
        border: 1px solid ${colors.line};
        background: rgba(255, 255, 255, 0.04);
        color: ${colors.text};
        font: 600 11px ${fonts.sans};
        cursor: pointer;
        white-space: nowrap;
    }
    button:hover {
        background: rgba(255, 255, 255, 0.09);
    }
    kbd {
        margin-left: 4px;
    }
`;

const Empty = styled.p`
    margin: 8px 14px 12px;
    font-size: 11.5px;
    color: ${colors.faint};
`;

const kindLabels: Record<SelectionKindFilter, string> = { all: 'All', node: 'Nodes', group: 'Groups', edge: 'Edges' };
const sortLabels: Record<SelectionSortKey, string> = { label: 'Name', degree: 'Degree', size: 'Size' };
const sortHints: Record<SelectionSortKey, string> = {
    label: 'By label, numbers in numeric order',
    degree: 'Neighbours of a node; edges sharing an end, for an edge',
    size: 'Nodes a group holds, or edges a stand-in carries',
};

/** The sort order is remembered between visits */
const sortSlot = slot('selectionSort', { sort: defaultSelectionQuery.sort, descending: defaultSelectionQuery.descending }, {
    sort: ['label', 'degree', 'size'],
});

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const sameTarget = (row: SelectionRow, focus: FocusTarget | null) =>
    focus !== null && (row.kind === 'edge') === (focus.kind === 'edge') && row.index === focus.index;

interface Props {
    rows: readonly SelectionRow[];
    /** The focused node or edge, to mark its row */
    focused: FocusTarget | null;
    /** Focus a row's node or edge on the graph (null: clear focus) */
    onFocus: (row: SelectionRow | null) => void;
    /** Take these rows out of the selection */
    onRemove: (rows: readonly SelectionRow[]) => void;
    /** Narrow the selection to these rows */
    onKeep: (rows: readonly SelectionRow[]) => void;
    onClear: () => void;
}

/**
 * A summary of the picked nodes and edges, shown when several are picked:
 * search, filter by kind, sort, focus one on the graph, or narrow the
 * selection to what's listed.
 */
function SelectionSummaryImpl({ rows, focused, onFocus, onRemove, onKeep, onClear }: Props) {
    const [search, setSearch] = useState('');
    const [kind, setKind] = useState<SelectionKindFilter>('all');
    const [order, setOrder] = usePersistentState(sortSlot);
    const [collapsed, setCollapsed] = useState(false);
    const listRef = useRef<HTMLUListElement>(null);

    const counts = useMemo(() => kindCounts(rows), [rows]);
    // A kind filter whose rows were all removed falls back to everything
    const activeKind = kind !== 'all' && counts[kind] === 0 ? 'all' : kind;
    const shown = useMemo(
        () => querySelection(rows, { search, kind: activeKind, ...order }),
        [rows, search, activeKind, order]
    );
    const filtered = shown.length < rows.length;
    const metric: SelectionSortKey = order.sort === 'size' ? 'size' : 'degree';
    const activeIndex = shown.findIndex((row) => sameTarget(row, focused));

    // Keep the focused row in view (when moved to with the arrow keys, say)
    useEffect(() => {
        if (activeIndex < 0 || activeIndex >= MAX_ROWS) return;
        listRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex]);

    /** Arrow keys move focus through the listed rows; Escape clears the search, then focus */
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (shown.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            const last = Math.min(shown.length, MAX_ROWS) - 1;
            const next = activeIndex < 0 ? (step > 0 ? 0 : last) : Math.max(0, Math.min(last, activeIndex + step));
            onFocus(shown[next]);
        } else if (e.key === 'Escape' && (e.target as HTMLElement).matches('input')) {
            e.stopPropagation();
            if (search) setSearch('');
            else (e.target as HTMLElement).blur();
        }
    };

    const nodeCount = counts.node + counts.group;
    return (
        <Card aria-label="Selection" onKeyDown={onKeyDown}>
            <Header collapsed={collapsed}>
                <span className="swatch" aria-hidden="true" />
                <h2>Selection</h2>
                <span className="counts">
                    {[nodeCount > 0 && plural(nodeCount, 'node'), counts.edge > 0 && plural(counts.edge, 'edge')]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
                <IconBtn
                    type="button"
                    onClick={() => setCollapsed((c) => !c)}
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? 'Expand the selection list' : 'Collapse the selection list'}
                    title={collapsed ? 'Expand' : 'Collapse'}
                >
                    {collapsed ? '▾' : '▴'}
                </IconBtn>
                <IconBtn type="button" onClick={onClear} aria-label="Clear the selection" title="Clear the selection (Esc)">
                    ×
                </IconBtn>
            </Header>
            {!collapsed && (
                <>
                    <Controls>
                        <input
                            type="search"
                            placeholder="Search by name or id"
                            aria-label="Search the selection"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            spellCheck={false}
                        />
                        <div className="chips" role="group" aria-label="Show">
                            {(['all', 'node', 'group', 'edge'] as const)
                                .filter((k) => k === 'all' || counts[k] > 0)
                                .map((k) => (
                                    <Chip
                                        key={k}
                                        type="button"
                                        active={activeKind === k}
                                        aria-pressed={activeKind === k}
                                        onClick={() => setKind(k)}
                                    >
                                        {kindLabels[k]}
                                        <small>{counts[k]}</small>
                                    </Chip>
                                ))}
                        </div>
                        <div className="row">
                            <label htmlFor="selection-sort">Sort</label>
                            <select
                                id="selection-sort"
                                value={order.sort}
                                title={sortHints[order.sort]}
                                onChange={(e) => setOrder((o) => ({ ...o, sort: e.target.value as SelectionSortKey }))}
                            >
                                {(Object.keys(sortLabels) as SelectionSortKey[]).map((k) => (
                                    <option key={k} value={k} title={sortHints[k]}>
                                        {sortLabels[k]}
                                    </option>
                                ))}
                            </select>
                            <IconBtn
                                type="button"
                                onClick={() => setOrder((o) => ({ ...o, descending: !o.descending }))}
                                aria-label={order.descending ? 'Sorted descending; sort ascending' : 'Sorted ascending; sort descending'}
                                title={order.descending ? 'Descending' : 'Ascending'}
                            >
                                {order.descending ? '↓' : '↑'}
                            </IconBtn>
                        </div>
                    </Controls>
                    {shown.length === 0 ? (
                        <Empty>Nothing in the selection matches.</Empty>
                    ) : (
                        <List ref={listRef} role="listbox" aria-label="Selected elements" tabIndex={0}>
                            {shown.slice(0, MAX_ROWS).map((row, i) => (
                                <Row
                                    key={`${row.kind === 'edge' ? 'e' : 'n'}:${row.index}`}
                                    role="option"
                                    aria-selected={i === activeIndex}
                                    active={i === activeIndex}
                                    title={`${row.label}${row.label !== row.id ? ` (${row.id})` : ''}\nClick to ${i === activeIndex ? 'unfocus' : 'focus it on the graph'}`}
                                    onClick={() => onFocus(i === activeIndex ? null : row)}
                                >
                                    <span className={`kind ${row.kind}`} aria-hidden="true" />
                                    <span className="label">
                                        {row.label}
                                        {row.kind !== 'edge' && row.label !== row.id && <small>{row.id}</small>}
                                        {row.kind === 'group' && <small>· {row.size}</small>}
                                    </span>
                                    <span className="metric" title={sortHints[metric]}>
                                        {row[metric]}
                                    </span>
                                    <IconBtn
                                        type="button"
                                        aria-label={`Remove ${row.label} from the selection`}
                                        title="Remove from the selection"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onRemove([row]);
                                        }}
                                    >
                                        ×
                                    </IconBtn>
                                </Row>
                            ))}
                        </List>
                    )}
                    <Footer>
                        <span className="shown">
                            {shown.length > MAX_ROWS
                                ? `First ${MAX_ROWS} of ${shown.length.toLocaleString()}`
                                : filtered
                                  ? `${shown.length.toLocaleString()} of ${rows.length.toLocaleString()} shown`
                                  : `${metric === 'size' ? 'Size' : 'Degree'} at right`}
                        </span>
                        {filtered && shown.length > 0 && (
                            <>
                                <button type="button" onClick={() => onKeep(shown)} title="Narrow the selection to the rows shown">
                                    Keep shown
                                </button>
                                <button type="button" onClick={() => onRemove(shown)} title="Take the rows shown out of the selection">
                                    Remove shown
                                </button>
                            </>
                        )}
                        {!filtered && (
                            <span>
                                <Kbd>↑</Kbd>
                                <Kbd>↓</Kbd> to step
                            </span>
                        )}
                    </Footer>
                </>
            )}
        </Card>
    );
}

export const SelectionSummary = memo(SelectionSummaryImpl);
