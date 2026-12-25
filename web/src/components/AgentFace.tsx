import type { HarnessAgentRole } from '../lib/types';
import type { HxStatus } from '../features/harness/vocabulary';
import './agent-face.css';

// A face reads an agent's state at a glance: eyes that follow a line while it works, a glance aside while it waits
// on a person, a frown when it failed, a smile when it is done and closed eyes while it is idle.
export type FaceMood = 'working' | 'waiting' | 'troubled' | 'happy' | 'sleepy';

export function faceMood(status: HxStatus): FaceMood {
	switch (status) {
		case 'starting':
		case 'working': return 'working';
		case 'waiting':
		case 'reporter': return 'waiting';
		case 'failed':
		case 'needs_fix': return 'troubled';
		case 'done':
		case 'manual': return 'happy';
		default: return 'sleepy';
	}
}

// Each role keeps one colour, so a person knows the agent before reading its name.
const roleTones: Record<HarnessAgentRole, string> = {
	planner: 'var(--accent-2)',
	plan_reviewer: 'var(--info)',
	code_reviewer: 'var(--info)',
	coder: 'var(--accent)',
	qa_fixer: 'var(--success)'
};

export function roleTone(role: HarnessAgentRole): string {
	return roleTones[role];
}

export function providerTone(provider: string): string {
	return provider.toLowerCase().includes('codex') ? 'var(--success)' : 'var(--accent-2)';
}

export function AgentFace({ status, tone, size = 'md', label }: { status: HxStatus; tone: string; size?: 'xs' | 'sm' | 'md' | 'lg'; /** Read aloud in place of the face. Without one the face is decoration. */ label?: string }) {
	const mood = faceMood(status);
	return <span className={`agent-face agent-face-${size}`} data-mood={mood} style={{ '--agent-face-tone': tone } as React.CSSProperties} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
		<i className="agent-face-eye left" />
		<i className="agent-face-eye right" />
		<i className="agent-face-mouth" />
		{mood === 'sleepy' && <span className="agent-face-z">z</span>}
	</span>;
}
