import { createContext, useContext } from 'react';

/** Turns the key of a plan or a task in an answer into a link to its item page. The page that holds the conversation gives it. */
export interface KeyLinks {
	/** The item of a key, or nothing for a word that only looks like one. */
	find: (key: string) => string | undefined;
	href: (itemId: string) => string;
	open: (itemId: string) => void;
}

export const KeyLinksContext = createContext<KeyLinks | undefined>(undefined);

export function useKeyLinks(): KeyLinks | undefined {
	return useContext(KeyLinksContext);
}

// A key is a word of its own: not a part of a path, a branch, an address or a longer word.
const keyPattern = /(?<![\w/.#-])[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z][A-Za-z0-9]*)*-\d+(?![\w/-])/g;

/** The words of a text that look like a key, each once, in capitals. */
export function keysIn(text: string): string[] {
	return [...new Set((text.match(keyPattern) ?? []).map((key) => key.toUpperCase()))];
}

/** Links the keys in the clean HTML of an answer. A code block and a link that is there stay as they are. */
export function linkKeys(html: string, links: KeyLinks): string {
	const root = document.createElement('template');
	root.innerHTML = html;
	const walker = document.createTreeWalker(root.content, NodeFilter.SHOW_TEXT);
	const texts: Text[] = [];
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		if (!node.parentElement?.closest('a, pre, button')) texts.push(node);
	}
	for (const node of texts) {
		const parts: (string | Node)[] = [];
		let from = 0;
		for (const match of node.data.matchAll(keyPattern)) {
			const itemId = links.find(match[0]);
			if (!itemId) continue;
			const link = document.createElement('a');
			link.className = 'agent-key-link';
			link.href = links.href(itemId);
			link.dataset.itemId = itemId;
			link.title = `Open ${match[0]}`;
			link.textContent = match[0];
			parts.push(node.data.slice(from, match.index), link);
			from = match.index + match[0].length;
		}
		if (parts.length > 0) node.replaceWith(...parts, node.data.slice(from));
	}
	return root.innerHTML;
}

/** A plain click on a link that is ours to follow. With a modifier key the browser opens a tab. */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
