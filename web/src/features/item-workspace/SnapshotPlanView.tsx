import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';
import { ContentViewer } from '../content-viewer/ContentViewer';
import { api } from '../../shared/api';
import type { FileContent, FileNode, ItemDetail } from '../../lib/types';

// The page of a plan on another branch: its files read at the scanned commit, never written. `side` is its Work Item
// panel.
export function SnapshotPlanView({ plan, side }: { plan: ItemDetail; side?: ReactNode }) {
	const [files, setFiles] = useState<FileNode[]>([]);
	const [file, setFile] = useState<FileContent | null>(null);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(true);
	const request = useRef<AbortController | undefined>(undefined);
	const commit = plan.commit ?? '';

	const open = async (node: FileNode) => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setLoading(true);
		try {
			const content = await api.file(plan.id, node.id, commit, controller.signal);
			if (!controller.signal.aborted) setFile(content);
		} catch (caught) {
			if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'The file failed to load');
		} finally {
			if (!controller.signal.aborted) setLoading(false);
		}
	};

	useEffect(() => {
		const controller = new AbortController();
		setError('');
		api.files(plan.id, commit, controller.signal).then((tree) => {
			if (controller.signal.aborted) return;
			setFiles(tree);
			const first = flattenFiles(tree).find((node) => node.path.toLowerCase() === 'readme.md') ?? flattenFiles(tree)[0];
			if (first) void open(first); else setLoading(false);
		}).catch((caught) => {
			if (controller.signal.aborted) return;
			setError(caught instanceof Error ? caught.message : 'The plan failed to load');
			setLoading(false);
		});
		return () => { controller.abort(); request.current?.abort(); };
	}, [plan.id, commit]);

	return (
		<div className={side ? 'branch-review-grid snapshot-plan has-side' : 'branch-review-grid snapshot-plan'} aria-label={`Plan on ${plan.branch}, read only`}>
			<aside className="branch-review-files" aria-label="Plan files">
				<h2>Files</h2>
				{flattenFiles(files).map((node) => <button key={node.id} type="button" className={file?.id === node.id ? 'active' : ''} onClick={() => void open(node)}><FileText size={14} /> {node.path}</button>)}
				{!loading && files.length === 0 && <span>No committed files found.</span>}
			</aside>
			<main className="branch-review-preview" aria-label="Plan file preview">
				{error && <div className="operation-notice error" role="alert">{error}</div>}
				{loading && <div className="drawer-empty" role="status">Loading file…</div>}
				{!loading && file && <><div className="branch-review-file-heading"><strong>{file.path}</strong><span>Read only · {plan.branch}</span></div><ContentViewer file={file} content={file.content} /></>}
			</main>
			{side}
		</div>
	);
}

function flattenFiles(nodes: FileNode[]): FileNode[] {
	return nodes.flatMap((node) => node.type === 'file' ? [node] : flattenFiles(node.children ?? []));
}
