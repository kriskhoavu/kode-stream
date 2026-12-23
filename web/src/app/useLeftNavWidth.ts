import { useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { usePanelResize, type PanelSize } from '../components/usePanelResize';
import { readStringPreference, writePreference } from '../shared/preferences/store';

const preference = 'leftNavWidth';
const property = '--left-nav-width';
/** The left nav's width in pixels: what it starts with, how far a person can drag it, and what it takes while folded. */
export const leftNavWidths = { initial: 272, min: 232, max: 520, collapsed: 72 } as const satisfies PanelSize & { initial: number };

function stored(): number {
	const width = Number(readStringPreference(preference));
	return Number.isFinite(width) && width > 0 ? Math.min(leftNavWidths.max, Math.max(leftNavWidths.min, Math.round(width))) : leftNavWidths.initial;
}

/**
 * The width that the person gave the left nav. This browser keeps it. A drag all the way in folds the left nav, as its
 * button does, and a drag out opens it again.
 */
export function useLeftNavWidth(collapsed: boolean, setCollapsed: (collapsed: boolean) => void) {
	const shellRef = useRef<HTMLDivElement | null>(null);
	const [width, setWidth] = useState(stored);
	const resize = usePanelResize();

	const keep = (next: number) => {
		setWidth(next);
		writePreference(preference, String(next));
	};
	const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => resize(event, {
		size: leftNavWidths,
		width,
		collapsed,
		edge: 'right',
		// The shell takes the width at once. The state follows when the drag ends, so a drag draws the page once.
		onWidth: (next) => shellRef.current?.style.setProperty(property, `${next}px`),
		onCollapsed: (next, opens) => { setCollapsed(next); setWidth(opens); },
		onEnd: (shape) => keep(shape.width),
	});
	const reset = () => {
		keep(leftNavWidths.initial);
		if (collapsed) setCollapsed(false);
	};

	return { shellRef, style: { [property]: `${width}px` } as CSSProperties, startResize, reset };
}
