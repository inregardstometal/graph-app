import styled from '@emotion/styled';
import { memo } from 'react';
import type { AttributeValue } from 'Graph';
import { colors, fonts, glass, radius } from '../../UI/theme';
import { pickColors } from '../Rendering/picking';
import type { AttributeSummary } from './inspect';

const Card = styled.aside<{ right: number }>`
    ${glass}
    position: absolute;
    top: 76px;
    right: ${(p) => p.right}px;
    width: 280px;
    max-height: calc(100vh - 76px - 190px);
    display: flex;
    flex-direction: column;
    border-radius: ${radius.md};
    z-index: 9;
    animation: inspect 160ms ease-out;

    @keyframes inspect {
        from {
            opacity: 0;
            transform: translateY(-4px);
        }
    }
`;

const Header = styled.header`
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 12px 10px 14px;
    border-bottom: 1px solid ${colors.line};

    h2 {
        margin: 0;
        font-size: 13.5px;
        font-weight: 650;
        word-break: break-word;
    }
    p {
        margin: 2px 0 0;
        font-size: 11px;
        color: ${colors.faint};
        font-family: ${fonts.mono};
        word-break: break-all;
    }
    .kind {
        display: inline-block;
        margin-right: 6px;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: ${colors.accent};
    }
    .group {
        background: ${pickColors.group};
    }
    button {
        border: none;
        background: transparent;
        color: ${colors.faint};
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 4px;
        border-radius: 6px;
    }
    button:hover {
        color: ${colors.text};
        background: rgba(255, 255, 255, 0.08);
    }
`;

const Body = styled.div`
    overflow-y: auto;
    padding: 10px 14px 12px;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.15) transparent;

    h3 {
        margin: 12px 0 6px;
        font-size: 10.5px;
        font-weight: 650;
        letter-spacing: 0.07em;
        text-transform: uppercase;
        color: ${colors.faint};
    }
    h3:first-of-type {
        margin-top: 2px;
    }
    .empty {
        font-size: 11.5px;
        color: ${colors.faint};
    }
`;

const Rows = styled.dl`
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0;
    font-size: 12px;

    dt {
        color: ${colors.muted};
        word-break: break-word;
    }
    dd {
        margin: 0;
        text-align: right;
        font-family: ${fonts.mono};
        font-size: 11.5px;
        color: ${colors.text};
        word-break: break-word;
    }
    small {
        color: ${colors.faint};
    }
`;

const Members = styled.ul`
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 12px;
    color: ${colors.muted};

    li {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .more {
        color: ${colors.faint};
    }
`;

const format = (v: AttributeValue) =>
    typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString() : Number(v.toPrecision(5)).toString()) : String(v);
const num = (v: number) => (Number.isInteger(v) ? v.toLocaleString() : Number(v.toPrecision(4)).toString());

export interface Inspection {
    id: string;
    label: string;
    degree: number;
    x: number;
    y: number;
    /** The node's own properties (plain nodes) */
    properties: [string, AttributeValue][];
    /** For a compound node */
    group?: {
        leafCount: number;
        height: number;
        /** A few members, by label */
        sample: string[];
        attributes: AttributeSummary[];
    };
    /** The current dynamic coloring's value */
    signal?: { label: string; value: number };
}

interface Props {
    inspection: Inspection;
    /** Distance from the right edge (clear of the control panel) */
    right: number;
    onClose: () => void;
}

/** Details of the selected node: its properties, or for a group a summary of its members */
function NodeInspectorImpl({ inspection, right, onClose }: Props) {
    const { id, label, degree, x, y, properties, group, signal } = inspection;
    return (
        <Card right={right} aria-label="Node details">
            <Header>
                <div>
                    <h2>
                        <span className={group ? 'kind group' : 'kind'} aria-hidden="true" />
                        {label}
                    </h2>
                    {label !== id && <p>{id}</p>}
                </div>
                <button type="button" onClick={onClose} aria-label="Close details" title="Close">
                    ×
                </button>
            </Header>
            <Body>
                <h3>Node</h3>
                <Rows>
                    {group && (
                        <>
                            <dt>Contains</dt>
                            <dd>
                                {group.leafCount.toLocaleString()} nodes
                                {group.height > 1 && <small> · {group.height} levels</small>}
                            </dd>
                        </>
                    )}
                    <dt>Degree</dt>
                    <dd>{degree}</dd>
                    <dt>Position</dt>
                    <dd>
                        {x.toFixed(0)}, {y.toFixed(0)}
                    </dd>
                    {signal && (
                        <>
                            <dt>{signal.label}</dt>
                            <dd>{Number.isFinite(signal.value) ? num(signal.value) : '—'}</dd>
                        </>
                    )}
                </Rows>

                {!group && (
                    <>
                        <h3>Properties</h3>
                        {properties.length === 0 ? (
                            <div className="empty">No properties in the data.</div>
                        ) : (
                            <Rows>
                                {properties.map(([key, value]) => (
                                    <div key={key} style={{ display: 'contents' }}>
                                        <dt>{key}</dt>
                                        <dd>{format(value)}</dd>
                                    </div>
                                ))}
                            </Rows>
                        )}
                    </>
                )}

                {group && (
                    <>
                        <h3>Members</h3>
                        <Members>
                            {group.sample.map((m, i) => (
                                <li key={i}>{m}</li>
                            ))}
                            {group.leafCount > group.sample.length && (
                                <li className="more">…and {(group.leafCount - group.sample.length).toLocaleString()} more</li>
                            )}
                        </Members>
                        {group.attributes.length > 0 && (
                            <>
                                <h3>Across members</h3>
                                <Rows>
                                    {group.attributes.map((s) => (
                                        <div key={s.key} style={{ display: 'contents' }}>
                                            <dt>
                                                {s.key}
                                                {s.count < group.leafCount && <small> ({s.count})</small>}
                                            </dt>
                                            <dd>
                                                {s.kind === 'number' ? (
                                                    <>
                                                        {num(s.min)} – {num(s.max)}
                                                        <br />
                                                        <small>mean {num(s.mean)}</small>
                                                    </>
                                                ) : (
                                                    <>
                                                        {s.top.map(([v, c]) => `${v} ×${c}`).join(', ')}
                                                        {s.distinct > s.top.length && <small> +{s.distinct - s.top.length}</small>}
                                                    </>
                                                )}
                                            </dd>
                                        </div>
                                    ))}
                                </Rows>
                            </>
                        )}
                    </>
                )}
            </Body>
        </Card>
    );
}

export const NodeInspector = memo(NodeInspectorImpl);
