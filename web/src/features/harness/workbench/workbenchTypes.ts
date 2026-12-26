export type View = 'preview' | 'source' | 'diff';
export type WorkbenchKey = `plan:${string}` | `file:${string}`;


export interface Loaded<T> { value?: T; error: string }

