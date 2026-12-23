import type { PointerEvent as ReactPointerEvent } from 'react';
import { useHorizontalDrag } from './useHorizontalDrag';

/** The widths of a side panel in pixels: how far a person can drag it, and what it takes while it is collapsed. */
export interface PanelSize {
	min: number;
	max: number;
	collapsed: number;
}

/** A panel as a drag leaves it. A collapsed panel keeps the width that it opens with. */
export interface PanelShape {
	collapsed: boolean;
	width: number;
}

export interface PanelResize extends PanelShape {
	size: PanelSize;
	/** The edge of the panel that the handle is on. */
	edge: 'left' | 'right';
	/** The width while the drag goes on. It is called for an open panel only. */
	onWidth: (width: number) => void;
	/** The panel collapses or opens under the drag. */
	onCollapsed: (collapsed: boolean, width: number) => void;
	/** Not called when the drag is cancelled. */
	onEnd?: (shape: PanelShape) => void;
}

/**
 * Where the pointer puts a panel. Past the half between its collapsed width and its narrowest width the panel collapses,
 * as its collapse button does, and it opens again when the pointer comes back over that half.
 */
export function panelUnderDrag(asked: number, size: PanelSize, width: number): PanelShape {
	if (asked < (size.collapsed + size.min) / 2) return { collapsed: true, width };
	return { collapsed: false, width: Math.min(size.max, Math.max(size.min, Math.round(asked))) };
}

/** Resizes a side panel by its handle. Every side panel collapses and opens under the drag in this one way. */
export function usePanelResize() {
	const startDrag = useHorizontalDrag();
	return (event: ReactPointerEvent, panel: PanelResize) => {
		const from = panel.collapsed ? panel.size.collapsed : panel.width;
		const outward = panel.edge === 'right' ? 1 : -1;
		let shape: PanelShape = { collapsed: panel.collapsed, width: panel.width };
		startDrag(event, {
			move: (deltaX) => {
				const next = panelUnderDrag(from + deltaX * outward, panel.size, shape.width);
				if (next.collapsed !== shape.collapsed) panel.onCollapsed(next.collapsed, next.width);
				else if (!next.collapsed) panel.onWidth(next.width);
				shape = next;
			},
			end: () => panel.onEnd?.(shape),
		});
	};
}
