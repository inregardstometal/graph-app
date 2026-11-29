import styled from '@emotion/styled';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { colors, glass, radius, focusRing } from '../../UI/theme';
import { ChevronIcon } from '../../UI/icons';

const Bar = styled.nav`
    ${glass}
    position: absolute;
    top: 16px;
    left: 16px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 5px;
    border-radius: ${radius.pill};
    z-index: 20;
`;

const Item = styled.div`
    position: relative;
`;

const Trigger = styled.button<{ open: boolean }>`
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border: 1px solid ${(p) => (p.open ? 'rgba(139, 157, 255, 0.45)' : 'transparent')};
    border-radius: ${radius.pill};
    background: ${(p) => (p.open ? 'rgba(139, 157, 255, 0.16)' : 'transparent')};
    color: ${colors.text};
    font: 550 12.5px inherit;
    font-family: inherit;
    cursor: pointer;
    white-space: nowrap;
    ${focusRing}

    &:hover {
        background: rgba(255, 255, 255, 0.07);
    }
    svg {
        width: 12px;
        height: 12px;
        opacity: 0.7;
    }
    .badge {
        font-size: 10.5px;
        color: ${colors.faint};
        font-weight: 500;
    }
`;

const Popover = styled.div<{ width: number }>`
    ${glass}
    /* Nearly opaque: menus sit over a busy graph */
    background: linear-gradient(160deg, rgba(26, 31, 50, 0.96) 0%, rgba(13, 16, 28, 0.96) 100%);
    position: absolute;
    top: calc(100% + 10px);
    left: 0;
    width: ${(p) => p.width}px;
    max-height: calc(100vh - 120px);
    overflow-y: auto;
    padding: 16px 16px 4px;
    animation: drop 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.15) transparent;

    @keyframes drop {
        from {
            opacity: 0;
            transform: translateY(-6px);
        }
    }
    h3 {
        margin: 0 0 12px;
        font-size: 11px;
        font-weight: 650;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: ${colors.muted};
    }
`;

const Divider = styled.span`
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: ${colors.line};
`;

export interface MenuDef {
    id: string;
    label: string;
    /** Short status shown beside the label (e.g. the current renderer) */
    badge?: string;
    width?: number;
    content: ReactNode;
}

interface Props {
    /** Shown first, before the menus */
    brand: ReactNode;
    menus: readonly MenuDef[];
}

/**
 * A row of drop-down menus. One is open at a time; clicking outside or
 * pressing Escape closes it. Closed menus stay mounted (just hidden), so
 * what's chosen inside them persists between openings.
 */
export function MenuBar({ brand, menus }: Props) {
    const [open, setOpen] = useState<string | null>(null);
    const root = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (open === null) return;
        const onPointer = (e: PointerEvent) => {
            if (root.current && !root.current.contains(e.target as Node)) setOpen(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(null);
        };
        document.addEventListener('pointerdown', onPointer);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onPointer);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    return (
        <Bar ref={root} aria-label="Menu">
            {brand}
            <Divider aria-hidden="true" />
            {menus.map((menu) => {
                const isOpen = open === menu.id;
                return (
                    <Item key={menu.id}>
                        <Trigger
                            type="button"
                            open={isOpen}
                            aria-expanded={isOpen}
                            aria-haspopup="true"
                            onClick={() => setOpen(isOpen ? null : menu.id)}
                        >
                            {menu.label}
                            {menu.badge && <span className="badge">{menu.badge}</span>}
                            <ChevronIcon open={isOpen} />
                        </Trigger>
                        <Popover
                            width={menu.width ?? 280}
                            role="dialog"
                            aria-label={menu.label}
                            style={isOpen ? undefined : { display: 'none' }}
                        >
                            {menu.content}
                        </Popover>
                    </Item>
                );
            })}
        </Bar>
    );
}
