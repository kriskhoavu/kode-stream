import { useRef, type RefObject } from 'react';
import { useFootBar } from './useFootBar';
import type { SaveFailure } from './useIntegrations';

/**
 * One way to save the tab. It stays at the foot of the window, in line with the tab's panel, while a draft differs from
 * what is saved or a save failed, and it names the part that a failed save left.
 */
export function SaveBar({ panel, dirty, saving, failure, notice, onUndo, onSave }: {
	panel: RefObject<HTMLElement | null>;
	dirty: boolean;
	saving: boolean;
	failure?: SaveFailure;
	notice: string;
	onUndo: () => void;
	onSave: () => void;
}) {
	const bar = useRef<HTMLDivElement>(null);
	const shown = dirty || Boolean(failure) || Boolean(notice);
	useFootBar(panel, bar, shown);
	if (!shown) return null;
	return (
		<div ref={bar} className="ig-savebar" role="region" aria-label="Changes of this tab">
			<div className="ig-savebar-card">
				{dirty && <strong>Changes not saved</strong>}
				{failure && <p className="ig-savebar-message" role="alert">{failure.part} {failure.message}</p>}
				{notice && <p className="ig-savebar-message" role="alert">{notice}</p>}
				{dirty && <div className="ig-savebar-actions">
					<button type="button" className="ghost" disabled={saving} onClick={onUndo}>Undo changes</button>
					<button type="button" className="primary" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save'}</button>
				</div>}
			</div>
		</div>
	);
}
