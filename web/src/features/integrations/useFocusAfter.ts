import { useEffect, useRef } from 'react';

type Find = () => HTMLElement | null | undefined;

/**
 * Moves focus to an element that the next render draws. A control that goes away when a person uses it, such as
 * Connect Jira or the button that removes a folder, would otherwise leave focus on the page.
 */
export function useFocusAfter(): (find: Find) => void {
	const pending = useRef<Find | null>(null);
	useEffect(() => {
		const find = pending.current;
		pending.current = null;
		find?.()?.focus();
	});
	return (find) => { pending.current = find; };
}
