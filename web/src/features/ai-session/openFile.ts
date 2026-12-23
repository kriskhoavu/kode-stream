import { createContext, useContext } from 'react';

// Where a conversation's file chips open a file: the Explorer beside it, given by the page that holds both.
export interface OpenFile {
	/** The workspace's folder on disk, so an absolute path in a tool call reads as a workspace path. */
	root?: string;
	open: (path: string) => void;
	/** Where the file opens, for the chip's tooltip. */
	place?: string;
}

export const OpenFileContext = createContext<OpenFile | undefined>(undefined);

export function useOpenFile(): OpenFile | undefined {
	return useContext(OpenFileContext);
}

/** A path in a tool call as a path inside the workspace, or nothing when it lies outside. */
export function workspacePath(path: string, root?: string): string | undefined {
	const value = path.trim();
	if (!value) return undefined;
	if (value.startsWith('./')) return value.slice(2) || undefined;
	if (!value.startsWith('/')) return value;
	const base = root?.replace(/\/+$/, '');
	if (base && value.startsWith(`${base}/`)) return value.slice(base.length + 1) || undefined;
	return undefined;
}
