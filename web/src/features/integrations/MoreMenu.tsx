import { useCallback, useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useMenuPopover } from '../../components/overlay';

export interface MenuAction {
	label: string;
	danger?: boolean;
	disabled?: boolean;
	onSelect: () => void;
}

/** The actions that remove something stand behind one button. The menu closes on Escape, on Tab and on a click outside. */
export function MoreMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
	const [open, setOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement | null>(null);
	const menu = useRef<HTMLDivElement | null>(null);
	const close = useCallback(() => {
		// Focus goes back to the button only from inside the menu, so a click outside keeps what it clicked.
		if (menu.current?.contains(document.activeElement)) trigger.current?.focus();
		setOpen(false);
	}, []);
	const root = useMenuPopover(open, close);

	useEffect(() => {
		if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
	}, [open]);

	return (
		<div className="ig-menu" ref={root}>
			<button ref={trigger} type="button" className="icon-button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((current) => !current)}>
				<MoreHorizontal size={16} aria-hidden="true" />
			</button>
			{open && (
				<div ref={menu} className="ig-menu-pop" role="menu" aria-label={label} onKeyDown={(event) => { if (event.key === 'Tab') close(); }}>
					{actions.map((action) => (
						<button key={action.label} type="button" role="menuitem" className={action.danger ? 'danger' : undefined} disabled={action.disabled} onClick={() => { close(); action.onSelect(); }}>{action.label}</button>
					))}
				</div>
			)}
		</div>
	);
}
