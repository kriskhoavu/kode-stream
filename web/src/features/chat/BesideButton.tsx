import { Columns2 } from 'lucide-react';
import type { usePointedRow } from './chatPanes';
import { noRoomForPane } from './chatPanes';

/** The split icon of a row: Open beside. Without room it stays in reach, so that it can say why. */
export function BesideButton({ title, full, pointer, onOpen }: { title: string; full: boolean; pointer: ReturnType<typeof usePointedRow>['icon']; onOpen: () => void }) {
	return <button type="button" className="conversation-beside" aria-label={`Open beside: ${title}`} aria-disabled={full || undefined} title={full ? noRoomForPane : 'Open beside (⌘ or Ctrl and a click)'} {...pointer} onClick={(event) => { event.stopPropagation(); onOpen(); }}><Columns2 size={15} aria-hidden="true" /></button>;
}
