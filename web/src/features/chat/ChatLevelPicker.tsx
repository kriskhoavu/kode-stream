import { useCallback, useRef, useState } from 'react';
import { Check, ChevronDown, Lock, Pencil } from 'lucide-react';
import { useMenuPopover } from '../../components/overlay';
import type { ChatLevel } from '../../lib/types';
import { chatLevel, chatLevels } from './chatLevels';

/** A level that changes files has the pencil, and one that changes nothing has the lock. */
export function LevelIcon({ level, size = 12 }: { level: ChatLevel; size?: number }) {
	return level === 'ask' || level === 'edit' ? <Pencil size={size} aria-hidden="true" /> : <Lock size={size} aria-hidden="true" />;
}

/** What the chat may do, as a button in the composer. A level that is not offered says why. */
export function ChatLevelPicker({ level, refusal, disabled, onChange }: { level: ChatLevel; refusal: (level: ChatLevel) => string | undefined; disabled: boolean; onChange: (level: ChatLevel) => void }) {
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement>(null);
	const close = useCallback(() => {
		if (menu.current?.contains(document.activeElement)) button.current?.focus();
		setOpen(false);
	}, []);
	const menu = useMenuPopover(open, close);
	const { label } = chatLevel(level);
	const choose = (next: ChatLevel) => {
		close();
		if (next !== level) onChange(next);
	};
	return (
		<div className="chat-level" ref={menu}>
			<button ref={button} type="button" className="chat-level-button" aria-label={`What this chat may do: ${label}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((shown) => !shown)}>
				<LevelIcon level={level} />{label}<ChevronDown size={13} aria-hidden="true" />
			</button>
			{open && <div className="workspace-menu chat-level-menu" role="menu" aria-label="What this chat may do">
				<div className="workspace-menu-list">
					{chatLevels.map((offered) => {
						const current = offered.level === level;
						const refused = current ? undefined : refusal(offered.level);
						return <button key={offered.level} type="button" role="menuitemradio" aria-checked={current} disabled={Boolean(refused)} className={current ? 'workspace-menu-item chat-workspace-item active' : 'workspace-menu-item chat-workspace-item'} onClick={() => choose(offered.level)}>
							<LevelIcon level={offered.level} size={15} />
							<span><strong>{offered.label}</strong><small>{refused ?? offered.does}</small></span>
							{current && <Check size={15} aria-hidden="true" />}
						</button>;
					})}
				</div>
			</div>}
		</div>
	);
}
