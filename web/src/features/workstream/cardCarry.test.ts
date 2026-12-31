import type { DragEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carryCard, dropCarriedCard } from './cardCarry';

const copy = () => document.querySelector<HTMLElement>('.card-carried');
const at = (type: string, clientX = 0, clientY = 0) => document.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));

function lift() {
	const card = document.querySelector<HTMLElement>('[data-card-key]')!;
	card.getBoundingClientRect = () => new DOMRect(100, 50, 200, 80);
	const setDragImage = vi.fn();
	carryCard({ currentTarget: card, clientX: 130, clientY: 60, dataTransfer: { setDragImage } } as unknown as DragEvent<HTMLElement>);
	return setDragImage;
}

describe('carryCard', () => {
	beforeEach(() => { document.body.innerHTML = '<main><div class="workstream-board"><article class="plan-card" data-card-key="PM-1" draggable="true">PM-1</article></div></main>'; });
	afterEach(() => { dropCarriedCard(); vi.unstubAllGlobals(); });

	it('tilts a copy from the point the person holds, in place of the browser’s own picture', () => {
		expect(lift()).toHaveBeenCalledOnce();
		expect(copy()?.style).toMatchObject({ rotate: '2deg', transformOrigin: '30px 10px', left: '100px', top: '50px', pointerEvents: 'none' });
		expect(copy()).not.toHaveAttribute('data-card-key');
		at('dragover', 180, 90);
		expect(copy()?.style.translate).toBe('50px 30px');
	});

	it.each(['drop', 'dragend', 'mousemove'])('lets go of the card on %s', (type) => {
		lift();
		at(type);
		expect(copy()).toBeNull();
	});

	it('holds one card at a time', () => {
		lift();
		lift();
		expect(document.querySelectorAll('.card-carried')).toHaveLength(1);
	});

	it('leaves the browser’s own picture to a person who wants less motion', () => {
		vi.stubGlobal('matchMedia', () => ({ matches: true }));
		expect(lift()).not.toHaveBeenCalled();
		expect(copy()).toBeNull();
	});
});
