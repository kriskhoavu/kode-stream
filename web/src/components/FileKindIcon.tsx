// Adapted from SenUI's File Tree (https://senui.app/components/file-tree/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import './file-kind-icon.css';

/** A file's kind by its name: each kind has a colour in file-kind-icon.css and a mark on the page. */
export type FileKind = 'ts' | 'js' | 'css' | 'html' | 'code' | 'image' | 'doc' | 'config' | 'other';

const codeMark = 'M7.2 8.6 5.8 10l1.4 1.4M9.8 8.6l1.4 1.4-1.4 1.4';
const kinds: [RegExp, FileKind, string][] = [
	[/\.(tsx?|mts|cts)$/, 'ts', codeMark],
	[/\.(jsx?|mjs|cjs)$/, 'js', codeMark],
	[/\.(css|scss|sass|less)$/, 'css', codeMark],
	[/\.(html?|vue|svelte|astro)$/, 'html', codeMark],
	[/\.(py|go|rs|rb|java|kt|swift|c|cpp|php|sh|sql)$/, 'code', codeMark],
	[/\.(png|jpe?g|gif|webp|avif|svg|ico)$/, 'image', 'M5.8 12.2 7.6 10l1.3 1.5.9-1 1.4 1.7'],
	[/\.(md|mdx|markdown|txt|pdf|docx?)$/, 'doc', 'M6 8.6h5M6 10.4h5M6 12.2h3'],
	[/\.(json|ya?ml|toml|lock|mod|sum|gradle|kts|xml|properties|ini|conf|env.*)$|^\.|config|^makefile$|^dockerfile$/, 'config', 'M6 8.6h5M6 10.4h3']
];

export function fileKind(name: string): { kind: FileKind; mark: string } {
	const lower = name.toLowerCase();
	const found = kinds.find(([pattern]) => pattern.test(lower));
	return found ? { kind: found[1], mark: found[2] } : { kind: 'other', mark: '' };
}

/** A folder, open or shut, in the folder colour. */
export function FolderKindIcon({ open = false, size = 16 }: { open?: boolean; size?: number }) {
	return (
		<svg className="file-kind-icon file-kind-folder" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
			<path d={open ? 'M1.8 13.2V3.6h4l1.4 1.5h5.6v2M1.8 13.2l1.9-5.6h10.8l-1.9 5.6z' : 'M1.8 3.6h4l1.4 1.5h7v8.1H1.8z'} />
		</svg>
	);
}

/** A page with a folded corner, coloured and marked by the file's kind. */
export function FileKindIcon({ name, size = 16 }: { name: string; size?: number }) {
	const { kind, mark } = fileKind(name);
	return (
		<svg className={`file-kind-icon file-kind-${kind}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
			<path className="file-kind-page" d="M3.5 1.8h6l3 3v9.4h-9z" />
			<path d="M9.5 1.8v3h3" />
			{mark && <path d={mark} />}
		</svg>
	);
}
