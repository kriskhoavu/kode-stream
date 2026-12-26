import { useEffect } from 'react';

/** Reads a list at once, then at each interval and when the window becomes visible. A hidden window waits. */
export function usePoll(on: boolean, read: () => void, everyMs: number) {
	useEffect(() => {
		if (!on) return;
		const whenVisible = () => { if (document.visibilityState !== 'hidden') read(); };
		read();
		const timer = window.setInterval(whenVisible, everyMs);
		document.addEventListener('visibilitychange', whenVisible);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener('visibilitychange', whenVisible);
		};
	}, [everyMs, on, read]);
}
