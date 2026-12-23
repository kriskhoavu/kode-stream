import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** One group of the left nav's history: a head that folds it, and its rows. */
export function HistoryGroup({ name, icon, count, mark, open, onFold, children }: { name: string; icon: ReactNode; count: number; /** Stands for the hidden rows while the group is folded. */ mark?: ReactNode; /** A search shows what it found, also in a folded group. */ open: boolean; onFold: (folded: boolean) => void; children: ReactNode }) {
	return (
		<section className="chat-group">
			<button type="button" className="chat-group-head" aria-expanded={open} onClick={() => onFold(open)}>
				<ChevronRight className="chat-group-chevron" size={12} strokeWidth={2.4} aria-hidden="true" />
				{icon}
				<span className="chat-group-name" title={name}>{name}</span>
				<span className="chat-group-count">{count}</span>
				{!open && mark}
			</button>
			{open && children}
		</section>
	);
}

export function Match({ title, query }: { title: string; query: string }) {
	const at = query ? title.toLowerCase().indexOf(query) : -1;
	if (at < 0) return title;
	return <>{title.slice(0, at)}<mark>{title.slice(at, at + query.length)}</mark>{title.slice(at + query.length)}</>;
}

/** Draws the ages again once a minute. */
export function useMinute() {
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = window.setInterval(() => tick((count) => count + 1), 60_000);
		return () => window.clearInterval(timer);
	}, []);
}
