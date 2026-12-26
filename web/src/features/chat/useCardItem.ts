import { useEffect, useState } from 'react';
import type { ItemSummary } from '../../lib/types';
import { api } from '../../shared/api';
import { itemJoinKey } from '../workstream/harnessJoin';
import type { ChatCard } from './useChatTasks';

// A plan without an identifier goes by its folder's name. The checkout's own copy comes before one on another branch.
function findItem(items: ItemSummary[], key: string): ItemSummary | undefined {
	const wanted = key.toUpperCase();
	const own = items.filter((item) => (itemJoinKey(item) || item.itemPath?.split('/').at(-1)?.toUpperCase()) === wanted);
	const item = own.find((candidate) => candidate.sourceMode !== 'snapshot') ?? own[0];
	return item && !itemJoinKey(item) ? { ...item, identifier: key } : item;
}

export interface CardItem {
	/** Unset while it is read, and for a key without a plan. */
	item?: ItemSummary;
	read: boolean;
	failed: boolean;
}

/** The plan of a chat's card. It is read again each time `moved` changes, because the chat may have written it. */
export function useCardItem({ key, workspaceId }: ChatCard, moved: string): CardItem {
	const [held, setHeld] = useState<CardItem>({ read: false, failed: false });
	useEffect(() => {
		const controller = new AbortController();
		// A server with sign-in may refuse the checkout. The plans it knows then answer.
		void api.loadWorkstreamCheckout(workspaceId, {}, controller.signal)
			.then((checkout) => checkout.items)
			.catch(() => api.items(new URLSearchParams({ workspaceId }), controller.signal))
			.then((items) => { if (!controller.signal.aborted) setHeld({ item: findItem(items, key), read: true, failed: false }); })
			.catch(() => { if (!controller.signal.aborted) setHeld((before) => (before.read && !before.failed ? before : { read: true, failed: true })); });
		return () => controller.abort();
	}, [key, workspaceId, moved]);
	return held;
}
