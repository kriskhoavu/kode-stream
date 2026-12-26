import { useCallback, useRef, useState } from 'react';
import { useMenuPopover } from '../../components/overlay';

/** The menu of a button in a chat. When it closes while it holds the focus, the button takes the focus back. */
export function useMenuButton() {
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const close = useCallback(() => {
		if (menu.current?.contains(document.activeElement)) button.current?.focus();
		setOpen(false);
	}, []);
	const menu = useMenuPopover(open, close);
	const toggle = useCallback(() => setOpen((shown) => !shown), []);
	return { open, close, toggle, button, menu };
}
