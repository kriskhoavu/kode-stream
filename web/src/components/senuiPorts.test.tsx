import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NumberFlow, numberCells } from './NumberFlow';
import { ThinkingIndicator, thinkingTime } from './ThinkingIndicator';
import { ToastProvider, useToast } from './Toasts';
import { ToolSteps, stepDuration } from './ToolSteps';
import { ViewSwitcher } from './ViewSwitcher';
import { SlidingGroup, dropPath } from './SlidingMarker';
import { AuroraBackdrop } from './AuroraBackdrop';
import { LanternBackdrop } from './LanternBackdrop';
import { FileKindIcon, FolderKindIcon, fileKind } from './FileKindIcon';
import { Columns3, ListOrdered } from 'lucide-react';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('ThinkingIndicator', () => {
	it('shimmers while the agent thinks and folds into a done line that opens to the reasoning', () => {
		const { container, rerender } = render(<ThinkingIndicator thinking defaultOpen label="Planner is thinking" doneLabel={() => 'Planner thought'}>Where does the list come from?</ThinkingIndicator>);
		expect(container.firstElementChild).toHaveAttribute('data-live');
		const head = screen.getByRole('button', { name: 'Planner is thinking' });
		expect(head).toHaveAttribute('aria-expanded', 'true');

		rerender(<ThinkingIndicator thinking={false} defaultOpen label="Planner is thinking" doneLabel={() => 'Planner thought'}>Where does the list come from?</ThinkingIndicator>);
		expect(container.firstElementChild).not.toHaveAttribute('data-live');
		const done = screen.getByRole('button', { name: 'Planner thought' });
		expect(done).toHaveAttribute('aria-expanded', 'false');
		fireEvent.click(done);
		expect(done).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByText('Where does the list come from?')).toBeInTheDocument();
	});

	it('shows a plain line when there is no reasoning to open', () => {
		render(<ThinkingIndicator thinking={false} seconds={75} />);
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.getByText('Thought for 1m 15s')).toBeInTheDocument();
		expect(thinkingTime(12)).toBe('12s');
	});
});

describe('ToolSteps', () => {
	it('names each call, tells a screen reader its state, and opens its detail', () => {
		render(<ToolSteps label="Planner tool calls" steps={[
			{ id: 1, tool: 'Grep', title: 'api/lineitem', status: 'done', duration: 1520, detail: '3 matches' },
			{ id: 2, tool: 'Read', title: 'LineItemSearchController.java', status: 'running', duration: 80 },
			{ id: 3, title: 'Write the plan', status: 'pending' }
		]} />);
		const rows = within(screen.getByRole('list', { name: 'Planner tool calls' })).getAllByRole('listitem');
		expect(rows.map((row) => row.dataset.status)).toEqual(['done', 'running', 'pending']);
		expect(rows[0]).toHaveTextContent('api/lineitemDoneGrep1.5s');
		expect(rows[1]).toHaveTextContent('Running');
		expect(rows[1]).not.toHaveTextContent('80ms');
		const head = within(rows[0]).getByRole('button');
		expect(head).toHaveAttribute('aria-expanded', 'false');
		fireEvent.click(head);
		expect(head).toHaveAttribute('aria-expanded', 'true');
		expect(within(rows[2]).queryByRole('button')).toBeNull();
	});

	it('writes durations the short way', () => {
		expect(stepDuration(340)).toBe('340ms');
		expect(stepDuration(4200)).toBe('4.2s');
		expect(stepDuration(125_000)).toBe('2m 5s');
	});
});

describe('Toasts', () => {
	function Pusher() {
		const toast = useToast();
		return <button type="button" onClick={() => toast({ tone: 'success', title: 'Saved.', description: 'Restart to apply.', duration: 1000 })}>Save</button>;
	}

	it('shows a pushed toast in the notifications region and lets it go after its time', () => {
		vi.useFakeTimers();
		render(<ToastProvider><Pusher /></ToastProvider>);
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		const region = screen.getByRole('region', { name: 'Notifications' });
		expect(region).toHaveTextContent('Saved.Restart to apply.');
		act(() => { vi.advanceTimersByTime(1000); });
		expect(region.querySelector('.toast')).toHaveAttribute('data-out', '0');
		act(() => { vi.advanceTimersByTime(400); });
		expect(region).not.toHaveTextContent('Saved.');
	});

	it('closes a toast from its button and runs its action once', () => {
		vi.useFakeTimers();
		const undo = vi.fn();
		function Action() {
			const toast = useToast();
			return <button type="button" onClick={() => toast({ title: 'Removed.', action: { label: 'Undo', onClick: undo }, duration: 0 })}>Remove</button>;
		}
		render(<ToastProvider><Action /></ToastProvider>);
		fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
		expect(undo).toHaveBeenCalledTimes(1);
		act(() => { vi.advanceTimersByTime(400); });
		expect(screen.queryByText('Removed.')).toBeNull();
	});

	it('drops a toast outside a provider, so a component still renders alone', () => {
		const { result } = renderHook(() => useToast());
		expect(result.current({ title: 'Nobody hears this.' })).toBe(0);
	});
});

describe('NumberFlow', () => {
	it('gives a screen reader the plain number and rolls the digits it changes', () => {
		const { container, rerender } = render(<h2>Needs you <NumberFlow value={9} /></h2>);
		expect(screen.getByRole('heading', { name: 'Needs you 9' })).toBeInTheDocument();
		rerender(<h2>Needs you <NumberFlow value={10} /></h2>);
		expect(screen.getByRole('heading', { name: 'Needs you 10' })).toBeInTheDocument();
		expect(container.querySelectorAll('.number-flow-in')).toHaveLength(1);
	});

	it('keys digits by their place, so the ones place stays the same wheel', () => {
		const format = new Intl.NumberFormat('en-US');
		const digits = Array.from({ length: 10 }, (_, digit) => String(digit));
		expect(numberCells(format, digits, 1234).map((cell) => cell.key)).toEqual(['i3', 'g3', 'i2', 'i1', 'i0']);
		expect(numberCells(format, digits, 9).map((cell) => cell.key)).toEqual(['i0']);
	});
});

// jsdom lays nothing out, so each button gets a place from its label.
function layOut(order: string[]) {
	const left = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
		return Math.max(0, order.indexOf(this.textContent?.trim() ?? '')) * 100;
	});
	const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
	return () => { left.mockRestore(); width.mockRestore(); };
}

describe('ViewSwitcher', () => {
	const layouts = [{ id: 'board' as const, label: 'Board', icon: Columns3 }, { id: 'list' as const, label: 'List', icon: ListOrdered }];

	it('keeps its pressed buttons and slides a marker under the chosen one, travelling only after the first placement', () => {
		const restore = layOut(['Board', 'List']);
		const onChange = vi.fn();
		const { rerender } = render(<ViewSwitcher label="Board view" options={layouts} value="board" onChange={onChange} />);
		const group = screen.getByRole('group', { name: 'Board view' });
		const marker = group.querySelector('.sliding-marker');
		expect(group).toHaveAttribute('data-marked');
		expect(marker).toHaveAttribute('aria-hidden', 'true');
		expect(marker).not.toHaveAttribute('data-ready');
		expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');

		fireEvent.click(screen.getByRole('button', { name: 'List' }));
		expect(onChange).toHaveBeenCalledWith('list');
		rerender(<ViewSwitcher label="Board view" options={layouts} value="list" onChange={onChange} />);
		expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
		expect(marker).toHaveAttribute('data-ready');
		restore();
	});

	it('drops the marker when no option matches, so no option looks chosen', () => {
		render(<ViewSwitcher label="Board view" options={layouts} value={'gone' as 'board'} onChange={() => undefined} />);
		expect(screen.getByRole('group', { name: 'Board view' })).not.toHaveAttribute('data-marked');
	});
});

describe('SlidingGroup', () => {
	it('slides its marker to whichever button carries the active class, and hovers only the others', () => {
		const Tabs = ({ on }: { on: string }) => (
			<SlidingGroup className="side-panel-tabs" role="tablist" aria-label="Item side panel">
				{['Info', 'Jira', 'Quality'].map((name) => <button key={name} type="button" className={on === name ? 'active' : ''}>{name}</button>)}
			</SlidingGroup>
		);
		const restore = layOut(['Info', 'Jira', 'Quality']);
		const { rerender } = render(<Tabs on="Info" />);
		const list = screen.getByRole('tablist', { name: 'Item side panel' });
		expect(list).toHaveClass('side-panel-tabs', 'has-sliding-marker');
		expect(list).toHaveAttribute('data-marked');
		expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual(['Info', 'Jira', 'Quality']);

		const ghost = list.querySelector('.sliding-marker-ghost');
		fireEvent.pointerOver(screen.getByRole('button', { name: 'Jira' }));
		expect(ghost).toHaveAttribute('data-on');
		fireEvent.pointerOver(screen.getByRole('button', { name: 'Info' }));
		expect(ghost).not.toHaveAttribute('data-on');

		rerender(<Tabs on="Quality" />);
		expect(list.querySelector('.sliding-marker')).toHaveAttribute('data-ready');
		expect(list.querySelector('.sliding-marker path')?.getAttribute('d')).toMatch(/^M/);
		expect(list.querySelectorAll('.sliding-marker-labels > span')).toHaveLength(3);
		restore();
	});

	it('drops the hover shade from the option the click chose, so it never sits under the marker', () => {
		const Tabs = ({ on }: { on: string }) => (
			<SlidingGroup className="segmented-control" role="group" aria-label="Run view">
				{['Plan', 'Run'].map((name) => <button key={name} type="button" className={on === name ? 'active' : ''}>{name}</button>)}
			</SlidingGroup>
		);
		const { rerender } = render(<Tabs on="Plan" />);
		const ghost = screen.getByRole('group', { name: 'Run view' }).querySelector('.sliding-marker-ghost');
		fireEvent.pointerOver(screen.getByRole('button', { name: 'Run' }));
		expect(ghost).toHaveAttribute('data-on');
		rerender(<Tabs on="Run" />);
		expect(ghost).not.toHaveAttribute('data-on');
	});
});

describe('dropPath', () => {
	it('draws the button shape at rest and pulls its middle in as it stretches', () => {
		expect(dropPath(0, 100, 0, 30, 6, 0)).toBe('M6 0C35.3 0 64.7 0 94 0A6 6 0 0 1 100 6L100 24A6 6 0 0 1 94 30C64.7 30 35.3 30 6 30A6 6 0 0 1 0 24L0 6A6 6 0 0 1 6 0Z');
		expect(dropPath(0, 200, 0, 30, 6, 6)).toContain('C68.7 8 131.3 8 194 0');
	});
});

describe('a remembered sliding group', () => {
	it('slides on from where the last group left off when a screen change mounts it anew', () => {
		const Tabs = ({ on }: { on: string }) => (
			<SlidingGroup className="segmented-control" remember="test-item-tabs" role="tablist" aria-label="Item page">
				{['Task', 'Agents'].map((name) => <button key={name} type="button" className={on === name ? 'active' : ''}>{name}</button>)}
			</SlidingGroup>
		);
		const marker = () => screen.getByRole('tablist', { name: 'Item page' }).querySelector('.sliding-marker');
		const offsets = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
			return this.textContent === 'Agents' ? 100 : 0;
		});
		render(<Tabs on="Task" />);
		expect(marker()).not.toHaveAttribute('data-ready');
		cleanup();

		render(<Tabs on="Agents" />);
		expect(marker()).toHaveAttribute('data-ready');
		expect(marker()).toHaveAttribute('data-dir', '1');
		offsets.mockRestore();
	});
});

describe('header backdrops', () => {
	it('keeps the still aurora glow where WebGL2 is missing', () => {
		const { container } = render(<AuroraBackdrop />);
		expect(container.querySelector('.aurora-glow')).not.toHaveAttribute('data-hidden');
		expect(container.querySelector('canvas')).toBeNull();
	});

	it('places the same lanterns on every render, each with its own path and timing', () => {
		const lanterns = () => [...render(<LanternBackdrop />).container.querySelectorAll<HTMLElement>('.lantern')];
		const first = lanterns();
		cleanup();
		const second = lanterns();
		expect(first.length).toBeGreaterThanOrEqual(12);
		expect(second.map((lantern) => lantern.style.left)).toEqual(first.map((lantern) => lantern.style.left));
		expect(new Set(first.map((lantern) => lantern.style.animationDelay)).size).toBe(first.length);
		for (const lantern of first) expect(lantern.style.getPropertyValue('--lantern-dx')).not.toBe('');
	});
});

describe('FileKindIcon', () => {
	it('colours a file by its kind and marks code, text and pictures', () => {
		expect(['App.tsx', 'main.go', 'README.md', 'go.mod', 'build.gradle', '.env.local', 'logo.svg', 'notes.bin'].map((name) => fileKind(name).kind))
			.toEqual(['ts', 'code', 'doc', 'config', 'config', 'config', 'image', 'other']);
		const { container } = render(<><FileKindIcon name="App.tsx" /><FolderKindIcon open /></>);
		const [file, folder] = [...container.querySelectorAll('svg')];
		expect(file).toHaveClass('file-kind-icon', 'file-kind-ts');
		expect(file).toHaveAttribute('aria-hidden', 'true');
		expect(folder).toHaveClass('file-kind-folder');
	});
});

describe('the ported styles', () => {
	it('draw with Kode Stream tokens, never a colour of their own, and stand still for reduced motion', async () => {
		// Read from disk: Vitest gives a test an empty string for a CSS import.
		const fs: { readFileSync(path: URL, encoding: 'utf8'): string } = await import('node:fs' as string);
		for (const file of ['thinking-indicator.css', 'tool-steps.css', 'toasts.css', 'number-flow.css', 'sliding-marker.css', 'aurora-backdrop.css', 'lantern-backdrop.css', 'file-kind-icon.css']) {
			const css = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
			// #000 is only a mask's opaque stop, never a colour a reader sees.
			expect(css.replace(/#000\b/g, '').match(/#[0-9a-f]{3,8}\b|rgba?\(/gi), file).toBeNull();
			expect(css, file).toContain('@media (prefers-reduced-motion: reduce)');
			expect(css, file).toContain('MIT License, Copyright (c) 2026 Nguyễn Văn Rin');
		}
	});
});
