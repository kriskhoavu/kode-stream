import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearFlights, flightMs, maxMoversAtOnce, planMotion, readBoard, settleBoard } from './cardMotion';
import type { CardPlace } from './cardMotion';

const place = (key: string, column: string, top: number, patch: Partial<CardPlace> = {}): CardPlace => ({ key, column, left: column === 'draft' ? 0 : 200, top, width: 180, height: 100, ...patch });
const board = (...places: CardPlace[]) => new Map(places.map((item) => [item.key, item]));

describe('planMotion', () => {
	it('flies the card that changed its column, and slides the cards it left and joined', () => {
		const before = board(place('a', 'draft', 0), place('b', 'draft', 110), place('c', 'in_progress', 0));
		const after = board(place('b', 'draft', 0), place('a', 'in_progress', 0), place('c', 'in_progress', 110));
		const plan = planMotion(before, after);
		expect(plan.flights).toEqual([{ key: 'a', dx: -200, dy: 0 }]);
		expect(plan.slides).toEqual([{ key: 'b', dx: 0, dy: 110 }, { key: 'c', dx: 0, dy: -110 }]);
	});

	it('moves nothing when no card changed its column or its height, such as a filter that hides cards', () => {
		const before = board(place('a', 'draft', 0), place('b', 'draft', 110), place('c', 'draft', 220));
		const after = board(place('a', 'draft', 0), place('c', 'draft', 110));
		expect(planMotion(before, after)).toEqual({ flights: [], slides: [] });
	});

	it('slides the cards under one that grew or shrank in its column', () => {
		const before = board(place('a', 'draft', 0), place('b', 'draft', 110));
		const after = board(place('a', 'draft', 0, { height: 160 }), place('b', 'draft', 170));
		expect(planMotion(before, after).slides).toEqual([{ key: 'b', dx: 0, dy: -60 }]);
	});

	it('leaves a card a person dropped where the pointer left it', () => {
		const before = board(place('a', 'draft', 0), place('b', 'draft', 110));
		const after = board(place('b', 'draft', 0), place('a', 'in_progress', 0));
		const plan = planMotion(before, after, 'a');
		expect(plan.flights).toEqual([]);
		expect(plan.slides).toEqual([{ key: 'b', dx: 0, dy: 110 }]);
	});

	it('does not move a board that changed as a whole', () => {
		const keys = Array.from({ length: maxMoversAtOnce + 1 }, (_, index) => `k${index}`);
		const before = board(...keys.map((key, index) => place(key, 'draft', index * 110)));
		const after = board(...keys.map((key, index) => place(key, 'in_progress', index * 110)));
		expect(planMotion(before, after).flights).toEqual([]);
	});
});

describe('flightMs', () => {
	it('takes longer the further the card goes, within its bounds', () => {
		expect(flightMs(0)).toBe(350);
		expect(flightMs(400)).toBe(430);
		expect(flightMs(5000)).toBe(620);
	});
});

function boardElement(columns: Record<string, string[]>): HTMLElement {
	const element = document.createElement('div');
	element.innerHTML = Object.entries(columns).map(([status, keys]) => `<div data-status="${status}">${keys.map((key) => `<article class="plan-card" tabindex="0" role="button" data-item-id="${key}" data-card-key="${key}" data-card-kind="plan">${key}</article>`).join('')}</div>`).join('');
	// The board sits in its page, as on the screen.
	const page = document.createElement('section');
	page.appendChild(element);
	document.body.appendChild(page);
	return element;
}

describe('settleBoard', () => {
	afterEach(() => {
		clearFlights();
		document.body.innerHTML = '';
		vi.restoreAllMocks();
		delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
	});

	it('shows a copy of the moved card above the board until it lands, and keeps the card itself out of the tree of copies', async () => {
		let land = () => undefined as void;
		const animate = vi.fn(() => ({ finished: new Promise<void>((resolve) => { land = resolve; }) }));
		HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
		const element = boardElement({ draft: ['a', 'b'], in_progress: [] });
		const before = readBoard(element);
		element.querySelector('[data-status="in_progress"]')?.appendChild(element.querySelector('[data-card-key="a"]') as HTMLElement);
		// jsdom lays nothing out, so the places differ by column alone.
		before.places.set('a', { ...before.places.get('a')!, left: -200 });
		const plan = settleBoard(element, before);
		expect(plan.flights.map((flight) => flight.key)).toEqual(['a']);
		const ghost = document.body.querySelector('.card-flight') as HTMLElement;
		expect(ghost).toHaveAttribute('aria-hidden', 'true');
		expect(ghost).not.toHaveAttribute('data-card-key');
		expect(ghost).not.toHaveAttribute('tabindex');
		expect(element.contains(ghost)).toBe(false);
		// The copy is in the board's page, under whatever the page opens over the board.
		expect(ghost.parentElement).toBe(element.parentElement);
		land();
		await Promise.resolve();
		await Promise.resolve();
		expect(document.body.querySelector('.card-flight')).toBeNull();
	});

	it('keeps one copy of a card that moves again before it lands', async () => {
		const landings: Array<() => void> = [];
		HTMLElement.prototype.animate = vi.fn(() => ({ finished: new Promise<void>((resolve) => { landings.push(resolve); }) })) as unknown as HTMLElement['animate'];
		const element = boardElement({ draft: ['a'], in_progress: [], review: [] });
		const move = (status: string) => {
			const before = readBoard(element);
			before.places.set('a', { ...before.places.get('a')!, left: -200 });
			element.querySelector(`[data-status="${status}"]`)?.appendChild(element.querySelector('[data-card-key="a"]') as HTMLElement);
			settleBoard(element, before);
		};
		move('in_progress');
		const first = document.body.querySelector('.card-flight');
		move('review');
		const copies = document.body.querySelectorAll('.card-flight');
		expect(copies).toHaveLength(1);
		expect(copies[0]).not.toBe(first);
		// The first flight's end leaves the second copy in the air.
		landings.forEach((land) => land());
		await Promise.resolve();
		await Promise.resolve();
		expect(document.body.querySelector('.card-flight')).toBeNull();
	});

	it('moves the keyboard’s place to the card’s new element', () => {
		const element = boardElement({ draft: ['a'], in_progress: [] });
		const old = element.querySelector('[data-card-key="a"]') as HTMLElement;
		old.focus();
		const before = readBoard(element);
		expect(before.focused).toBe(old);
		const fresh = old.cloneNode(true) as HTMLElement;
		old.remove();
		element.querySelector('[data-status="in_progress"]')?.appendChild(fresh);
		settleBoard(element, before);
		expect(document.activeElement).toBe(fresh);
	});

	it('stays still for a person who asked for less motion', () => {
		HTMLElement.prototype.animate = vi.fn(() => ({ finished: Promise.resolve() })) as unknown as HTMLElement['animate'];
		const calm = boardElement({ draft: ['b'], in_progress: [] });
		const then = readBoard(calm);
		then.places.set('b', { ...then.places.get('b')!, left: -200 });
		calm.querySelector('[data-status="in_progress"]')?.appendChild(calm.querySelector('[data-card-key="b"]') as HTMLElement);
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
		settleBoard(calm, then);
		expect(document.body.querySelector('.card-flight')).toBeNull();
	});

	it('plays nothing on a hidden page, where a move would wait for the next frame', () => {
		const animate = vi.fn(() => ({ finished: Promise.resolve() }));
		HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
		const element = boardElement({ draft: ['a', 'b'], in_progress: [] });
		const before = readBoard(element);
		before.places.set('a', { ...before.places.get('a')!, left: -200 });
		element.querySelector('[data-status="in_progress"]')?.appendChild(element.querySelector('[data-card-key="a"]') as HTMLElement);
		vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
		expect(settleBoard(element, before).flights).toHaveLength(1);
		expect(animate).not.toHaveBeenCalled();
		expect(document.body.querySelector('.card-flight')).toBeNull();
	});

	it('slides only the cards a person can see', () => {
		const animate = vi.fn(function (this: HTMLElement) { return { finished: new Promise<void>(() => undefined) }; });
		HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
		const element = boardElement({ draft: ['a', 'b', 'c'] });
		// Card b is in the window and card c is far below it. Card a grew, and both moved down by its growth.
		const tops: Record<string, number> = { a: 0, b: 160, c: window.innerHeight + 4000 };
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			const top = tops[this.dataset.cardKey ?? ''] ?? 0;
			const height = this.dataset.cardKey === 'a' ? 160 : 100;
			return { left: 0, top, width: 180, height, right: 180, bottom: top + height, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
		});
		const before = readBoard(element);
		before.places.set('a', { ...before.places.get('a')!, height: 100 });
		before.places.set('b', { ...before.places.get('b')!, top: 100 });
		before.places.set('c', { ...before.places.get('c')!, top: tops.c - 60 });
		expect(settleBoard(element, before).slides.map((slide) => slide.key)).toEqual(['b', 'c']);
		expect(animate.mock.contexts.map((card) => (card as HTMLElement).dataset.cardKey)).toEqual(['b']);
	});
});
