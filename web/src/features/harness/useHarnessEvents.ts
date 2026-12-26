import { useEffect, useRef } from 'react';
import type { HarnessEvent } from '../../lib/types';
import type { HarnessClient, HarnessFeedHandlers } from './harnessClient';
import type { HarnessController } from './useHarness';

export const reconnectGraceMs = 10_000;
export const pollMs = 10_000;
export const retryFeedMs = 30_000;

export function openEventSourceFeed(url: string, handlers: HarnessFeedHandlers): () => void {
	const source = new EventSource(url, { withCredentials: true });
	source.onopen = () => handlers.onOpen();
	source.onmessage = (message) => {
		try {
			const event = JSON.parse(message.data) as HarnessEvent;
			if (event && typeof event.seq === 'number' && typeof event.type === 'string') handlers.onEvent(event);
		} catch {
			// Skip a malformed frame. The next snapshot corrects it.
		}
	};
	source.addEventListener('reset', () => handlers.onReset());
	source.onerror = () => handlers.onError();
	return () => source.close();
}

// A browser gives a server six connections over HTTP/1.1, so the parts of the app that follow a harness share one feed.
const feeds = new WeakMap<HarnessClient, { followers: number; stop: () => void }>();

/** Keeps the harness fresh from its feed. The first follower opens the feed, and it closes when the last one leaves. */
export function useHarnessEvents({ client, dispatch, refresh, state }: Pick<HarnessController, 'client' | 'dispatch' | 'refresh' | 'state'>, active = true): void {
	const lastSeq = useRef(state.lastSeq);
	lastSeq.current = state.lastSeq;
	useEffect(() => {
		if (!active) return;
		let feed = feeds.get(client);
		if (!feed) feeds.set(client, feed = { followers: 0, stop: followFeed({ client, dispatch, refresh }, lastSeq.current) });
		const held = feed;
		held.followers++;
		return () => {
			held.followers--;
			// A page that takes the place of another follows on in the same moment.
			void Promise.resolve().then(() => {
				if (held.followers > 0 || feeds.get(client) !== held) return;
				feeds.delete(client);
				held.stop();
				dispatch({ type: 'connection', connection: 'connecting' });
			});
		};
	}, [active, client, dispatch, refresh]);
}

function followFeed({ client, dispatch, refresh }: Pick<HarnessController, 'client' | 'dispatch' | 'refresh'>, lastSeq: number): () => void {
	if (!client.subscribe) {
		dispatch({ type: 'connection', connection: 'polling' });
		const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, pollMs);
		return () => window.clearInterval(timer);
	}
	const subscribe = client.subscribe.bind(client);
	let close: (() => void) | undefined;
	let grace: number | undefined;
	let poll: number | undefined;
	let retry: number | undefined;
	let stopped = false;

	const clearTimers = () => {
		window.clearTimeout(grace);
		window.clearInterval(poll);
		window.clearTimeout(retry);
		grace = poll = retry = undefined;
	};

	const open = () => {
		close?.();
		close = subscribe(lastSeq, {
			onOpen: () => {
				if (stopped) return;
				clearTimers();
				dispatch({ type: 'connection', connection: 'live' });
				void refresh();
			},
			onEvent: (event) => {
				if (stopped) return;
				lastSeq = Math.max(lastSeq, event.seq);
				dispatch({ type: 'event', event });
			},
			onReset: () => { if (!stopped) void refresh(); },
			onError: () => {
				if (stopped) return;
				close?.();
				close = undefined;
				broken();
			}
		});
	};

	const broken = () => {
		if (grace !== undefined || poll !== undefined) return;
		dispatch({ type: 'connection', connection: 'reconnecting' });
		grace = window.setTimeout(() => {
			grace = undefined;
			dispatch({ type: 'connection', connection: 'polling' });
			poll = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, pollMs);
		}, reconnectGraceMs);
		const again = () => {
			retry = window.setTimeout(() => {
				if (stopped) return;
				open();
				again();
			}, retryFeedMs);
		};
		again();
		// Retry once at once, because a dropped connection often comes straight back.
		window.setTimeout(() => { if (!stopped && !close) open(); }, 1000);
	};

	dispatch({ type: 'connection', connection: 'connecting' });
	open();
	return () => {
		stopped = true;
		clearTimers();
		close?.();
	};
}
