import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keysIn, KeyLinksContext } from './keyLinks';
import { TranscriptTurns } from './TranscriptTurns';

afterEach(cleanup);

describe('the keys in an answer', () => {
	it('takes a key only as a word of its own', () => {
		expect(keysIn('REQ-8, KS-011 and req-8. See (di-bot-006)!')).toEqual(['REQ-8', 'KS-011', 'DI-BOT-006']);
		expect(keysIn('harness/REQ-1 REQ-2/notes plans/x/KS-3 REQ-4-old my_REQ-5 https://a.b/REQ-6 v1-x')).toEqual([]);
	});

	it('links a key that has a page, and leaves code blocks, links and unknown words alone', async () => {
		const open = vi.fn();
		const links = { find: (key: string) => (key.toUpperCase() === 'REQ-8' ? 'harness:t8' : undefined), href: (id: string) => `/items/${id}`, open };
		const page = (label: string) => <KeyLinksContext.Provider value={links}><TranscriptTurns label={label} turns={[{ role: 'assistant', text: 'I made **REQ-8** for UTF-8.\n\n`REQ-8` too, and [REQ-8](https://example.com).\n\n```\nREQ-8\n```' }]} /></KeyLinksContext.Provider>;
		const { rerender } = render(page('Conversation'));
		await screen.findAllByRole('link', { name: 'REQ-8' });
		// The page draws again with each step of a run. The links stay.
		rerender(page('The conversation'));
		const found = await screen.findAllByRole('link', { name: 'REQ-8' });
		expect(found.map((link) => link.getAttribute('href'))).toEqual(['/items/harness:t8', '/items/harness:t8', 'https://example.com']);
		expect(screen.queryByRole('link', { name: 'UTF-8' })).not.toBeInTheDocument();
		expect(document.querySelector('pre a')).toBeNull();
		fireEvent.click(found[0]);
		expect(open).toHaveBeenCalledWith('harness:t8');
		// With a modifier key the browser opens a tab, so the click is its own.
		const click = createEvent.click(found[1], { metaKey: true });
		fireEvent(found[1], click);
		expect(click.defaultPrevented).toBe(false);
		expect(open).toHaveBeenCalledTimes(1);
	});
});
