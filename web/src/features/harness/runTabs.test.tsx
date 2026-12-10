import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { TicketTab } from './runTabs';
import { task } from './testData';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const request = task('REQ-3', { title: 'Add a goodbye', createdAt: '2026-12-11T09:00:00Z', source: { kind: 'request', key: 'REQ-3', labels: [], reporter: { name: 'Anna' } } });

describe('TicketTab for a request', () => {
	it('shows who sent it and its text as plain text, with nothing to edit', async () => {
		const read = vi.spyOn(api, 'harnessTask').mockResolvedValue({ ...request, body: '# Add a goodbye\n\n<b>Say</b> goodbye in greet.' });
		const { container } = render(<TicketTab task={request} fixture={false} />);
		expect(screen.getByText('Loading…')).toBeInTheDocument();
		const text = await screen.findByLabelText('Text of REQ-3');
		expect(text).toHaveTextContent('<b>Say</b> goodbye in greet.');
		expect(text.querySelector('b')).toBeNull();
		expect(screen.getByText('Sent by').nextElementSibling).toHaveTextContent('Anna');
		expect(read).toHaveBeenCalledWith('task-REQ-3', expect.any(AbortSignal));
		expect(container.querySelector('textarea, input, button, [contenteditable]')).toBeNull();
	});

	it('says so when the text cannot be read', async () => {
		vi.spyOn(api, 'harnessTask').mockRejectedValue(new Error('offline'));
		render(<TicketTab task={request} fixture={false} />);
		expect(await screen.findByRole('alert')).toHaveTextContent('The request could not be loaded.');
	});

	it('reads nothing for the sample data', () => {
		const read = vi.spyOn(api, 'harnessTask');
		render(<TicketTab task={request} fixture />);
		expect(read).not.toHaveBeenCalled();
	});
});
