import styled from '@emotion/styled';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { colors, fonts, glass, radius } from '../../UI/theme';

export type MenuEntry =
    | {
          kind?: 'item';
          label: string;
          /** Shortcut shown on the right */
          keys?: string;
          hint?: string;
          disabled?: boolean;
          onSelect: () => void;
      }
    | { kind: 'heading'; label: string }
    | { kind: 'separator' };

const Root = styled.div`
    ${glass}
    background: linear-gradient(160deg, rgba(26, 31, 50, 0.97) 0%, rgba(13, 16, 28, 0.97) 100%);
    position: fixed;
    min-width: 230px;
    max-width: 320px;
    padding: 5px;
    border-radius: ${radius.md};
    z-index: 50;
    animation: pop 110ms ease-out;

    @keyframes pop {
        from {
            opacity: 0;
            transform: scale(0.97);
        }
    }
`;

const Heading = styled.div`
    padding: 6px 10px 4px;
    font-size: 10.5px;
    font-weight: 650;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: ${colors.faint};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
`;

const Separator = styled.div`
    height: 1px;
    margin: 4px 6px;
    background: ${colors.line};
`;

const Item = styled.button`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: ${colors.text};
    font: 500 12.5px ${fonts.sans};
    text-align: left;
    cursor: pointer;

    &:hover:not(:disabled),
    &:focus-visible {
        outline: none;
        background: rgba(139, 157, 255, 0.16);
    }
    &:disabled {
        color: ${colors.faint};
        cursor: default;
    }
    kbd {
        font-family: ${fonts.mono};
        font-size: 10.5px;
        color: ${colors.faint};
    }
`;

interface Props {
    x: number;
    y: number;
    entries: readonly MenuEntry[];
    onClose: () => void;
}

/**
 * A right-click menu at (x, y), kept inside the viewport. Arrow keys move
 * between items; Enter picks; Escape, a click elsewhere, scrolling or
 * resizing closes it.
 */
export function ContextMenu({ x, y, entries, onClose }: Props) {
    const root = useRef<HTMLDivElement | null>(null);
    const [position, setPosition] = useState({ left: x, top: y });

    // Flip or shift to stay on screen
    useLayoutEffect(() => {
        const el = root.current;
        if (!el) return;
        const { width, height } = el.getBoundingClientRect();
        const left = x + width > window.innerWidth - 8 ? Math.max(8, x - width) : x;
        const top = y + height > window.innerHeight - 8 ? Math.max(8, y - height) : y;
        setPosition({ left, top });
        el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }, [x, y]);

    useEffect(() => {
        const onPointer = (e: PointerEvent) => {
            if (root.current && !root.current.contains(e.target as Node)) onClose();
        };
        const onKey = (e: KeyboardEvent) => {
            const el = root.current;
            if (!el) return;
            if (e.key === 'Escape') {
                // Don't let Escape also clear the selection
                e.stopPropagation();
                onClose();
                return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                const items = [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
                const at = items.indexOf(document.activeElement as HTMLButtonElement);
                const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[next]?.focus();
                return;
            }
            // Menu keys stay in the menu, but other shortcuts close it and pass through
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') onClose();
        };
        const close = () => onClose();
        document.addEventListener('pointerdown', onPointer, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('wheel', close, { passive: true });
        window.addEventListener('resize', close);
        return () => {
            document.removeEventListener('pointerdown', onPointer, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('wheel', close);
            window.removeEventListener('resize', close);
        };
    }, [onClose]);

    return (
        <Root ref={root} role="menu" style={position} onContextMenu={(e) => e.preventDefault()}>
            {entries.map((entry, i) => {
                if (entry.kind === 'heading') return <Heading key={i}>{entry.label}</Heading>;
                if (entry.kind === 'separator') return <Separator key={i} role="separator" />;
                return (
                    <Item
                        key={i}
                        type="button"
                        role="menuitem"
                        disabled={entry.disabled}
                        title={entry.hint}
                        onClick={() => {
                            onClose();
                            entry.onSelect();
                        }}
                    >
                        <span>{entry.label}</span>
                        {entry.keys && <kbd>{entry.keys}</kbd>}
                    </Item>
                );
            })}
        </Root>
    );
}
