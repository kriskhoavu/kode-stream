import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { usePanelResize, type PanelSize } from '../../components/usePanelResize';
import { readStringPreference, writePreference } from '../../shared/preferences/store';
import { boundedNumber } from './explorerLayout';

type Side = 'left' | 'right';

const widthPreference = { left: 'workstreamExplorer.leftWidth', right: 'workstreamExplorer.rightWidth' } as const;
const widthProperty = { left: '--explorer-left-width', right: '--explorer-right-width' } as const;
/** The files panel and the inspector of the explorer. */
export const explorerPanelSizes: Record<Side, PanelSize> = {
	left: { min: 300, max: 640, collapsed: 44 },
	right: { min: 220, max: 520, collapsed: 44 },
};

function stored(side: Side, fallback: number): number {
	const size = explorerPanelSizes[side];
	return boundedNumber(readStringPreference(widthPreference[side]), fallback, (width) => Math.min(size.max, Math.max(size.min, width)));
}

/** The explorer's two side panels. This browser keeps their widths. Whoever shows a panel says whether it is collapsed. */
export function useExplorerPanels() {
	const gridRef = useRef<HTMLDivElement | null>(null);
	const [leftCollapsed, setLeftCollapsed] = useState(false);
	const [leftWidth, setLeftWidth] = useState(() => stored('left', 400));
	const [rightWidth, setRightWidth] = useState(() => stored('right', 300));
	const resizePanel = usePanelResize();

	const startResize = (side: Side, event: ReactPointerEvent<HTMLButtonElement>, collapsed: boolean, setCollapsed: (collapsed: boolean) => void) => {
		const setWidth = side === 'left' ? setLeftWidth : setRightWidth;
		const show = (width: number) => {
			gridRef.current?.style.setProperty(widthProperty[side], `${width}px`);
			setWidth(width);
		};
		resizePanel(event, {
			size: explorerPanelSizes[side],
			width: side === 'left' ? leftWidth : rightWidth,
			collapsed,
			edge: side === 'left' ? 'right' : 'left',
			onWidth: show,
			onCollapsed: (next, width) => { setCollapsed(next); setWidth(width); },
			onEnd: (shape) => writePreference(widthPreference[side], String(shape.width)),
		});
	};

	return { gridRef, leftCollapsed, setLeftCollapsed, leftWidth, rightWidth, startResize };
}
