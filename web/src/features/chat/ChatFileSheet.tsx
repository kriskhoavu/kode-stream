import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ModalLayer } from '../../components/ModalLayer';
import { useModalDialog } from '../../components/overlay';
import type { FileContent } from '../../lib/types';
import { api } from '../../shared/api';
import { ContentViewer } from '../content-viewer/ContentViewer';

/** One file of the chat's workspace, to read beside the conversation. */
export function ChatFileSheet({ workspace, path, onClose }: { workspace: { id: string; name: string }; path: string; onClose: () => void }) {
	const [file, setFile] = useState<FileContent>();
	const [problem, setProblem] = useState('');
	const dialog = useModalDialog(onClose);
	useEffect(() => {
		let left = false;
		setFile(undefined);
		setProblem('');
		void api.workspaceFile(workspace.id, path).then((read) => { if (!left) setFile(read); }).catch((error: unknown) => { if (!left) setProblem(error instanceof Error ? error.message : 'The file cannot be read.'); });
		return () => { left = true; };
	}, [workspace.id, path]);
	return (
		<ModalLayer><div className="chat-file-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
			<section ref={dialog.ref} className="chat-file-sheet" role="dialog" aria-modal="true" aria-labelledby={dialog.titleId}>
				<header>
					<div><h2 id={dialog.titleId}>{path}</h2><p>{workspace.name} · read only</p></div>
					<button type="button" className="icon-button topbar-icon" aria-label="Close the file" onClick={onClose}><X size={18} /></button>
				</header>
				<div className="chat-file-body">
					{problem ? <p role="alert">{problem}</p> : file ? <ContentViewer file={file} content={file.content} compact /> : <p role="status">Reading the file…</p>}
				</div>
			</section>
		</div></ModalLayer>
	);
}
