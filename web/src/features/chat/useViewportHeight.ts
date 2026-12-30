import { useEffect } from 'react';

const touchQuery = '(hover: none) and (pointer: coarse)';

/**
 * Keeps the height that a touch keyboard leaves, as `--viewport-height` on the document. A phone's browser keeps the
 * page's height while its keyboard is open and scrolls the page instead, which moves the header out of sight. With the
 * page as high as what the keyboard leaves, nothing scrolls: the header stays, and the composer stands on the keyboard.
 */
export function useViewportHeight(): void {
	useEffect(() => {
		const viewport = window.visualViewport;
		if (!viewport || typeof window.matchMedia !== 'function' || !window.matchMedia(touchQuery).matches) return;
		const root = document.documentElement;
		const place = () => {
			root.style.setProperty('--viewport-height', `${Math.round(viewport.height)}px`);
			// The browser may have scrolled the page to the text box before the page took its new height.
			if (viewport.offsetTop > 0) window.scrollTo(0, 0);
		};
		place();
		viewport.addEventListener('resize', place);
		viewport.addEventListener('scroll', place);
		return () => {
			viewport.removeEventListener('resize', place);
			viewport.removeEventListener('scroll', place);
			root.style.removeProperty('--viewport-height');
		};
	}, []);
}
