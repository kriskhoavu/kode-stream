import { readPreference, writePreference } from '../../shared/preferences/store';

export type WindowMode = 'floating' | 'side_panel' | 'maximized' | 'minimized';
export type WindowPlace = { x: number; y: number; width: number; height: number };
export type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

export interface WindowShape {
	mode: WindowMode;
	/** The mode a minimized or maximized window goes back to. */
	expandedMode: 'floating' | 'side_panel';
	place: WindowPlace;
	/** The width of the window docked on the right. */
	sideWidth: number;
}

const shapeKey = 'sessionWindow.shape';
const minWidth = 520;
const minHeight = 340;
const minSideWidth = 420;
// What a docked window leaves for the card's drawer: the drawer's narrowest width and the gap at its left.
const drawerRoom = 484;

function defaultShape(): WindowShape {
	const width = Math.min(980, Math.max(minWidth, Math.floor(window.innerWidth * 0.62)));
	const height = Math.min(720, Math.max(minHeight, Math.floor(window.innerHeight * 0.58)));
	return {
		mode: 'floating',
		expandedMode: 'floating',
		place: { width, height, x: Math.max(24, window.innerWidth - width - 32), y: Math.max(24, window.innerHeight - height - 72) },
		sideWidth: Math.floor(window.innerWidth * 0.36)
	};
}

export function readShape(): WindowShape {
	return fitShape(readPreference(shapeKey, parseShape, defaultShape()));
}

export function saveShape(shape: WindowShape) {
	writePreference(shapeKey, shape);
}

/** The shape kept inside the viewport. */
export function fitShape(shape: WindowShape): WindowShape {
	return { ...shape, place: fitPlace(shape.place), sideWidth: fitSideWidth(shape.sideWidth) };
}

export function fitPlace(place: WindowPlace): WindowPlace {
	const width = Math.min(Math.max(minWidth, window.innerWidth - 32), Math.max(minWidth, place.width));
	const height = Math.min(Math.max(minHeight, window.innerHeight - 32), Math.max(minHeight, place.height));
	return {
		width,
		height,
		x: Math.min(window.innerWidth - width - 16, Math.max(16, place.x)),
		y: Math.min(window.innerHeight - height - 16, Math.max(16, place.y))
	};
}

export function fitSideWidth(width: number): number {
	return Math.min(Math.max(minSideWidth, width), Math.max(minSideWidth, window.innerWidth - drawerRoom));
}

/** The viewport cannot hold a docked window and the drawer beside it. */
export function isNarrow(): boolean {
	return window.innerWidth < minSideWidth + drawerRoom;
}

/** How the window is drawn: a viewport too narrow for a docked window and the drawer beside it maximizes it. */
export function drawnMode(shape: WindowShape): WindowMode {
	if (shape.mode !== 'side_panel') return shape.mode;
	return window.innerWidth - shape.sideWidth < drawerRoom ? 'maximized' : 'side_panel';
}

export function resizePlace(place: WindowPlace, corner: ResizeCorner, deltaX: number, deltaY: number): WindowPlace {
	const west = corner === 'nw' || corner === 'sw';
	const north = corner === 'nw' || corner === 'ne';
	return {
		x: west ? place.x + deltaX : place.x,
		y: north ? place.y + deltaY : place.y,
		width: place.width + (west ? -deltaX : deltaX),
		height: place.height + (north ? -deltaY : deltaY)
	};
}

function parseShape(value: unknown): WindowShape | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const { mode, expandedMode, place, sideWidth } = value as Partial<WindowShape>;
	const { x, y, width, height } = (place ?? {}) as Partial<WindowPlace>;
	if (mode !== 'floating' && mode !== 'side_panel' && mode !== 'maximized' && mode !== 'minimized') return undefined;
	if (![x, y, width, height, sideWidth].every(Number.isFinite)) return undefined;
	return { mode, expandedMode: expandedMode === 'side_panel' ? 'side_panel' : 'floating', place: { x, y, width, height } as WindowPlace, sideWidth: sideWidth as number };
}
