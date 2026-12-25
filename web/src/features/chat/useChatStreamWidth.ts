import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { usePanelResize } from '../../components/usePanelResize';
import { readStringPreference, removePreference, writePreference } from '../../shared/preferences/store';

const preference = 'chatStreamWidth';
const property = '--chat-stream-asked';
/** The board's width in pixels: how far a person can drag it, what the conversation keeps, and one key press. */
export const chatStreamWidths = { min: 360, max: 1200, conversation: 380, step: 24 } as const;

function stored(): number | undefined {
	const width = Number(readStringPreference(preference));
	return Number.isFinite(width) && width > 0 ? Math.min(chatStreamWidths.max, Math.max(chatStreamWidths.min, Math.round(width))) : undefined;
}

export interface ChatStreamResize {
	start: (event: ReactPointerEvent<HTMLButtonElement>) => void;
	onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
	reset: () => void;
}

/**
 * The width that the person gave the board beside a conversation. This browser keeps it, for every chat. Without one,
 * the board takes its usual width. The board never takes the room that the conversation needs. A drag all the way in
 * closes the board, as its button does, and a drag out opens it again.
 */
export function useChatStreamWidth(setOpen: (open: boolean) => void) {
	const pageRef = useRef<HTMLDivElement | null>(null);
	const [width, setWidth] = useState(stored);
	const resizePanel = usePanelResize();

	const board = () => pageRef.current?.querySelector<HTMLElement>('.chat-stream')?.getBoundingClientRect().width ?? width ?? chatStreamWidths.min;
	const widest = () => Math.max(chatStreamWidths.min, Math.min(chatStreamWidths.max, (pageRef.current?.clientWidth ?? Infinity) - chatStreamWidths.conversation));
	const fit = (asked: number) => Math.max(chatStreamWidths.min, Math.min(widest(), Math.round(asked)));
	const draw = (next: number | undefined) => {
		if (next === undefined) pageRef.current?.style.removeProperty(property);
		else pageRef.current?.style.setProperty(property, `${next}px`);
	};
	const keep = (next: number) => {
		setWidth(next);
		writePreference(preference, String(next));
	};
	// The handle is on the board's left edge, so a move to the left widens the board. The page takes the width at once.
	// The state follows when the drag ends, so a drag draws the page once.
	const start = (event: ReactPointerEvent<HTMLButtonElement>) => resizePanel(event, {
		size: { min: chatStreamWidths.min, max: widest(), collapsed: 0 },
		width: board(),
		collapsed: false,
		edge: 'left',
		onWidth: draw,
		onCollapsed: (collapsed, opens) => {
			if (!collapsed) draw(opens);
			setOpen(!collapsed);
		},
		// A board that the drag closed opens next with the width it had before the drag.
		onEnd: (shape) => { if (shape.collapsed) draw(width); else keep(shape.width); },
	});
	const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		keep(fit(board() + (event.key === 'ArrowLeft' ? chatStreamWidths.step : -chatStreamWidths.step)));
	};
	const reset = () => {
		setWidth(undefined);
		removePreference(preference);
		draw(undefined);
	};

	const style = width === undefined ? undefined : { [property]: `${width}px` } as CSSProperties;
	const resize: ChatStreamResize = { start, onKeyDown, reset };
	return { pageRef, style, resize };
}
