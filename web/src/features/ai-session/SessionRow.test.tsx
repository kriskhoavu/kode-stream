import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SafeSessionRecord } from '../../lib/types';
import { SessionRow } from './SessionRow';
import { closeWindowSession, openEmbeddedSession, setSessionActivity, setWindowMode } from './terminalSessions';

Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });

vi.mock('../../shared/api', () => ({ api: { embeddedAISession: vi.fn(), embeddedAISessionGrant: vi.fn() } }));

const record: SafeSessionRecord = { id: 'one', workspaceId: 'ws-1', provider: 'claude', intent: 'card_context', requestedBranch: 'feature/retry', state: 'running', startedAt: new Date().toISOString(), lastKnownAt: '', live: true };
const session = { id: 'one', itemId: 'p1', workspaceId: 'ws-1', provider: 'claude', intent: 'card_context' as const, state: 'running' as const, startedAt: '' };

function open() {
	act(() => { openEmbeddedSession({ session, record, grant: { sessionId: 'one', token: 'token', expiresAt: '' } }); });
}

describe('SessionRow', () => {
	beforeEach(() => { localStorage.clear(); });

	afterEach(() => {
		act(() => { closeWindowSession('one'); setWindowMode('floating'); });
		cleanup();
	});

	it('shows what the session is, its state and that it has no window', () => {
		render(<SessionRow record={record} />);
		const row = screen.getByRole('button', { name: /^Claude/ });
		expect(row).toHaveTextContent('Running');
		expect(row).toHaveTextContent('feature/retry');
		expect(row).toHaveTextContent('Works in its terminal');
		expect(row).toHaveTextContent('No window open');
		expect(row).not.toHaveTextContent('Needs you');
	});

	it('follows its window from floating to docked to minimized, and a click brings it back', () => {
		render(<SessionRow record={record} />);
		open();
		const row = screen.getByRole('button', { name: /^Claude/ });
		expect(row).toHaveTextContent('In its window');
		act(() => { setWindowMode('side_panel'); });
		expect(row).toHaveTextContent('Docked on the right');
		act(() => { setWindowMode('minimized'); });
		expect(row).toHaveTextContent('Minimized');
		fireEvent.click(row);
		expect(row).toHaveTextContent('Docked on the right');
	});

	it('says what the agent does now, without the spinner of its terminal title', () => {
		render(<SessionRow record={record} />);
		open();
		act(() => { setSessionActivity('one', '\u2733 Fix the retry test'); });
		expect(screen.getByText('Fix the retry test')).toBeInTheDocument();
	});

	it('has a place for what the agent needs from the person', () => {
		render(<SessionRow record={record} needs="approve the command" />);
		expect(screen.getByText('Needs you: approve the command')).toBeInTheDocument();
	});
});
