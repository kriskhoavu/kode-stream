import type { DragEvent } from 'react';
import { copyCard, ease, reducedMotion } from './cardMotion';

// The browser draws a dragged card upright and faded, and gives no way to turn it. So the browser draws an empty
// picture, and a copy of the card follows the pointer, tilted from the point where the person holds it.

const tilt = '2deg';
const tiltMs = 180;

// The picture must be loaded before a drag starts, or the browser draws a sign of its own.
const emptyPicture = typeof Image === 'function' ? new Image() : undefined;
if (emptyPicture) emptyPicture.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

let drop: (() => void) | undefined;

/** Carries the card of a drag that starts now. The drag's end removes the copy. */
export function carryCard(event: DragEvent<HTMLElement>) {
	drop?.();
	// A person who wants less motion, and a browser without drag pictures, keep the browser's own.
	if (reducedMotion() || !emptyPicture || typeof event.dataTransfer.setDragImage !== 'function') return;
	const card = event.currentTarget;
	const place = card.getBoundingClientRect();
	const from = { x: event.clientX, y: event.clientY };
	const copy = copyCard(card.closest<HTMLElement>('.workstream-board'), card, place);
	copy.classList.add('card-carried');
	copy.style.transformOrigin = `${from.x - place.left}px ${from.y - place.top}px`;
	copy.style.rotate = tilt;
	copy.animate?.([{ rotate: '0deg' }, { rotate: tilt }], { duration: tiltMs, easing: ease });
	event.dataTransfer.setDragImage(emptyPicture, 0, 0);

	const follow = (move: globalThis.DragEvent) => { copy.style.translate = `${move.clientX - from.x}px ${move.clientY - from.y}px`; };
	const listening = new AbortController();
	const options = { capture: true, signal: listening.signal };
	drop = () => {
		listening.abort();
		copy.remove();
		drop = undefined;
	};
	const end = () => drop?.();
	document.addEventListener('dragover', follow, options);
	document.addEventListener('drop', end, options);
	document.addEventListener('dragend', end, options);
	// A card that left the page during its drag gets no dragend. The pointer moves again only after a drag.
	document.addEventListener('mousemove', end, options);
}

/** Removes the copy of a card in the hand, for a board that leaves the page. */
export function dropCarriedCard() { drop?.(); }
