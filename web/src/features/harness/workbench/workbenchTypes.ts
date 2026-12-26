export type View = 'preview' | 'source' | 'diff';
export type WorkbenchKey = `plan:${string}` | `file:${string}`;

export const statusLetter: Record<string, string> = { added: 'A', modified: 'M', deleted: 'D', A: 'A', M: 'M', D: 'D' };
export const statusClass: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted' };

export interface Loaded<T> { value?: T; error: string }

export interface TreeDir { name: string; dirs: TreeDir[]; files: string[] }
