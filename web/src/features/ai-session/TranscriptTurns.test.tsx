import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClaudeTurn } from '../../lib/types';
import { TranscriptTurns, toolSteps, transcriptBlocks, workGroups } from './TranscriptTurns';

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

	it('groups thoughts and tool runs in order, and reads a tool turn without a separator as its title', () => {
		expect(workGroups(turns.slice(1, 4)).map((group) => group.kind)).toEqual(['thinking', 'tools']);
		expect(toolSteps([{ role: 'tool', text: 'Compacted the conversation' }], false)).toEqual([{ id: 0, title: 'Compacted the conversation', status: 'done' }]);
	});
});
