import { afterEach, describe, expect, it } from 'vitest';
import { readTerminalTheme, watchTheme } from './terminalTheme';

describe('readTerminalTheme', () => {
	afterEach(() => { document.documentElement.removeAttribute('style'); document.documentElement.removeAttribute('data-theme'); });

	it('reads the terminal tokens of the page', () => {
		document.documentElement.style.setProperty('--terminal-background', '#101010');
		document.documentElement.style.setProperty('--terminal-foreground', '#eeeeee');
		document.documentElement.style.setProperty('--terminal-ansi-1', '#cc0000');
		document.documentElement.style.setProperty('--terminal-ansi-15', '#ffffff');
		expect(readTerminalTheme()).toEqual({ background: '#101010', foreground: '#eeeeee', red: '#cc0000', brightWhite: '#ffffff' });
	});

	it('leaves out a token the page does not set', () => {
		expect(readTerminalTheme()).toEqual({});
	});

	it('reports a change of mode', async () => {
		let calls = 0;
		const stop = watchTheme(() => { calls += 1; });
		document.documentElement.dataset.theme = 'dark';
		await new Promise((resolve) => setTimeout(resolve, 0));
		stop();
		expect(calls).toBe(1);
	});
});
