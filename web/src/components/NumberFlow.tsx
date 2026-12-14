// Adapted from SenUI's Number Flow (https://senui.app/components/number-flow/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import './number-flow.css';

const mod10 = (n: number) => ((n % 10) + 10) % 10;

/** One cell of the number: a digit keyed by its place, so 9 → 10 keeps the 0 under the 9, or any other mark. */
type Cell = { key: string; digit?: number; text?: string; out?: boolean; fresh?: boolean };

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function numberCells(format: Intl.NumberFormat, digits: string[], value: number): Cell[] {
	const parts = format.formatToParts(value);
	let place = parts.reduce((count, part) => count + (part.type === 'integer' ? Array.from(part.value).length : 0), 0);
	let fraction = 0;
	const seen: Record<string, number> = {};
	const cells: Cell[] = [];
	for (const part of parts) {
		if (part.type === 'integer' || part.type === 'fraction') {
			for (const mark of Array.from(part.value)) {
				const digit = digits.indexOf(mark);
				if (digit < 0) cells.push({ key: `x${cells.length}${mark}`, text: mark });
				else cells.push(part.type === 'integer' ? { key: `i${--place}`, digit } : { key: `f${fraction++}`, digit });
			}
		} else if (part.type === 'group') {
			cells.push({ key: `g${place}`, text: part.value });
		} else {
			// Keyed with its text, so K → M leaves and arrives instead of swapping in place.
			seen[part.type] = (seen[part.type] ?? -1) + 1;
			cells.push({ key: `${part.type}${seen[part.type]}${part.value}`, text: part.value });
		}
	}
	return cells;
}

/** The new cells, with the leaving ones kept where they were until they have shrunk away. */
function mergeCells(previous: Cell[], next: Cell[]): Cell[] {
	const live = new Set(previous.filter((cell) => !cell.out).map((cell) => cell.key));
	const merged: Cell[] = next.map((cell) => ({ ...cell, fresh: !live.has(cell.key) }));
	let at = -1;
	for (const cell of previous) {
		const index = merged.findIndex((candidate) => candidate.key === cell.key);
		if (index >= 0) at = index;
		else merged.splice(++at, 0, { ...cell, out: true, fresh: false });
	}
	return merged;
}

/** A wheel of digits. `turned` counts every step it ever turned, so it rolls the short way and a new value mid-roll carries on. */
function Wheel({ digit, glyphs, still }: { digit: number; glyphs: string[]; still: boolean }) {
	const [state, setState] = useState({ turned: digit, low: digit, high: digit });
	const now = mod10(state.turned);
	if (now !== digit) {
		let step = digit - now;
		if (step > 5) step -= 10;
		else if (step < -5) step += 10;
		const turned = state.turned + step;
		setState(still ? { turned, low: turned, high: turned } : { turned, low: Math.min(state.low, turned), high: Math.max(state.high, turned) });
	}
	const strip = [];
	for (let n = state.low; n <= state.high; n++) strip.push(<span key={n} style={{ top: `${n * 100}%` }}>{glyphs[mod10(n)]}</span>);
	return (
		<span className="number-flow-wheel">
			<span className="number-flow-ghost">{glyphs[digit]}</span>
			<span className="number-flow-strip" style={{ transform: `translateY(${-state.turned * 100}%)` }}
				onTransitionEnd={(event) => { if (event.target === event.currentTarget) setState((current) => (current.low === current.turned && current.high === current.turned ? current : { ...current, low: current.turned, high: current.turned })); }}>
				{strip}
			</span>
		</span>
	);
}

/** A number that rolls each digit to its new value like an odometer. A screen reader hears the plain number. */
export function NumberFlow({ value, format, duration = 700, className }: {
	value: number;
	/** Intl.NumberFormat options: currency, percent, compact, decimals. */
	format?: Intl.NumberFormatOptions;
	/** Milliseconds a roll takes. */
	duration?: number;
	className?: string;
}) {
	const options = JSON.stringify(format ?? {});
	const formatter = useMemo(() => new Intl.NumberFormat(undefined, format), [options]);
	const glyphs = useMemo(() => {
		const plain = new Intl.NumberFormat(`en-u-nu-${formatter.resolvedOptions().numberingSystem}`);
		return Array.from({ length: 10 }, (_, digit) => plain.format(digit));
	}, [formatter]);
	const next = useMemo(() => numberCells(formatter, glyphs, value), [formatter, glyphs, value]);
	const signature = next.map((cell) => cell.key + (cell.digit ?? '')).join('|');

	const [still, setStill] = useState(false);
	useEffect(() => setStill(reducedMotion()), []);
	const [state, setState] = useState(() => ({ signature, cells: next }));
	if (state.signature !== signature) setState({ signature, cells: still ? next : mergeCells(state.cells, next) });

	useEffect(() => {
		if (!state.cells.some((cell) => cell.out)) return;
		const timer = window.setTimeout(() => setState((current) => ({ ...current, cells: current.cells.filter((cell) => !cell.out) })), duration + 60);
		return () => window.clearTimeout(timer);
	}, [state, duration]);

	return (
		<span className={className ? `number-flow ${className}` : 'number-flow'} style={{ '--number-flow-t': `${duration}ms` } as CSSProperties}>
			<span className="sr-only">{formatter.format(value)}</span>
			<span className="number-flow-row" aria-hidden="true">
				{state.cells.map((cell) => (
					<span key={cell.key} className={`number-flow-cell${cell.out ? ' number-flow-out' : cell.fresh ? ' number-flow-in' : ''}`}>
						{cell.digit === undefined ? <span>{cell.text}</span> : <Wheel digit={cell.digit} glyphs={glyphs} still={still} />}
					</span>
				))}
			</span>
		</span>
	);
}
