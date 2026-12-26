import { AppWindow, Minus, PanelRight } from 'lucide-react';
import type { SafeSessionRecord } from '../../lib/types';
import { AgentFace, providerTone } from '../../components/AgentFace';
import { sessionGlyph } from '../sessions/SessionCard';
import { formatAge } from '../sessions/sessionDisplay';
import { sessionName } from './providerDisplay';
import { showSessionWindow, useSessionPlace, type SessionPlace } from './terminalSessions';
import './sessionRow.css';

const places: Record<SessionPlace, { icon: typeof AppWindow; label: string }> = {
	window: { icon: AppWindow, label: 'In its window' },
	docked: { icon: PanelRight, label: 'Docked on the right' },
	minimized: { icon: Minus, label: 'Minimized' },
	none: { icon: AppWindow, label: 'No window open' }
};

// SessionRow is a live interactive session everywhere but in its window: what it is, what it does now and where its
// window is. A click shows the window.
export function SessionRow({ record, needs }: { record: SafeSessionRecord; /** What the agent waits on the person for. */ needs?: string }) {
	const { place, activity } = useSessionPlace(record.id);
	const glyph = sessionGlyph(record);
	const { icon: PlaceIcon, label } = places[place];
	return <button type="button" className="session-row" title="Show this session's window" onClick={() => showSessionWindow(record)}>
		<AgentFace status={needs ? 'waiting' : glyph.status} tone={providerTone(record.provider)} size="sm" />
		<span className="session-row-text">
			<strong>{sessionName(record)}</strong>
			<span className="session-row-facts">{[glyph.label, formatAge(record.startedAt), record.requestedBranch].filter(Boolean).join(' · ')}</span>
			<span className="session-row-now">{activity ?? (record.state === 'starting' ? 'Starts its terminal' : 'Works in its terminal')}</span>
			{needs && <span className="session-row-needs">Needs you: {needs}</span>}
			<span className="session-row-place"><PlaceIcon size={13} aria-hidden="true" /> {label} · show</span>
		</span>
	</button>;
}
