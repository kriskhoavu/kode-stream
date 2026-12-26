import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkstreamPage } from './WorkstreamPage';
import { readStringPreference } from '../shared/preferences/store';
import type { ClaudeTranscript, ItemSummary, SafeSessionRecord, WorkstreamBranchLoadResult } from '../lib/types';
import type { HarnessController } from '../features/harness/useHarness';
import { ItemAgentsView } from '../features/item-workspace/ItemAgentsView';
import { SessionWindow } from '../features/ai-session/SessionWindow';
import { closeWindowSession, notifyEmbeddedSessionEnded, setWindowMode } from '../features/ai-session/terminalSessions';

Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });

vi.mock('../features/ai-session/EmbeddedTerminal', () => ({
	TerminalHeader: () => null,
	EmbeddedTerminal: ({ initial, visible }: { initial: { session: { id: string } }; visible: boolean }) => <section data-testid={`terminal-${initial.session.id}`} hidden={!visible}><textarea aria-label="Agent terminal input" /></section>
}));

const workspace = { id: 'r1', name: 'Sample', path: '/repo', baselineBranch: 'main', sources: ['plans'], createdAt: '2026-10-01T00:00:00Z' };
const item: ItemSummary = { id: 'p1', workspaceId: 'r1', workspaceName: 'Sample', branch: 'main', scope: 'platform', identifier: 'PM-043', title: 'Card agents', status: 'in_progress', tags: [], metadataSource: 'plan.yaml', itemPath: 'plans/platform/PM-043' };
const quiet: ItemSummary = { ...item, id: 'p2', identifier: 'PM-044', title: 'Quiet card', itemPath: 'plans/platform/PM-044' };

function record(id: string, provider: string, live: boolean, itemId = 'p1'): SafeSessionRecord {
	return { id, workspaceId: 'r1', planRef: { itemId, itemPath: 'plans/platform/PM-043', branchKey: 'main' }, provider, intent: 'card_context', requestedBranch: 'main', state: live ? 'running' : 'exited', startedAt: '2026-10-03T08:00:00Z', lastKnownAt: '2026-10-03T08:00:00Z', live };
}

function stubBoard(records: SafeSessionRecord[], transcripts: ClaudeTranscript[] = []) {
	const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url === '/api/workspaces/r1/workstream/checkout') return Promise.resolve(response(branchResult([item, quiet])));
		if (url.startsWith('/api/ai/session-records')) return Promise.resolve(response(records));
		if (url.startsWith('/api/workspaces/r1/claude-transcripts')) return Promise.resolve(response(transcripts));
		if (url === '/api/ai/sessions/live-1' && !init?.method) return Promise.resolve(response({ id: 'live-1', itemId: 'p1', workspaceId: 'r1', provider: 'claude', intent: 'card_context', state: 'running', startedAt: '' }));
		if (url === '/api/ai/sessions/live-1/grant') return Promise.resolve(response({ sessionId: 'live-1', token: 'fresh', expiresAt: '' }));
		if (url.includes('/files')) return Promise.resolve(response([]));
		if (url === '/api/saved-filters') return Promise.resolve(response([]));
		if (url === '/api/workspaces/r1/git/branches') return Promise.resolve(response({ workspaceId: 'r1', current: 'main', branches: ['main'] }));
		return Promise.resolve(response({}));
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

function board(refreshKey = 0) {
	return <><WorkstreamPage workspace={workspace} refreshKey={refreshKey} onOpenPlan={() => undefined} onWorkspacesChanged={() => undefined} /><SessionWindow workspaces={[workspace]} /></>;
}

function renderBoard() {
	return render(board());
}

async function openAgentsTab(title: string) {
	const drawer = await openDrawer(title);
	fireEvent.click(within(drawer).getByRole('button', { name: /^Agents/ }));
	return drawer;
}

async function openDrawer(title: string) {
	fireEvent.click(await screen.findByText(title, { selector: '.plan-card *' }));
	return screen.findByLabelText('Item preview');
}

beforeEach(() => {
	localStorage.clear();
	sessionStorage.clear();
});

afterEach(() => {
	act(() => {
		closeWindowSession('live-1');
		setWindowMode('floating');
	});
	vi.unstubAllGlobals();
});

describe('WorkstreamPage card agents', () => {
	it('shows a chip per live session, +N past three, a hollow chip for an active terminal conversation, and nothing for ended ones', async () => {
		const active: ClaudeTranscript = { sessionId: '11111111-1111-4111-8111-111111111111', startedAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), messages: 4, itemIds: ['p1'] };
		stubBoard([record('live-1', 'claude', true), record('live-2', 'codex', true), record('live-3', 'copilot', true), record('live-4', 'opencode', true), record('ended-1', 'codex', false)], [active]);
		renderBoard();
		const cluster = await screen.findByRole('group', { name: 'Agents on Card agents' });
		expect(within(cluster).getAllByRole('button', { name: /Open the running/ })).toHaveLength(3);
		expect(within(cluster).getByRole('button', { name: 'Show all 5 agents' })).toHaveTextContent('+2');
		expect(screen.getByRole('button', { name: 'Start an agent session for Quiet card' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Start an agent session for Card agents' })).not.toBeInTheDocument();
	});

	it('shows the window of a live session from its chip, and leaves the drawer closed', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		fireEvent.click(await screen.findByRole('button', { name: 'Open the running Claude session' }));
		const sessionWindow = await screen.findByRole('region', { name: 'Session window' });
		expect(await within(sessionWindow).findByTestId('terminal-live-1')).toBeVisible();
		expect(screen.queryByLabelText('Item preview')).not.toBeInTheDocument();
	});

	it('drops a session from the card as soon as it is reported ended, even while the server still lists it live', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		await screen.findByRole('button', { name: 'Open the running Claude session' });
		act(() => { notifyEmbeddedSessionEnded('live-1'); });
		expect(screen.queryByRole('button', { name: 'Open the running Claude session' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Start an agent session for Card agents' })).toBeInTheDocument();
		await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
		expect(screen.queryByRole('button', { name: 'Open the running Claude session' })).not.toBeInTheDocument();
	});

	it('shows the window from a live row while the document stays in the drawer', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		const drawer = await openAgentsTab('Card agents');
		const row = await within(drawer).findByRole('button', { name: /^Claude/ });
		expect(row).toHaveTextContent('No window open');
		fireEvent.click(row);
		expect(await screen.findByTestId('terminal-live-1')).toBeVisible();
		expect(within(drawer).queryByTestId('terminal-live-1')).not.toBeInTheDocument();
		expect(within(drawer).getByText('Document')).toBeInTheDocument();
		expect(row).toHaveTextContent('In its window');
	});

	it('stands beside a window docked on the right', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		const drawer = await openAgentsTab('Card agents');
		expect(drawer.style.getPropertyValue('--drawer-right')).toBe('0px');
		fireEvent.click(await within(drawer).findByRole('button', { name: /^Claude/ }));
		await screen.findByTestId('terminal-live-1');
		act(() => { setWindowMode('side_panel'); });
		expect(screen.getByRole('region', { name: 'Session window' })).toHaveStyle({ width: '518px' });
		expect(drawer.style.getPropertyValue('--drawer-right')).toBe('518px');
		expect(within(drawer).getByRole('button', { name: /^Claude/ })).toHaveTextContent('Docked on the right');
		act(() => { setWindowMode('minimized'); });
		expect(drawer.style.getPropertyValue('--drawer-right')).toBe('0px');
	});

	it('collapses the Work Item panel to a rail, remembers it, and reopens on the tab picked from the rail', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		const drawer = await openDrawer('Card agents');
		fireEvent.click(within(drawer).getByRole('button', { name: 'Collapse work item panel' }));
		expect(within(drawer).queryByRole('tablist', { name: 'Work item side panel' })).not.toBeInTheDocument();
		expect(drawer.querySelector('.plan-drawer-body')).toHaveClass('work-item-collapsed');
		expect(readStringPreference('workstream.drawer.workItemCollapsed')).toBe('1');
		fireEvent.click(within(drawer).getByRole('button', { name: 'Open Git' }));
		expect(within(drawer).getByRole('tablist', { name: 'Work item side panel' })).toBeInTheDocument();
		expect(within(drawer).getByRole('button', { name: /^Git/ })).toHaveClass('active');
		expect(readStringPreference('workstream.drawer.workItemCollapsed')).toBe('0');
	});

	// The app bumps refreshKey whenever the window regains focus.
	it('keeps the cards and an open drawer on screen when the app refreshes', async () => {
		const fetchMock = stubBoard([record('live-1', 'claude', true)]);
		const view = renderBoard();
		await openAgentsTab('Card agents');
		fireEvent.click(await screen.findByRole('button', { name: 'Open the running Claude session' }));
		const terminal = await screen.findByTestId('terminal-live-1');
		const boardLoads = () => fetchMock.mock.calls.filter(([url]) => String(url) === '/api/workspaces/r1/workstream/checkout').length;
		const before = boardLoads();
		view.rerender(board(1));
		expect(document.querySelector('.plan-card.skeleton')).toBeNull();
		expect(screen.getByRole('button', { name: 'Start an agent session for Quiet card' })).toBeInTheDocument();
		expect(screen.getByLabelText('Item preview')).toBeInTheDocument();
		await waitFor(() => expect(boardLoads()).toBe(before + 1));
		expect(document.querySelector('.plan-card.skeleton')).toBeNull();
		expect(screen.getByTestId('terminal-live-1')).toBe(terminal);
	});

	it('opens the Agents tab beside the document from the launcher of a card with no live session', async () => {
		stubBoard([]);
		renderBoard();
		fireEvent.click(await screen.findByRole('button', { name: 'Start an agent session for Quiet card' }));
		const drawer = await screen.findByLabelText('Item preview');
		expect(within(drawer).getByRole('button', { name: /New session|Open AI session/ })).toBeInTheDocument();
		expect(within(drawer).getByText('Document')).toBeInTheDocument();
		// The launcher brings the tab back after the person chose another.
		fireEvent.click(within(drawer).getByRole('button', { name: /^Info/ }));
		expect(within(drawer).getByRole('button', { name: /^Agents/ })).not.toHaveClass('active');
		fireEvent.click(screen.getByRole('button', { name: 'Start an agent session for Quiet card' }));
		expect(within(drawer).getByRole('button', { name: /^Agents/ })).toHaveClass('active');
	});

	it('keeps the window and its terminal when the drawer closes, and keeps Escape typed into the terminal', async () => {
		stubBoard([record('live-1', 'claude', true)]);
		renderBoard();
		const drawer = await openAgentsTab('Card agents');
		fireEvent.click(await within(drawer).findByRole('button', { name: /^Claude/ }));
		const terminal = await screen.findByTestId('terminal-live-1');
		fireEvent.keyDown(screen.getByLabelText('Agent terminal input'), { key: 'Escape' });
		expect(screen.getByLabelText('Item preview')).toBeInTheDocument();
		fireEvent.click(within(drawer).getAllByRole('button', { name: 'Close preview' })[0]);
		await waitFor(() => expect(screen.queryByLabelText('Item preview')).not.toBeInTheDocument());
		expect(screen.getByTestId('terminal-live-1')).toBe(terminal);
		expect(terminal).toBeVisible();
	});

	it('mounts one terminal while the drawer, the item page and the window show the same session', async () => {
		const live = record('live-1', 'claude', true);
		stubBoard([live]);
		const harness = { client: {}, state: { runs: {}, details: {}, tasks: {}, decisions: {} }, loadRun: vi.fn() } as unknown as HarnessController;
		render(<>
			{board()}
			<div data-testid="item-page"><ItemAgentsView title="Card agents" path="plans" itemId="p1" workspaceId="r1" branch="main" agents={{ key: 'p1', live: [live], ended: [], transcripts: [] }} harness={harness} headless={{ disabledReason: 'Off' }} onReloadAgents={vi.fn()} onBack={vi.fn()} /></div>
		</>);
		const drawer = await openAgentsTab('Card agents');
		const inDrawer = await within(drawer).findByTitle("Show this session's window");
		const inItemPage = within(screen.getByTestId('item-page')).getByTitle("Show this session's window");
		fireEvent.click(inItemPage);
		await screen.findByTestId('terminal-live-1');
		fireEvent.click(inDrawer);
		expect(screen.getAllByTestId('terminal-live-1')).toHaveLength(1);
		expect(screen.getByRole('region', { name: 'Session window' })).toContainElement(screen.getByTestId('terminal-live-1'));
		expect(inDrawer).toHaveTextContent('In its window');
		expect(inItemPage).toHaveTextContent('In its window');
	});

	it('opens an ended session in the pane, which closes back to the document', async () => {
		stubBoard([record('ended-1', 'codex', false)]);
		renderBoard();
		const drawer = await openAgentsTab('Card agents');
		fireEvent.click(await within(drawer).findByRole('button', { name: /Earlier/ }));
		fireEvent.click(within(drawer).getByRole('button', { name: /^Codex/ }));
		expect(within(drawer).getByRole('region', { name: 'Codex session' })).toHaveTextContent('Exited');
		expect(within(drawer).queryByText('Document')).not.toBeInTheDocument();
		fireEvent.click(within(drawer).getByRole('button', { name: 'Close agent' }));
		expect(within(drawer).getByText('Document')).toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
	});

	it('says that a linked session does not exist once the sessions are read, and leads back to the document', async () => {
		const fetchMock = stubBoard([record('ended-1', 'codex', false)]);
		const answer = fetchMock.getMockImplementation()!;
		let read = () => {};
		fetchMock.mockImplementation((input, init) => (String(input).startsWith('/api/ai/session-records') ? new Promise((resolve) => { read = () => resolve(response([record('ended-1', 'codex', false)])); }) : answer(input, init)));
		render(<WorkstreamPage workspace={workspace} refreshKey={0} focusedItemId="p1" focusedSessionId="gone" onOpenPlan={() => undefined} onWorkspacesChanged={() => undefined} />);
		const drawer = await screen.findByLabelText('Item preview');
		expect(await within(drawer).findByText('Loading session…')).toBeInTheDocument();
		await act(async () => read());
		expect(within(drawer).getByRole('alert')).toHaveTextContent('This card has no such session.');
		expect(within(drawer).queryByText('Loading session…')).not.toBeInTheDocument();
		fireEvent.click(within(drawer).getByRole('button', { name: 'Show the document' }));
		expect(within(drawer).getByText('Document')).toBeInTheDocument();
	});
});

function branchResult(items: ItemSummary[]): WorkstreamBranchLoadResult {
	return { workspaceId: 'r1', branch: 'main', selectedBranch: 'main', branchRef: 'refs/heads/main', commit: '', currentCheckoutBranch: 'main', sourceMode: 'working_tree', mode: 'working_tree', editable: true, scannedAt: '2026-10-03T00:00:00Z', itemCount: items.length, warnings: [], items };
}

function response(body: unknown, ok = true, status = 200): Response {
	return { ok, status, json: async () => body } as Response;
}
