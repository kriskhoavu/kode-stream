import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatComposer } from './ChatComposer';

const matchMedia = window.matchMedia;
afterEach(() => {
	cleanup();
	window.matchMedia = matchMedia;
});

/** A screen whose keyboard is on the glass, or one with a keyboard of keys. */
function screenOf(kind: 'touch' | 'keys') {
	window.matchMedia = vi.fn((query: string) => ({ matches: kind === 'touch' && query.includes('pointer: coarse') })) as unknown as typeof window.matchMedia;
}

function composer() {
	const onSend = vi.fn();
	render(<ChatComposer value="Hello" onChange={vi.fn()} onSend={onSend} onStop={vi.fn()} busy={false} started linked level={{ value: 'read', refusal: () => undefined, set: vi.fn() }} />);
	return { onSend, input: screen.getByRole('textbox', { name: 'Message' }) };
}

describe('Enter in the composer', () => {
	it('sends on a keyboard of keys, and Shift+Enter starts a line', () => {
		screenOf('keys');
		const { onSend, input } = composer();
		expect(fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })).toBe(true);
		expect(onSend).not.toHaveBeenCalled();
		expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
		expect(onSend).toHaveBeenCalledTimes(1);
	});

	it('starts a line on a touch keyboard, which has no Shift+Enter, and the button sends', () => {
		screenOf('touch');
		const { onSend, input } = composer();
		// The key keeps its own work: the text box takes the line.
		expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
		expect(onSend).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole('button', { name: 'Send' }));
		expect(onSend).toHaveBeenCalledTimes(1);
	});

	it('sends with Command or Control on a touch screen that has a keyboard of keys', () => {
		screenOf('touch');
		const { onSend, input } = composer();
		fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
		fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
		expect(onSend).toHaveBeenCalledTimes(2);
	});
});
