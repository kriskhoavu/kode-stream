// A board card keeps one identity while its key gains a plan or its run moves it to another column. This module reads
// where the cards are before and after a render, and plays the difference: a card that changed its column flies
// there, and the cards it passed slide to their new place.

// Where a card is, measured from the board's own corner: what is above the board may grow or shrink in the same
// render, and that moves no card on the board.
export interface CardPlace {
	key: string;
	column: string;
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface BoardSnapshot {
	places: Map<string, CardPlace>;
	elements: Map<string, HTMLElement>;
	width: number;
	focused?: HTMLElement;
}

export interface CardFlight { key: string; dx: number; dy: number }

export interface MotionPlan {
	flights: CardFlight[];
	slides: CardFlight[];
}

// More cards than this changing at once is a new board, such as another checkout, and a new board does not move.
export const maxMoversAtOnce = 4;
const resizeThreshold = 4;
const flightLayer = 40;

// The copy in flight for each card, so a card that moves again before it lands has one copy, not two.
const ghosts = new Map<string, HTMLElement>();

export function planMotion(before: Map<string, CardPlace>, after: Map<string, CardPlace>, still?: string): MotionPlan {
	const plan: MotionPlan = { flights: [], slides: [] };
	const moved: string[] = [];
	let resized = 0;
	for (const [key, now] of after) {
		const was = before.get(key);
		if (!was) continue;
		if (was.column !== now.column) moved.push(key);
		else if (Math.abs(was.height - now.height) > resizeThreshold) resized += 1;
	}
	if (moved.length + resized === 0 || moved.length + resized > maxMoversAtOnce) return plan;
	for (const [key, now] of after) {
		const was = before.get(key);
		if (!was) continue;
		const shift = { key, dx: was.left - now.left, dy: was.top - now.top };
		if (Math.abs(shift.dx) < 1 && Math.abs(shift.dy) < 1) continue;
		// A card a person dropped is already where the pointer left it.
		if (was.column !== now.column) { if (key !== still) plan.flights.push(shift); }
		else plan.slides.push(shift);
	}
	return plan;
}

export function readBoard(board: HTMLElement): BoardSnapshot {
	const places = new Map<string, CardPlace>();
	const elements = new Map<string, HTMLElement>();
	const frame = board.getBoundingClientRect();
	for (const element of board.querySelectorAll<HTMLElement>('[data-card-key]')) {
		const key = element.dataset.cardKey ?? '';
		if (!key || places.has(key)) continue;
		const rect = element.getBoundingClientRect();
		places.set(key, { key, column: element.closest<HTMLElement>('[data-status]')?.dataset.status ?? '', left: rect.left - frame.left + board.scrollLeft, top: rect.top - frame.top + board.scrollTop, width: rect.width, height: rect.height });
		elements.set(key, element);
	}
	const active = document.activeElement;
	const focused = active instanceof HTMLElement && active.dataset.cardKey && board.contains(active) ? active : undefined;
	return { places, elements, width: frame.width, focused };
}

export function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// settleBoard runs after a render, with the board as it was before it.
export function settleBoard(board: HTMLElement, before: BoardSnapshot, still?: string): MotionPlan {
	const after = readBoard(board);
	// A card that moved to another column is a new element, so the keyboard's place on it moves with it.
	const lost = before.focused && !before.focused.isConnected ? after.elements.get(before.focused.dataset.cardKey ?? '') : undefined;
	lost?.focus({ preventScroll: true });
	const plan = planMotion(before.places, after.places, still);
	// A hidden page draws no frame, so a move made there would wait and then play from a place that is long gone.
	if (reducedMotion() || document.hidden || Math.abs(after.width - before.width) > 1) return plan;
	// Every place is read before the first card moves, so no move forces a layout.
	const landings = plan.flights.map((flight) => after.elements.get(flight.key)?.getBoundingClientRect());
	// A card that moves again before it lands flies on from where its copy is now.
	const aloft = plan.flights.map((flight) => ghosts.get(flight.key)?.getBoundingClientRect());
	const top = board.getBoundingClientRect().top - board.scrollTop;
	for (const slide of plan.slides) {
		const now = after.places.get(slide.key);
		if (now && inWindow(top + now.top, slide.dy, now.height)) slideCard(after.elements.get(slide.key), slide);
	}
	plan.flights.forEach((flight, index) => flyCard(board, after.elements.get(flight.key), flight, landings[index], aloft[index]));
	return plan;
}

// A long column holds many cards below the window. A slide there moves unseen, so it is not played.
function inWindow(top: number, dy: number, height: number): boolean {
	return Math.min(top, top + dy) < window.innerHeight && Math.max(top, top + dy) + height > 0;
}

export const ease = 'cubic-bezier(.2, .8, .2, 1)';
const slideMs = 350;

// A flight takes longer the further the card goes, between a third and two thirds of a second: slow enough to follow.
export function flightMs(distance: number): number {
	return Math.round(Math.min(620, Math.max(350, 270 + distance * 0.4)));
}

function slideCard(element: HTMLElement | undefined, slide: CardFlight) {
	if (typeof element?.animate !== 'function') return;
	element.animate([{ transform: `translate(${slide.dx}px, ${slide.dy}px)` }, { transform: 'none' }], { duration: slideMs, easing: ease });
}

// A column clips what leaves it, so a copy of the card crosses above the columns while the card waits in its place.
// The copy is the board's sibling, in the page's own layer: a drawer that is open over the board covers it.
function flyCard(board: HTMLElement, element: HTMLElement | undefined, flight: CardFlight, place: DOMRect | undefined, from?: DOMRect) {
	if (!place || typeof element?.animate !== 'function') return;
	ghosts.get(flight.key)?.remove();
	const dx = from ? from.left - place.left : flight.dx;
	const dy = from ? from.top - place.top : flight.dy;
	const duration = flightMs(Math.hypot(dx, dy));
	const ghost = copyCard(board, element, place);
	ghosts.set(flight.key, ghost);
	const land = () => {
		ghost.remove();
		if (ghosts.get(flight.key) === ghost) ghosts.delete(flight.key);
	};
	element.animate([{ opacity: 0 }, { opacity: 0 }], { duration });
	const flying = ghost.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing: ease });
	flying.finished.then(land, land);
}

// copyCard lays a copy of a card over the board, at place. No pointer, key or screen reader reaches the copy.
export function copyCard(board: HTMLElement | null, element: HTMLElement, place: DOMRect): HTMLElement {
	const ghost = element.cloneNode(true) as HTMLElement;
	for (const name of ['data-card-key', 'data-item-id', 'role', 'tabindex', 'draggable']) ghost.removeAttribute(name);
	ghost.setAttribute('aria-hidden', 'true');
	ghost.inert = true;
	ghost.classList.add('card-flight');
	Object.assign(ghost.style, { position: 'fixed', left: `${place.left}px`, top: `${place.top}px`, width: `${place.width}px`, height: `${place.height}px`, margin: '0', zIndex: String(flightLayer), pointerEvents: 'none' });
	(board?.parentElement ?? document.body).appendChild(ghost);
	return ghost;
}

export function clearFlights() {
	for (const ghost of ghosts.values()) ghost.remove();
	ghosts.clear();
}
