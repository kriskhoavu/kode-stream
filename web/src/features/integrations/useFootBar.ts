import { useLayoutEffect, type RefObject } from 'react';

/** Where the bar stands: in line with the tab's panel, and never outside the window. */
export function barBox(panel: { left: number; width: number }, windowWidth: number): { left: number; width: number } {
	const left = Math.min(Math.max(0, panel.left), windowWidth);
	const right = Math.min(windowWidth, Math.max(left, panel.left + panel.width));
	return { left, width: right - left };
}

/**
 * Keeps a bar at the foot of the window while it shows. The shell's content area clips without scrolling, so a sticky
 * bar would not follow the page, and the panel is a container, so a fixed bar inside it would not leave it. The bar
 * therefore stands beside the panel, takes the panel's place across the window, and the panel keeps free room at its
 * foot for the bar's height. While the bar shows, the page also keeps that height clear when it scrolls to a control
 * that takes the focus, so a menu that opens near the window's foot does not open under the bar.
 */
export function useFootBar(panel: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, shown: boolean): void {
	useLayoutEffect(() => {
		const panelElement = panel.current;
		const barElement = bar.current;
		if (!shown || !panelElement || !barElement) return;
		const place = () => {
			const box = barBox(panelElement.getBoundingClientRect(), document.documentElement.clientWidth);
			barElement.style.setProperty('--ig-savebar-left', `${box.left}px`);
			barElement.style.setProperty('--ig-savebar-width', `${box.width}px`);
			const room = `${barElement.offsetHeight}px`;
			panelElement.style.setProperty('--ig-savebar-room', room);
			document.documentElement.style.scrollPaddingBottom = room;
		};
		place();
		// The panel's width follows the left nav and the window, and the bar's height follows its message.
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
		observer?.observe(panelElement);
		observer?.observe(barElement);
		window.addEventListener('resize', place);
		return () => {
			observer?.disconnect();
			window.removeEventListener('resize', place);
			panelElement.style.removeProperty('--ig-savebar-room');
			document.documentElement.style.scrollPaddingBottom = '';
		};
	}, [panel, bar, shown]);
}
