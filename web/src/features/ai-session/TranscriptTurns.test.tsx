import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenFileContext, workspacePath } from './openFile';
import type { ClaudeTurn } from '../../lib/types';
import { renderMarkdown } from '../content-viewer/renderers/MarkdownPreview';
import { TranscriptTurns, toolSteps, touchedFiles, transcriptBlocks, workGroups } from './TranscriptTurns';

vi.mock('../content-viewer/renderers/MarkdownPreview', async (original) => {
	const actual = await original<typeof import('../content-viewer/renderers/MarkdownPreview')>();
	return { ...actual, renderMarkdown: vi.fn(actual.renderMarkdown) };
});

afterEach(cleanup);

const turns: ClaudeTurn[] = [
	{ role: 'user', text: 'Brief for the planner.' },
	{ role: 'thinking', text: 'Where does the list come from?' },
	{ role: 'tool', text: 'Grep · api/lineitem' },
	{ role: 'tool', text: 'Read · LineItemSearchController.java' },
	{ role: 'assistant', text: 'I am reading the search service.' },
	{ role: 'tool', text: 'Grep · webapp/src' }
];

describe('TranscriptTurns', () => {
	it('can fold a long message of the person, and leaves a short one as it is', () => {
		const pasted = Array.from({ length: 30 }, (_, line) => `line ${line}`).join('\n');
		render(<TranscriptTurns turns={[{ role: 'user', text: 'Short.' }, { role: 'user', text: pasted }, { role: 'user', text: 'x'.repeat(901) }]} label="Conversation" />);
		expect(screen.getByText('Short.')).not.toHaveClass('agent-turn-long');
		const buttons = screen.getAllByRole('button', { name: 'Show all' });
		expect(buttons).toHaveLength(2);
		const text = screen.getByText(/^line 0/);
		expect(text).toHaveClass('agent-turn-long', 'is-folded');
		expect(buttons[0]).toHaveAttribute('aria-expanded', 'false');
		fireEvent.click(buttons[0]);
		expect(text).not.toHaveClass('is-folded');
		expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
		// The whole text stays in the page, so a search of the page finds it folded too.
		expect(text).toHaveTextContent('line 29');
	});

	it('folds the work before an answer into it, and leaves unanswered work open', () => {
		expect(transcriptBlocks(turns).map((block) => [block.work.length, block.turn?.role])).toEqual([[0, 'user'], [3, 'assistant'], [1, undefined]]);
		render(<TranscriptTurns turns={turns} label="Planner conversation" names={{ user: 'Headless', assistant: 'Planner' }} />);
		const items = within(screen.getByRole('list', { name: 'Planner conversation' })).getAllByRole('listitem').filter((item) => item.classList.contains('agent-turn'));
		expect(items).toHaveLength(3);
		const answer = items[1];
		const work = answer.querySelector('details');
		expect(work).not.toHaveAttribute('open');
		expect(work?.querySelector('summary')).toHaveTextContent('1 thought · 2 tool calls');
		expect(answer).toHaveTextContent('I am reading the search service.');
		expect(items[2].querySelector('details')).toHaveAttribute('open');
		expect(items[2].querySelector('summary')).toHaveTextContent('1 tool call');
	});

	it('shows each thought as a thinking line and each run of tool calls as steps, with the tool beside what it was given', () => {
		render(<TranscriptTurns turns={turns} label="Planner conversation" names={{ user: 'Headless', assistant: 'Planner' }} />);
		expect(screen.getByRole('button', { name: 'Planner thought' })).toHaveAttribute('aria-expanded', 'true');
		const calls = screen.getAllByRole('list', { name: 'Planner tool calls' });
		expect(calls).toHaveLength(2);
		const first = within(calls[0]).getAllByRole('listitem');
		expect(first.map((row) => row.dataset.status)).toEqual(['done', 'done']);
		expect(within(first[0]).getByText('Grep', { selector: 'code' })).toBeInTheDocument();
		expect(first[0]).toHaveTextContent('api/lineitem');
		expect(within(calls[1]).getByRole('listitem')).toHaveAttribute('data-status', 'done');
	});

	it('runs the last unanswered step while the agent is live', () => {
		const { rerender } = render(<TranscriptTurns turns={turns} label="Planner conversation" names={{ user: 'Headless', assistant: 'Planner' }} live />);
		const calls = screen.getAllByRole('list', { name: 'Planner tool calls' });
		expect(within(calls[0]).getAllByRole('listitem').map((row) => row.dataset.status)).toEqual(['done', 'done']);
		expect(within(calls[1]).getByRole('listitem')).toHaveAttribute('data-status', 'running');

		rerender(<TranscriptTurns turns={[...turns, { role: 'thinking', text: 'The search lives in webapp.' }]} label="Planner conversation" names={{ user: 'Headless', assistant: 'Planner' }} live />);
		expect(within(screen.getAllByRole('list', { name: 'Planner tool calls' })[1]).getByRole('listitem')).toHaveAttribute('data-status', 'done');
		expect(screen.getByRole('button', { name: 'Planner is thinking' })).toBeInTheDocument();
	});

	it('puts an insert before the turn at its position, counted from the first', () => {
		render(<TranscriptTurns label="Chat" first={-1} turns={[{ role: 'user', text: 'Old' }, { role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi' }]} inserts={[{ id: 'stop', at: 0, node: <li>A line</li> }, { id: 'end', at: 99, node: <li>The end</li> }]} />);
		expect(within(screen.getByRole('list', { name: 'Chat' })).getAllByRole('listitem').map((item) => item.querySelector('p')?.textContent ?? item.textContent)).toEqual(['Old', 'A line', 'Hello', 'Hi', 'The end']);
	});

	it('stays at its end when a scroll event finds another box, and leaves it when the person scrolls up', () => {
		let resized = () => {};
		vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
		try {
			render(<TranscriptTurns label="Chat" turns={turns} endButton />);
			const list = screen.getByRole('list', { name: 'Chat' });
			const size = { width: 600, height: 200, scroll: 1000 };
			Object.defineProperties(list, { clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height }, scrollHeight: { get: () => size.scroll } });
			act(() => resized());
			expect(list.scrollTop).toBe(1000);
			// The window gets narrower: the text is taller, and the event comes before the observer.
			size.width = 400;
			size.scroll = 1600;
			fireEvent.scroll(list);
			expect(list.scrollTop).toBe(1600);
			expect(screen.queryByRole('button', { name: 'Go to the end' })).not.toBeInTheDocument();
			// The same box: the person scrolled.
			list.scrollTop = 300;
			fireEvent.scroll(list);
			expect(screen.getByRole('button', { name: 'Go to the end' })).toBeInTheDocument();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('keeps the place of a person who scrolled up while its window is minimized, and asks for nothing older meanwhile', () => {
		let resized = () => {};
		vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
		try {
			const onReachStart = vi.fn();
			const { rerender } = render(<TranscriptTurns label="Chat" turns={turns} onReachStart={onReachStart} />);
			const list = screen.getByRole('list', { name: 'Chat' });
			const size = { width: 600, height: 200, scroll: 1000 };
			Object.defineProperties(list, { clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height }, scrollHeight: { get: () => size.scroll } });
			act(() => resized());
			list.scrollTop = 400;
			fireEvent.scroll(list);
			onReachStart.mockClear();
			// A list that is not drawn has no box and no place.
			Object.assign(size, { width: 0, height: 0, scroll: 0 });
			list.scrollTop = 0;
			act(() => resized());
			rerender(<TranscriptTurns label="Chat" turns={[...turns, { role: 'user', text: 'More' }, { role: 'assistant', text: 'Done' }]} onReachStart={onReachStart} />);
			expect(onReachStart).not.toHaveBeenCalled();
			Object.assign(size, { width: 600, height: 200, scroll: 1200 });
			act(() => resized());
			expect(list.scrollTop).toBe(400);
			expect(screen.getByRole('button', { name: '2 new messages' })).toBeInTheDocument();
			expect(onReachStart).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it.each([
		['stand before the first row', turns, [{ role: 'user', text: 'Older' }, { role: 'assistant', text: 'Older answer' }] as ClaudeTurn[], 5],
		// The page ends inside an answer, so its last turn and the first row are one row, drawn anew.
		['join the first row', [{ role: 'assistant', text: 'The rest of an answer.' }, { role: 'user', text: 'A question.' }, { role: 'assistant', text: 'An answer.' }] as ClaudeTurn[], [{ role: 'user', text: 'Older' }, { role: 'tool', text: 'Read · a file' }] as ClaudeTurn[], 4]
	])('keeps the place when older turns come in while its window is minimized, and %s', (_name, held, older, rows) => {
		let resized = () => {};
		vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
		try {
			const { rerender } = render(<TranscriptTurns label="Chat" turns={held} />);
			const list = screen.getByRole('list', { name: 'Chat' });
			const size = { width: 600, height: 200, scroll: 1000 };
			Object.defineProperties(list, { clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height }, scrollHeight: { get: () => size.scroll } });
			act(() => resized());
			const last = list.lastElementChild as HTMLElement;
			const wasFirst = list.firstElementChild as HTMLElement;
			let top = 600;
			Object.defineProperty(last, 'offsetTop', { get: () => top });
			list.scrollTop = 400;
			fireEvent.scroll(list);
			Object.assign(size, { width: 0, height: 0, scroll: 0 });
			list.scrollTop = 0;
			act(() => resized());
			// The turns that the list asked for before it was hidden arrive now.
			rerender(<TranscriptTurns label="Chat" first={-older.length} turns={[...older, ...held]} />);
			expect(list.children).toHaveLength(rows);
			expect(list.firstElementChild).not.toBe(wasFirst);
			expect(list.lastElementChild).toBe(last);
			// Once the list is drawn again, the older turns stand 300 px high over the rows that were there.
			top = 900;
			Object.assign(size, { width: 600, height: 200, scroll: 1300 });
			act(() => resized());
			expect(list.scrollTop).toBe(700);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('asks for older turns near the start, and offers the end when the person scrolled up', () => {
		const onReachStart = vi.fn();
		render(<TranscriptTurns label="Chat" turns={turns} onReachStart={onReachStart} endButton />);
		const list = screen.getByRole('list', { name: 'Chat' });
		Object.defineProperties(list, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } });
		list.scrollTo = vi.fn();
		onReachStart.mockClear();
		list.scrollTop = 400;
		fireEvent.scroll(list);
		expect(onReachStart).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole('button', { name: 'Go to the end' }));
		expect(list.scrollTo).toHaveBeenCalledWith({ top: 1000 });
		expect(screen.queryByRole('button', { name: 'Go to the end' })).not.toBeInTheDocument();
		list.scrollTop = 20;
		fireEvent.scroll(list);
		expect(onReachStart).toHaveBeenCalled();
	});

	it('groups thoughts and tool runs in order, and reads a tool turn without a separator as its title', () => {
		expect(workGroups(turns.slice(1, 4)).map((group) => group.kind)).toEqual(['thinking', 'tools']);
		expect(toolSteps([{ role: 'tool', text: 'Compacted the conversation' }], false)).toEqual([{ id: 0, title: 'Compacted the conversation', status: 'done' }]);
	});

	it('renders an answer as Markdown beside the agent\'s face, and the person\'s turn as a bubble', async () => {
		render(<TranscriptTurns turns={[{ role: 'user', text: 'Why is the list stale?' }, { role: 'assistant', text: '## The flow\n\n1. `list()` reads the cache' }]} label="Chat" />);
		const items = within(screen.getByRole('list', { name: 'Chat' })).getAllByRole('listitem').filter((item) => item.classList.contains('agent-turn'));
		expect(items[0]).toHaveClass('role-user');
		expect(items[1]).toHaveClass('role-assistant');
		expect(items[1].querySelector('.agent-face')).toHaveAttribute('data-mood', 'happy');
		expect(await within(items[1]).findByRole('heading', { name: 'The flow' })).toBeInTheDocument();
		expect(within(items[1]).getByText('list()', { selector: 'code' })).toBeInTheDocument();
	});

	it('draws an answer that grows at most once in a while, and always its last text', async () => {
		const answer = (text: string) => <TranscriptTurns turns={[{ role: 'user', text: 'Go.' }, { role: 'assistant', text }]} label="Chat" live />;
		vi.mocked(renderMarkdown).mockClear();
		const { rerender, unmount } = render(answer('A'));
		for (let length = 2; length <= 30; length++) rerender(answer('A'.repeat(length)));
		rerender(answer(`${'A'.repeat(30)} **end**`));
		expect(await screen.findByText('end', { selector: 'strong' })).toBeInTheDocument();
		// The first text at once and the last one after the wait. A slow machine may fit in more.
		expect(vi.mocked(renderMarkdown).mock.calls.length).toBeLessThan(10);

		rerender(answer(`${'A'.repeat(30)} **end** more`));
		unmount();
		const drawn = vi.mocked(renderMarkdown).mock.calls.length;
		await new Promise((resolve) => { setTimeout(resolve, 150); });
		expect(vi.mocked(renderMarkdown).mock.calls.length).toBe(drawn);
	});

	it('turns the files an answer read or changed into chips that open in the Explorer', () => {
		const open = vi.fn();
		const work: ClaudeTurn[] = [
			{ role: 'tool', text: 'Read · /repo/src/Settings.java' },
			{ role: 'tool', text: 'Edit · ./src/Settings.java' },
			{ role: 'tool', text: 'Grep · cached' },
			{ role: 'tool', text: 'Read · /elsewhere/notes.md' },
			{ role: 'tool', text: 'Write · config/settings.yaml' },
			{ role: 'assistant', text: 'Done.' }
		];
		expect(touchedFiles(work, '/repo/')).toEqual(['src/Settings.java', 'config/settings.yaml']);
		render(<OpenFileContext.Provider value={{ root: '/repo', open }}><TranscriptTurns turns={work} label="Chat" /></OpenFileContext.Provider>);
		const chips = within(screen.getByRole('list', { name: 'Files' })).getAllByRole('button');
		expect(chips.map((chip) => chip.textContent)).toEqual(['Settings.java', 'settings.yaml']);
		fireEvent.click(chips[1]);
		expect(open).toHaveBeenCalledWith('config/settings.yaml');
	});

	it('shows no chips where nothing can open a file', () => {
		render(<TranscriptTurns turns={[{ role: 'tool', text: 'Read · src/a.ts' }, { role: 'assistant', text: 'Read it.' }]} label="Chat" />);
		expect(screen.queryByRole('list', { name: 'Files' })).not.toBeInTheDocument();
	});

	it('reads a tool call\'s path as a workspace path only when it lies inside the workspace', () => {
		expect(workspacePath('./a/b.ts')).toBe('a/b.ts');
		expect(workspacePath('a/b.ts')).toBe('a/b.ts');
		expect(workspacePath('/repo/a/b.ts', '/repo')).toBe('a/b.ts');
		expect(workspacePath('/repository/a.ts', '/repo')).toBeUndefined();
		expect(workspacePath('/repo/a.ts')).toBeUndefined();
		expect(workspacePath('  ')).toBeUndefined();
	});

	it('follows new turns at the end, and counts them once the person has scrolled up', () => {
		const first: ClaudeTurn[] = [{ role: 'user', text: 'Go.' }, { role: 'assistant', text: 'Reading.' }];
		const { rerender } = render(<TranscriptTurns turns={first} label="Chat" live />);
		const list = screen.getByRole('list', { name: 'Chat' });
		Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 });
		Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
		list.scrollTop = 100;
		fireEvent.scroll(list);
		rerender(<TranscriptTurns turns={[...first, { role: 'user', text: 'And?' }, { role: 'assistant', text: 'Found it.' }]} label="Chat" live />);
		const jump = screen.getByRole('button', { name: '2 new messages' });
		list.scrollTo = vi.fn();
		fireEvent.click(jump);
		expect(list.scrollTo).toHaveBeenCalledWith({ top: 1000 });
		expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();
	});
});
