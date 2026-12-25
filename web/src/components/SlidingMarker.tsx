// Adapted from SenUI's Liquid Tabs (https://senui.app/components/liquid-tabs/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type PointerEvent } from 'react';
import './sliding-marker.css';

/** A button's place in its group: its left and right edges, its top and its height. */
type Span = { l: number; r: number; y: number; h: number };
type Drop = Span & { vl: number; vr: number; tl: number; tr: number; radius: number; frame: number; last: number };

function buttonsOf(group: HTMLElement): HTMLElement[] {
	return Array.from(group.children).filter((child): child is HTMLElement => child.tagName === 'BUTTON');
}

function spanOf(button: HTMLElement): Span {
	return { l: button.offsetLeft, r: button.offsetLeft + button.offsetWidth, y: button.offsetTop, h: button.offsetHeight };
}

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * A rounded box from x = l to x = r whose top and bottom are pulled in at the middle by `waist`:
 * at rest it is the button's own shape, stretched it is a drop with a narrow middle.
 */
export function dropPath(l: number, r: number, y: number, h: number, radius: number, waist: number): string {
	const k = Math.max(0, Math.min(radius, h / 2, (r - l) / 2));
	const a = l + k, b = Math.max(a, r - k), pull = waist / 0.75;
	const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3, bottom = y + h;
	return [
		`M${round(a)} ${round(y)}`,
		`C${round(m1)} ${round(y + pull)} ${round(m2)} ${round(y + pull)} ${round(b)} ${round(y)}`,
		`A${round(k)} ${round(k)} 0 0 1 ${round(r)} ${round(y + k)}`,
		`L${round(r)} ${round(bottom - k)}`,
		`A${round(k)} ${round(k)} 0 0 1 ${round(b)} ${round(bottom)}`,
		`C${round(m2)} ${round(bottom - pull)} ${round(m1)} ${round(bottom - pull)} ${round(a)} ${round(bottom)}`,
		`A${round(k)} ${round(k)} 0 0 1 ${round(l)} ${round(bottom - k)}`,
		`L${round(l)} ${round(y + k)}`,
		`A${round(k)} ${round(k)} 0 0 1 ${round(a)} ${round(y)}`,
		'Z'
	].join('');
}

// Where each remembered group last left its drop, so a group that a screen change mounts anew
// flows on from there instead of starting at its new place.
const lastSpans = new Map<string, Span>();

/** How runny the drop is, from 0 (stiff) to 1 (very runny). */
const stretch = 0.5;

/**
 * A drop of colour that flows to a button group's chosen option. The group keeps its own buttons
 * and marks the chosen one with the `active` class; spread `group` on it, add the
 * `has-sliding-marker` class, and render `marker` as its first child. The labels turn colour
 * exactly where the drop covers them. A group that screens mount anew, such as the item page's
 * tabs, names itself with `remember`, so its drop travels across the change.
 */
export function useSlidingMarker<T extends HTMLElement = HTMLDivElement>(remember?: string) {
	const ref = useRef<T>(null);
	const mark = useRef<SVGSVGElement>(null);
	const shape = useRef<SVGPathElement>(null);
	const labels = useRef<HTMLDivElement>(null);
	const ghost = useRef<HTMLSpanElement>(null);
	const hovered = useRef<HTMLElement | null>(null);
	const drop = useRef<Drop | null>(null);

	const paint = () => {
		const state = drop.current;
		if (!state) return;
		// The longer the drop is than where it is going, the thinner its middle.
		const waist = Math.min(state.h * 0.3, Math.max(0, state.r - state.l - (state.tr - state.tl)) * 0.11 * (0.6 + stretch));
		const path = dropPath(state.l, state.r, state.y, state.h, state.radius, waist);
		shape.current?.setAttribute('d', path);
		if (labels.current) labels.current.style.clipPath = `path("${path}")`;
	};

	// The edge in front is stiff and the one behind is soft, so the front arrives first and the back
	// is pulled after it.
	const tick = (now: number) => {
		const state = drop.current;
		if (!state) return;
		const step = Math.min(0.032, (now - state.last) / 1000);
		state.last = now;
		const right = state.tr > state.r || state.tl > state.l, soft = 70 + 160 * (1 - stretch);
		const [kl, kr] = right ? [soft, 420] : [420, soft];
		for (let i = 0; i < 4; i += 1) {
			const h = step / 4;
			state.vl += (kl * (state.tl - state.l) - 2 * Math.sqrt(kl) * 0.62 * state.vl) * h;
			state.l += state.vl * h;
			state.vr += (kr * (state.tr - state.r) - 2 * Math.sqrt(kr) * 0.62 * state.vr) * h;
			state.r += state.vr * h;
		}
		const still = Math.abs(state.tl - state.l) + Math.abs(state.tr - state.r) < 0.2 && Math.abs(state.vl) + Math.abs(state.vr) < 2;
		if (still) {
			state.l = state.tl;
			state.r = state.tr;
			state.frame = 0;
		} else state.frame = requestAnimationFrame(tick);
		paint();
	};

	// The labels again, each laid over its button in the drop's label colour, then cut to the drop.
	const copyLabels = (group: HTMLElement) => {
		const layer = labels.current;
		if (!layer) return;
		const buttons = buttonsOf(group);
		while (layer.childElementCount > buttons.length) layer.lastElementChild?.remove();
		buttons.forEach((button, index) => {
			let copy = layer.children[index] as HTMLElement | undefined;
			if (!copy) {
				copy = document.createElement('span');
				layer.appendChild(copy);
			}
			const style = getComputedStyle(button);
			// A flex button lays its parts out itself, so its copy does the same. A plain button
			// centres its line the way every button does, so its copy holds that line in one inline run.
			const flex = /flex|grid/.test(style.display);
			const content = flex ? button.innerHTML : `<span class="sliding-marker-line">${button.innerHTML}</span>`;
			if (copy.innerHTML !== content) copy.innerHTML = content;
			const align = style.textAlign === 'left' || style.textAlign === 'start' ? 'flex-start' : style.textAlign === 'right' || style.textAlign === 'end' ? 'flex-end' : 'center';
			Object.assign(copy.style, {
				left: `${button.offsetLeft}px`,
				top: `${button.offsetTop}px`,
				width: `${button.offsetWidth}px`,
				height: `${button.offsetHeight}px`,
				padding: style.padding,
				gap: flex ? style.gap : '',
				justifyContent: flex ? style.justifyContent : align,
				alignItems: flex ? style.alignItems : 'center',
				fontFamily: style.fontFamily,
				fontSize: style.fontSize,
				fontWeight: style.fontWeight,
				lineHeight: style.lineHeight,
				letterSpacing: style.letterSpacing
			});
		});
	};

	const place = (snap = false) => {
		const group = ref.current;
		if (!group) return;
		const chosen = buttonsOf(group).find((button) => button.classList.contains('active'));
		if (!chosen) {
			group.removeAttribute('data-marked');
			return;
		}
		// The hover shade never sits under the drop: a chosen option needs no hover.
		if (hovered.current === chosen) hover(null);
		const target = spanOf(chosen);
		const radius = parseFloat(getComputedStyle(chosen).borderTopLeftRadius) || 0;
		const before = drop.current ?? (remember ? lastSpans.get(remember) : undefined);
		const state: Drop = drop.current ?? { ...(before ?? target), vl: 0, vr: 0, tl: target.l, tr: target.r, radius, frame: 0, last: 0 };
		drop.current = state;
		Object.assign(state, { tl: target.l, tr: target.r, y: target.y, h: target.h, radius });
		if (remember) lastSpans.set(remember, target);
		copyLabels(group);
		group.setAttribute('data-marked', '');
		if (snap || reducedMotion()) {
			cancelAnimationFrame(state.frame);
			Object.assign(state, { l: target.l, r: target.r, vl: 0, vr: 0, frame: 0 });
			paint();
			return;
		}
		// A drop already flowing keeps flowing toward the new target; one at rest there stays put.
		if (state.frame || (state.l === target.l && state.r === target.r)) {
			paint();
			return;
		}
		mark.current?.setAttribute('data-ready', '');
		mark.current?.setAttribute('data-dir', String(Math.sign(target.l - state.l)));
		paint();
		state.last = performance.now();
		state.frame = requestAnimationFrame(tick);
	};
	const placer = useRef(place);

	useLayoutEffect(() => {
		placer.current = place;
		place();
	});

	// When the group changes size (a font loads, a panel narrows) a drop at rest jumps to its option,
	// and one on its way keeps flowing there: choosing an option may itself resize the group. When a
	// label changes (a count grows) its copy follows.
	useEffect(() => {
		const group = ref.current;
		if (!group) return;
		// The observer reports once on its own when it starts; only later reports are real resizes.
		let started = false;
		const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
			if (started) placer.current(!drop.current?.frame);
			started = true;
		});
		resize?.observe(group);
		const changes = new MutationObserver((records) => {
			if (records.some((record) => !labels.current?.contains(record.target))) placer.current();
		});
		changes.observe(group, { subtree: true, childList: true, characterData: true });
		return () => {
			resize?.disconnect();
			changes.disconnect();
			// A stopped drop holds no frame, so a group that React mounts twice in development flows again.
			if (drop.current) {
				cancelAnimationFrame(drop.current.frame);
				drop.current.frame = 0;
			}
		};
	}, []);

	const hover = (button: HTMLElement | null) => {
		const shade = ghost.current;
		if (!shade) return;
		hovered.current = button;
		if (!button) return shade.removeAttribute('data-on');
		const fresh = !shade.hasAttribute('data-on');
		const span = spanOf(button);
		Object.assign(shade.style, { left: `${span.l}px`, width: `${span.r - span.l}px`, top: `${span.y}px`, height: `${span.h}px` });
		if (fresh) {
			void shade.offsetWidth;
			shade.setAttribute('data-on', '');
		}
	};

	const onPointerOver = (event: PointerEvent<T>) => {
		const group = ref.current;
		const button = (event.target as HTMLElement).closest('button');
		hover(group && button && button.parentElement === group && !(button as HTMLButtonElement).disabled && !button.classList.contains('active') ? button : null);
	};

	return {
		group: { ref, onPointerOver, onPointerDown: () => hover(null), onPointerLeave: () => hover(null) },
		marker: <>
			<span ref={ghost} className="sliding-marker-ghost" aria-hidden="true" />
			<svg ref={mark} className="sliding-marker" aria-hidden="true" focusable="false"><path ref={shape} /></svg>
			<div ref={labels} className="sliding-marker-labels" aria-hidden="true" />
		</>
	};
}

/** A button group with a liquid drop under its `active` button: a drop-in for the group's own div. */
export function SlidingGroup({ className, children, remember, ...rest }: HTMLAttributes<HTMLDivElement> & { remember?: string }) {
	const { group, marker } = useSlidingMarker(remember);
	return <div {...rest} {...group} className={className ? `${className} has-sliding-marker` : 'has-sliding-marker'}>{marker}{children}</div>;
}
