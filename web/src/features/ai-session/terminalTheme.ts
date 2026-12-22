import type { ITheme } from '@xterm/xterm';

/** The ANSI colour names xterm takes, in the order of `--terminal-ansi-0` to `--terminal-ansi-15`. */
const ansiNames = [
	'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
	'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'
] as const;

/**
 * The terminal's colours come from the theme's terminal tokens, so the terminal
 * follows the theme like every other surface. A token the page does not set is
 * left out, and xterm keeps its own default for it.
 */
export function readTerminalTheme(element: Element = document.documentElement): ITheme {
	const style = getComputedStyle(element);
	const read = (name: string) => style.getPropertyValue(name).trim() || undefined;
	const theme: ITheme = {
		background: read('--terminal-background'),
		foreground: read('--terminal-foreground'),
		cursor: read('--terminal-cursor'),
		selectionBackground: read('--terminal-selection')
	};
	ansiNames.forEach((name, index) => { theme[name] = read(`--terminal-ansi-${index}`); });
	return Object.fromEntries(Object.entries(theme).filter(([, value]) => value !== undefined)) as ITheme;
}

/** Calls `onChange` whenever the theme or the mode on `<html>` changes. Returns the function that stops watching. */
export function watchTheme(onChange: () => void): () => void {
	const observer = new MutationObserver(onChange);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-identity'] });
	return () => observer.disconnect();
}
