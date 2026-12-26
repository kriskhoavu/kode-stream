import { AppWindow, Minus, PanelRight, Workflow } from 'lucide-react';
import type { SafeSessionRecord } from '../../lib/types';
import { AgentFace, providerTone } from '../../components/AgentFace';
import { chatTitle, chatWindowTitle } from '../chat/chatDisplay';
import { chatNeed, useChatOf } from '../chat/chatSessions';
import { sessionGlyph } from '../sessions/SessionCard';
import { formatAge } from '../sessions/sessionDisplay';
import { sessionName } from './providerDisplay';
import { chatIdOf, sessionPlaces, showSessionWindow, useSessionPlace, type SessionPlace } from './terminalSessions';
import './sessionRow.css';

const placeIcons: Record<SessionPlace, typeof AppWindow> = { window: AppWindow, docked: PanelRight, minimized: Minus, node: Workflow, none: AppWindow };

// SessionRow is a live interactive session everywhere but in its window: what it is, what it does now and where its
// window is. A click shows the window. A chat of a card is such a session too, and its question is what it needs.
export function SessionRow({ record }: { record: SafeSessionRecord }) {
	const { place, activity } = useSessionPlace(record.id);
	const chat = useChatOf()(record);
	const needs = chatNeed(chat);
	const glyph = sessionGlyph(record, chat);
	const PlaceIcon = placeIcons[place];
	const now = chat ? chatTitle(chat) : chatIdOf(record) !== undefined ? 'Works in its chat' : record.state === 'starting' ? 'Starts its terminal' : 'Works in its terminal';
	return <button type="button" className="session-row" title="Show this session's window" onClick={() => showSessionWindow(record)}>
		<AgentFace status={glyph.status} tone={providerTone(record.provider)} size="sm" />
		<span className="session-row-text">
			<strong>{chat ? chatWindowTitle(chat) : sessionName(record)}</strong>
			<span className="session-row-facts">{[glyph.label, formatAge(record.startedAt), record.requestedBranch].filter(Boolean).join(' · ')}</span>
			<span className="session-row-now">{activity ?? now}</span>
			{needs && <span className="session-row-needs">Needs you: {needs}</span>}
			<span className="session-row-place"><PlaceIcon size={13} aria-hidden="true" /> {sessionPlaces[place]} · show</span>
		</span>
	</button>;
}
