import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { HarnessTask, ItemStatus } from '../../lib/types';
import { isDropStatus } from './dragAndDrop';
import { taskStartColumn } from './boardPreferences';
import { carryCard, dropCarriedCard } from './cardCarry';

const DRAG_CLICK_SUPPRESSION_MS = 350;

// A card with an unstarted task drags from To do to Draft, which starts it. A card the board may move by hand drags
// to any column, which writes its plan's status.
export function useBoardDrag({ canDragPlan, startableTask, onStartTask, onMovePlan }: {
	canDragPlan: (itemId: string) => boolean;
	startableTask: (itemId: string) => HarnessTask | undefined;
	onStartTask: (task: HarnessTask) => void;
	onMovePlan: (itemId: string, status: ItemStatus) => void;
}) {
	const [activeItemId, setActiveItemId] = useState('');
	const [dragTargetStatus, setDragTargetStatus] = useState<ItemStatus | ''>('');
	const [startDrag, setStartDrag] = useState(false);
	const suppressPreviewRef = useRef<{ itemId: string; until: number } | null>(null);

	useEffect(() => dropCarriedCard, []);

	const onCardDragStart = (event: DragEvent<HTMLElement>, itemId: string) => {
		const starts = Boolean(startableTask(itemId));
		if (!starts && !canDragPlan(itemId)) { event.preventDefault(); return; }
		setStartDrag(starts);
		event.dataTransfer.effectAllowed = 'move';
		event.dataTransfer.setData('text/plain', itemId);
		carryCard(event);
		setActiveItemId(itemId);
		suppressPreviewRef.current = { itemId, until: Number.POSITIVE_INFINITY };
	};

	const onCardDragEnd = (itemId: string) => {
		suppressPreviewRef.current = { itemId, until: window.performance.now() + DRAG_CLICK_SUPPRESSION_MS };
		setActiveItemId('');
		setDragTargetStatus('');
		setStartDrag(false);
	};

	const onColumnDragOver = (event: DragEvent<HTMLElement>, status: ItemStatus) => {
		if (!activeItemId || !isDropStatus(status) || (startDrag && status !== taskStartColumn)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = 'move';
		if (dragTargetStatus !== status) setDragTargetStatus(status);
	};

	const onColumnDragLeave = (event: DragEvent<HTMLElement>, status: ItemStatus) => {
		if (dragTargetStatus === status && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDragTargetStatus('');
	};

	const onColumnDrop = (event: DragEvent<HTMLElement>, status: ItemStatus) => {
		const itemId = event.dataTransfer.getData('text/plain') || activeItemId;
		if (!itemId || !isDropStatus(status)) return;
		if (startableTask(itemId)) {
			const task = status === taskStartColumn ? startableTask(itemId) : undefined;
			if (!task) return;
			event.preventDefault();
			setDragTargetStatus('');
			onStartTask(task);
			return;
		}
		event.preventDefault();
		setDragTargetStatus('');
		onMovePlan(itemId, status);
	};

	const previewAllowed = (itemId: string) => {
		const suppressed = suppressPreviewRef.current;
		if (suppressed?.itemId === itemId && window.performance.now() <= suppressed.until) return false;
		suppressPreviewRef.current = null;
		return true;
	};

	return { activeItemId, dragTargetStatus, onCardDragStart, onCardDragEnd, onColumnDragOver, onColumnDragLeave, onColumnDrop, previewAllowed };
}
