import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import './agentMode.css';

// One line under each mode: who steers the agent.
export const agentModeHints = { interactive: 'You steer it', headless: 'It works alone' };

// AgentModeTile is one way to start an agent, drawn as a peer of the others beside it: its own icon, its name and one
// line on how the agent works. `name` is the button's accessible name and `title` its description, so the line stays
// a visual hint. `shortcut` is a second, quicker action at the tile's trailing edge, inside the same outline.
export function AgentModeTile({ icon: Icon, label, hint, name, title, disabled, onClick, shortcut }: {
	icon: LucideIcon;
	label: string;
	hint: string;
	name?: string;
	title?: string;
	disabled?: boolean;
	onClick?: () => void;
	shortcut?: ReactNode;
}) {
	return <div className={disabled ? 'agent-mode disabled' : 'agent-mode'}>
		<button type="button" className="agent-mode-main" aria-label={name ?? label} title={title} disabled={disabled} onClick={onClick}>
			<span className="agent-mode-icon" aria-hidden="true"><Icon size={15} /></span>
			<span className="agent-mode-text"><strong>{label}</strong><small>{hint}</small></span>
		</button>
		{shortcut}
	</div>;
}
