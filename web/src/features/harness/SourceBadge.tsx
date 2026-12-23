import { CircleDot, Ticket } from 'lucide-react';
import type { HarnessSourceKind } from '../../lib/types';
import { sourceLabels } from './vocabulary';

export function SourceBadge({ kind, url }: { kind: HarnessSourceKind; url?: string }) {
	const Icon = kind === 'github' ? CircleDot : Ticket;
	const body = <><Icon size={11} /><span>{sourceLabels[kind]}</span></>;
	return url
		? <a className="hx-source" href={url} target="_blank" rel="noreferrer" title={`Open in ${sourceLabels[kind]}`}>{body}</a>
		: <span className="hx-source">{body}</span>;
}
