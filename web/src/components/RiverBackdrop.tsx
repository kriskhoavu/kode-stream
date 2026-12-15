// The rising sky lanterns follow SenUI's Lantern Rise (https://senui.app/components/lantern-rise/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useEffect, useRef } from 'react';
import './river-backdrop.css';

/** A small integer hash, so every run places the lanterns the same way. */
export function lanternRandom(index: number, key: number): number {
	let hash = Math.imul(index + 1, 374761393) ^ Math.imul(key + 1, 668265263);
	hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
	return Math.round((((hash ^ (hash >>> 16)) >>> 0) / 4294967296) * 1000) / 1000;
}

/**
 * River variant: lotus lanterns drift downstream on a night river. Each one
 * holds a candle whose reflection the water breaks into short strokes, and the
 * pointer sends ripples across the band that push the lanterns aside.
 *
 * The water is the stylesheet's gradient. The canvas paints only the lanterns,
 * their light and the ripples, so the band keeps its water without a canvas.
 */

/** How far from the pointer, in px, a lantern is pushed. */
export const pushRadius = 90;
/** The water is seen at a low angle: a circle on it is drawn this many times as tall as wide. */
export const flatten = 0.32;

export type RiverLantern = {
	/** Position on the water, x in px and depth from 0 (far, top) to 1 (near, bottom). */
	x: number;
	depth: number;
	/** Index into the paper colours. */
	paper: number;
	/** Downstream speed in px per second. */
	speed: number;
	phase: number;
	/** Seconds until this lantern's own small ring spreads on the water. */
	ring: number;
	/** Offset from its drift path, and the velocity of that offset, pushed by the pointer. */
	ox: number;
	oy: number;
	vx: number;
	vy: number;
};

/** The lanterns for a band `width` px wide, placed the same way on every call. */
export function riverLanterns(width: number): RiverLantern[] {
	const count = Math.max(4, Math.min(12, Math.round(width / 174)));
	return Array.from({ length: count }, (_, index) => {
		const depth = lanternRandom(index, 11);
		return {
			x: ((index + lanternRandom(index, 12) * 0.8) / count) * (width + 80) - 40,
			depth,
			paper: index % 4,
			speed: (6 + lanternRandom(index, 13) * 7) * (0.55 + depth * 0.7),
			phase: lanternRandom(index, 14) * Math.PI * 2,
			ring: 1 + lanternRandom(index, 15) * 6,
			ox: 0,
			oy: 0,
			vx: 0,
			vy: 0
		};
	}).sort((a, b) => a.depth - b.depth);
}

/** The water line a lantern floats on, in px from the band's top. */
export function waterLine(depth: number, height: number): number {
	return height * (0.34 + depth * 0.5);
}

/** A lantern's size: far ones are smaller. */
export function lanternScale(depth: number): number {
	return 0.7 + depth * 0.55;
}

/**
 * The push, in px/s², the pointer at (px, py) gives a lantern at (x, y). It
 * points away from the pointer and fades to nothing at `radius`. Distance is
 * measured on the water, so a ripple's flattened ring is its edge.
 */
export function pushFrom(px: number, py: number, x: number, y: number, radius = pushRadius): [number, number] {
	const dx = x - px;
	const dy = (y - py) / flatten;
	const distance = Math.hypot(dx, dy);
	if (distance >= radius) return [0, 0];
	const strength = 420 * (1 - distance / radius) ** 2;
	if (distance < 0.001) return [strength, 0];
	return [(dx / distance) * strength, (dy / distance) * strength * flatten];
}

/**
 * Moves a lantern `seconds` downstream and lets its offset spring back. Past the
 * right edge it comes back in at the left, so the river never empties.
 */
export function stepLantern(lantern: RiverLantern, seconds: number, width: number, force: [number, number] = [0, 0]) {
	lantern.x += lantern.speed * seconds;
	if (lantern.x > width + 40) lantern.x -= width + 80;
	const settle = Math.exp(-2.6 * seconds);
	lantern.vx = (lantern.vx + (force[0] - 7 * lantern.ox) * seconds) * settle;
	lantern.vy = (lantern.vy + (force[1] - 7 * lantern.oy) * seconds) * settle;
	lantern.ox = Math.max(-90, Math.min(90, lantern.ox + lantern.vx * seconds));
	lantern.oy = Math.max(-30, Math.min(30, lantern.oy + lantern.vy * seconds));
}

type Rgb = [number, number, number];
type Palette = { papers: Rgb[]; flame: Rgb; glow: Rgb; leaf: Rgb; ripple: Rgb; light: boolean };
type Ripple = { x: number; y: number; age: number; life: number; size: number; strength: number };

// Only for a browser that cannot resolve the custom properties: the light theme's tokens.
const fallback: Palette = {
	papers: [[220, 38, 38], [217, 119, 6], [198, 95, 42], [109, 40, 217]],
	flame: [217, 119, 6],
	glow: [217, 119, 6],
	leaf: [7, 150, 105],
	ripple: [100, 116, 139],
	light: true
};

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const rgba = ([r, g, b]: Rgb, alpha: number) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;

/**
 * The colours, from the stylesheet's custom properties, so each theme gives its
 * own. A probe resolves `color-mix()` and a one-pixel canvas turns the result
 * into numbers the drawing can fade.
 */
function readPalette(host: HTMLElement): Palette {
	const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	if (!pixel) return fallback;
	const probe = document.createElement('span');
	probe.style.display = 'none';
	host.appendChild(probe);
	const read = (name: string, otherwise: Rgb): Rgb => {
		probe.style.color = '';
		probe.style.color = `var(${name})`;
		const colour = getComputedStyle(probe).color;
		if (!colour) return otherwise;
		pixel.clearRect(0, 0, 1, 1);
		pixel.fillStyle = rgba(otherwise, 1);
		pixel.fillStyle = colour;
		pixel.fillRect(0, 0, 1, 1);
		const data = pixel.getImageData(0, 0, 1, 1).data;
		return [data[0], data[1], data[2]];
	};
	const palette: Palette = {
		papers: [1, 2, 3, 4].map((index) => read(`--river-paper-${index}`, fallback.papers[index - 1])),
		flame: read('--river-flame', fallback.flame),
		glow: read('--river-glow', fallback.glow),
		leaf: read('--river-leaf', fallback.leaf),
		ripple: read('--river-ripple', fallback.ripple),
		light: document.documentElement.dataset.theme !== 'dark'
	};
	probe.remove();
	return palette;
}

/** One petal from the lantern's base, turned `angle` radians from upright. */
function petal(ctx: CanvasRenderingContext2D, angle: number, length: number, width: number) {
	ctx.save();
	ctx.rotate(angle);
	ctx.beginPath();
	ctx.moveTo(0, 0);
	ctx.bezierCurveTo(-width, -length * 0.35, -width * 0.55, -length * 0.85, 0, -length);
	ctx.bezierCurveTo(width * 0.55, -length * 0.85, width, -length * 0.35, 0, 0);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	ctx.restore();
}

function drawLantern(ctx: CanvasRenderingContext2D, lantern: RiverLantern, height: number, time: number, palette: Palette) {
	const s = lanternScale(lantern.depth) * Math.max(0.9, Math.min(1.4, height / 110));
	const bob = Math.sin(time * 0.9 + lantern.phase) * 1.4 * s;
	const x = lantern.x + lantern.ox;
	const y = waterLine(lantern.depth, height) + lantern.oy + bob;
	const paper = palette.papers[lantern.paper % palette.papers.length];
	const flicker = 1 + Math.sin(time * 8.3 + lantern.phase) * 0.08 + Math.sin(time * 13.1 + lantern.phase * 2) * 0.05;
	const nearness = 0.55 + lantern.depth * 0.45;

	// The candle's light on the water, then its reflection broken into strokes by the current.
	ctx.globalCompositeOperation = palette.light ? 'source-over' : 'lighter';
	const halo = ctx.createRadialGradient(x, y - 6 * s, 0, x, y - 6 * s, 34 * s);
	const glow = (palette.light ? 0.2 : 0.3) * nearness * flicker;
	halo.addColorStop(0, rgba(palette.glow, glow));
	halo.addColorStop(0.35, rgba(palette.glow, glow * 0.4));
	halo.addColorStop(1, rgba(palette.glow, 0));
	ctx.fillStyle = halo;
	ctx.fillRect(x - 34 * s, y - 40 * s, 68 * s, 68 * s);
	const strokes = 9;
	ctx.lineCap = 'round';
	let yy = y + 3 * s;
	for (let index = 0; index < strokes; index += 1) {
		const fade = 1 - index / strokes;
		const wave = time * 2.6 + lantern.phase + index * 1.7;
		const sway = Math.sin(wave) * (0.6 + index * 0.4) * s;
		const half = (7 - index * 0.5) * s * (0.75 + 0.25 * Math.sin(time * 3.1 + index * 2.3));
		// The current tears a stroke apart: a gap opens and closes and wanders along it.
		const gap = Math.max(0, Math.sin(wave * 0.7 + index)) * half * 0.7;
		const centre = x + sway + Math.sin(wave * 1.3) * half * 0.3;
		ctx.strokeStyle = rgba(mix(palette.flame, paper, index / strokes), (palette.light ? 0.35 : 0.5) * fade * nearness);
		ctx.lineWidth = (1 + 0.6 * Math.abs(Math.sin(wave * 0.9))) * s;
		ctx.beginPath();
		ctx.moveTo(x - half + sway, yy);
		ctx.lineTo(centre - gap / 2, yy);
		ctx.moveTo(centre + gap / 2, yy);
		ctx.lineTo(x + half + sway, yy);
		ctx.stroke();
		yy += (2 + index * 0.25 + Math.sin(wave * 0.5) * 0.4) * s;
	}
	ctx.globalCompositeOperation = 'source-over';

	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(Math.sin(time * 0.7 + lantern.phase) * 0.05 + lantern.vx * 0.0015);
	// The leaf it floats on.
	ctx.fillStyle = rgba(palette.leaf, 0.85);
	ctx.beginPath();
	ctx.ellipse(0, 0.5 * s, 13 * s, 3.6 * s, 0, 0, Math.PI * 2);
	ctx.fill();
	// Back petals, lit from inside, so paler at the base.
	ctx.translate(0, -1 * s);
	ctx.strokeStyle = rgba(mix(paper, [60, 30, 40], 0.35), 0.45);
	ctx.lineWidth = 0.6 * s;
	const lit = mix(paper, palette.flame, 0.55);
	const back = ctx.createLinearGradient(0, 0, 0, -12 * s);
	back.addColorStop(0, rgba(lit, 0.95));
	back.addColorStop(1, rgba(paper, 0.95));
	ctx.fillStyle = back;
	for (const angle of [-1.25, -0.62, 0, 0.62, 1.25]) petal(ctx, angle, 11.5 * s, 4.6 * s);
	// The flame.
	ctx.globalCompositeOperation = palette.light ? 'source-over' : 'lighter';
	const fy = -6 * s;
	const core = ctx.createRadialGradient(0, fy, 0, 0, fy, 9 * s);
	core.addColorStop(0, rgba(palette.flame, 0.75 * flicker));
	core.addColorStop(1, rgba(palette.flame, 0));
	ctx.fillStyle = core;
	ctx.fillRect(-9 * s, fy - 9 * s, 18 * s, 18 * s);
	ctx.globalCompositeOperation = 'source-over';
	ctx.fillStyle = rgba(mix(palette.flame, [255, 250, 235], 0.6), 0.95);
	ctx.beginPath();
	ctx.moveTo(0, fy - 5.5 * s * flicker);
	ctx.quadraticCurveTo(1.7 * s, fy - 0.5 * s, 0, fy + 1.4 * s);
	ctx.quadraticCurveTo(-1.7 * s, fy - 0.5 * s, 0, fy - 5.5 * s * flicker);
	ctx.fill();
	// Front petals cover the candle's foot.
	const front = ctx.createLinearGradient(0, 0, 0, -8 * s);
	front.addColorStop(0, rgba(mix(paper, palette.flame, 0.25), 1));
	front.addColorStop(1, rgba(mix(paper, [255, 255, 255], 0.25), 1));
	ctx.fillStyle = front;
	for (const angle of [-0.42, 0.42, 0]) petal(ctx, angle, 8 * s, 4.2 * s);
	ctx.restore();
}

function drawRipple(ctx: CanvasRenderingContext2D, ripple: Ripple, palette: Palette) {
	const progress = ripple.age / ripple.life;
	const radius = ripple.size * (0.15 + 0.85 * (1 - (1 - progress) ** 2));
	const alpha = ripple.strength * (1 - progress) * (palette.light ? 0.55 : 0.45);
	ctx.lineWidth = 1.1;
	for (const [scale, weight] of [[1, 1], [0.62, 0.6]] as const) {
		ctx.strokeStyle = rgba(palette.ripple, alpha * weight);
		ctx.beginPath();
		ctx.ellipse(ripple.x, ripple.y, radius * scale, radius * scale * flatten, 0, 0, Math.PI * 2);
		ctx.stroke();
	}
}

/** Glints of light carried along the surface. */
function drawGlints(ctx: CanvasRenderingContext2D, width: number, height: number, time: number, palette: Palette) {
	ctx.lineCap = 'round';
	ctx.lineWidth = 1;
	for (let index = 0; index < 22; index += 1) {
		const depth = lanternRandom(index, 21);
		const span = width + 120;
		const x = ((lanternRandom(index, 22) * span + time * (4 + depth * 6)) % span) - 60;
		const y = waterLine(depth, height) + (lanternRandom(index, 23) - 0.5) * 18;
		const half = (6 + lanternRandom(index, 24) * 14) * lanternScale(depth);
		const pulse = 0.5 + 0.5 * Math.sin(time * 0.8 + index * 2.1);
		ctx.strokeStyle = rgba(palette.ripple, (palette.light ? 0.16 : 0.12) * pulse);
		ctx.beginPath();
		ctx.moveTo(x - half, y);
		ctx.lineTo(x + half, y);
		ctx.stroke();
	}
}

export type SkyLantern = {
	/** Where it was released, in px, and how far it has risen, from 0 (released) to 1 (gone above the band). */
	x: number;
	rise: number;
	/** Fraction of the band it rises each second. */
	speed: number;
	/** How far it drifts sideways over one rise, in px. */
	drift: number;
	phase: number;
	paper: number;
};

/** The sky lanterns for a band `width` px wide, placed the same way on every call and spread through their rise. */
export function skyLanterns(width: number): SkyLantern[] {
	const count = Math.max(2, Math.min(5, Math.round(width / 278)));
	return Array.from({ length: count }, (_, index) => ({
		x: ((index + 0.15 + lanternRandom(index, 31) * 0.7) / count) * width,
		rise: lanternRandom(index, 32),
		speed: 1 / (18 + lanternRandom(index, 33) * 14),
		drift: (lanternRandom(index, 34) - 0.5) * 70,
		phase: lanternRandom(index, 35) * Math.PI * 2,
		paper: (index + 1) % 4
	}));
}

/** Lets a sky lantern rise `seconds`. Once above the band a new one is released below it, a little to the side. */
export function stepSky(lantern: SkyLantern, seconds: number, width: number) {
	lantern.rise += lantern.speed * seconds;
	if (lantern.rise >= 1) {
		lantern.rise -= 1;
		lantern.x = (lantern.x + width * 0.37 + lantern.drift) % Math.max(1, width);
		if (lantern.x < 0) lantern.x += width;
	}
}

/** Where a sky lantern is and how large: it starts near and low, and shrinks as it rises away. */
export function skyPlace(lantern: SkyLantern, height: number, time: number): { x: number; y: number; scale: number } {
	const sway = Math.sin(time * 0.5 + lantern.phase) * 3;
	return {
		x: lantern.x + lantern.drift * lantern.rise + sway,
		y: height * 1.08 - lantern.rise * (height * 1.08 + 30),
		scale: 1.45 - lantern.rise * 0.75
	};
}

function drawSkyLantern(ctx: CanvasRenderingContext2D, lantern: SkyLantern, height: number, time: number, palette: Palette) {
	const { x, y, scale } = skyPlace(lantern, height, time);
	const s = scale * Math.max(0.9, Math.min(1.4, height / 110));
	const paper = palette.papers[lantern.paper % palette.papers.length];
	const flicker = 1 + Math.sin(time * 7.1 + lantern.phase) * 0.07;
	// Fades in as it leaves the water's edge and out near the band's top.
	const alpha = Math.min(1, lantern.rise / 0.05, (1 - lantern.rise) / 0.2);
	if (alpha <= 0) return;

	// Its light falls on the water below it as a faint broken column.
	const water = Math.min(height * 0.96, y + Math.max(14 * s, (height * 0.94 - y) * 0.5));
	ctx.globalCompositeOperation = palette.light ? 'source-over' : 'lighter';
	ctx.lineCap = 'round';
	for (let index = 0; index < 4; index += 1) {
		const wave = time * 2.2 + lantern.phase + index * 1.9;
		const half = (4.5 - index * 0.8) * s;
		const yy = water + index * 2.4 * s;
		ctx.strokeStyle = rgba(mix(palette.flame, paper, 0.3), (palette.light ? 0.22 : 0.3) * alpha * (1 - index / 4));
		ctx.lineWidth = 1.1 * s;
		ctx.beginPath();
		ctx.moveTo(x - half + Math.sin(wave) * 1.5 * s, yy);
		ctx.lineTo(x + half + Math.sin(wave) * 1.5 * s, yy);
		ctx.stroke();
	}
	const halo = ctx.createRadialGradient(x, y - 5 * s, 0, x, y - 5 * s, 24 * s);
	const glow = (palette.light ? 0.18 : 0.3) * alpha * flicker;
	halo.addColorStop(0, rgba(palette.glow, glow));
	halo.addColorStop(0.4, rgba(palette.glow, glow * 0.35));
	halo.addColorStop(1, rgba(palette.glow, 0));
	ctx.fillStyle = halo;
	ctx.fillRect(x - 24 * s, y - 29 * s, 48 * s, 48 * s);
	ctx.globalCompositeOperation = 'source-over';

	// The paper body, wider at the top, lit from the flame at its open foot.
	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(Math.sin(time * 0.6 + lantern.phase) * 0.06);
	const body = ctx.createLinearGradient(0, 0, 0, -12 * s);
	body.addColorStop(0, rgba(mix(palette.flame, [255, 250, 235], 0.45), 0.95 * alpha));
	body.addColorStop(0.55, rgba(mix(paper, palette.flame, 0.45), 0.92 * alpha));
	body.addColorStop(1, rgba(paper, 0.88 * alpha));
	ctx.fillStyle = body;
	ctx.beginPath();
	ctx.moveTo(-4.6 * s, -11 * s);
	ctx.quadraticCurveTo(0, -13.6 * s, 4.6 * s, -11 * s);
	ctx.lineTo(3.4 * s, 0);
	ctx.quadraticCurveTo(0, 1 * s, -3.4 * s, 0);
	ctx.closePath();
	ctx.fill();
	ctx.strokeStyle = rgba(mix(paper, [60, 30, 40], 0.35), 0.35 * alpha);
	ctx.lineWidth = 0.5 * s;
	ctx.stroke();
	ctx.fillStyle = rgba(mix(palette.flame, [255, 250, 235], 0.7), alpha * flicker);
	ctx.beginPath();
	ctx.arc(0, -0.6 * s, 1.1 * s, 0, Math.PI * 2);
	ctx.fill();
	ctx.restore();
}

/**
 * Runs the river over a canvas in `host`. Returns null without a 2D canvas, so the water alone stays.
 * The band spans the whole shell, so `column` names the element whose left edge the river starts at:
 * the sidebar stays dry. Kode Stream and the console both name their content column `.main-content`.
 * Paper lanterns rise over the water.
 */
export function runRiver(host: HTMLElement, field: HTMLElement, { column = '.app-shell > .main-content' }: { column?: string } = {}) {
	if (typeof ResizeObserver === 'undefined' || typeof CanvasRenderingContext2D === 'undefined') return null;
	const canvas = document.createElement('canvas');
	canvas.className = 'river-canvas';
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	host.appendChild(canvas);
	const still = reducedMotion();
	let palette = readPalette(field);
	let width = 0, height = 0, density = 1;
	let lanterns: RiverLantern[] = [];
	let lights: SkyLantern[] = [];
	const ripples: Ripple[] = [];
	let pointer: { x: number; y: number; seen: number } | null = null;
	let lastRipple = { x: -1e4, y: -1e4, at: 0 };
	let frame = 0, last = 0, clock = 0, seen = true, stopped = false;

	const draw = () => {
		ctx.setTransform(density, 0, 0, density, 0, 0);
		ctx.clearRect(0, 0, width, height);
		drawGlints(ctx, width, height, clock, palette);
		for (const ripple of ripples) drawRipple(ctx, ripple, palette);
		for (const lantern of lanterns) drawLantern(ctx, lantern, height, clock, palette);
		for (const light of lights) drawSkyLantern(ctx, light, height, clock, palette);
		canvas.dataset.shown = '';
	};
	const step = (seconds: number) => {
		clock += seconds;
		const live = pointer && clock - pointer.seen < 0.25 ? pointer : null;
		for (const lantern of lanterns) {
			const y = waterLine(lantern.depth, height) + lantern.oy;
			stepLantern(lantern, seconds, width, live ? pushFrom(live.x, live.y, lantern.x + lantern.ox, y) : undefined);
			lantern.ring -= seconds;
			if (lantern.ring <= 0) {
				lantern.ring = 4 + lanternRandom(Math.floor(clock), lantern.phase * 10) * 4;
				const s = lanternScale(lantern.depth);
				ripples.push({ x: lantern.x + lantern.ox, y: y + 1, age: 0, life: 2.8, size: 22 * s, strength: 0.6 });
			}
		}
		for (const light of lights) stepSky(light, seconds, width);
		for (const ripple of ripples) ripple.age += seconds;
		for (let index = ripples.length - 1; index >= 0; index -= 1) if (ripples[index].age >= ripples[index].life) ripples.splice(index, 1);
	};
	const tick = (ms: number) => {
		frame = 0;
		if (stopped) return;
		const seconds = last ? Math.min(0.05, (ms - last) / 1000) : 0;
		last = ms;
		step(seconds);
		draw();
		if (seen && !document.hidden) frame = requestAnimationFrame(tick);
		else last = 0;
	};
	const kick = () => {
		if (stopped) return;
		if (still) draw();
		else if (!frame) frame = requestAnimationFrame(tick);
	};
	// The band takes no pointer events, so the window reports where the pointer is over it.
	const onPointer = (event: PointerEvent) => {
		const box = canvas.getBoundingClientRect();
		const x = event.clientX - box.left, y = event.clientY - box.top;
		if (x < 0 || y < 0 || x > box.width || y > box.height) return;
		pointer = { x, y, seen: clock };
		const moved = Math.hypot(x - lastRipple.x, y - lastRipple.y);
		if (moved > 22 && clock - lastRipple.at > 0.07 && ripples.length < 28) {
			ripples.push({ x, y, age: 0, life: 1.9, size: 46 + Math.min(40, moved * 0.4), strength: 1 });
			lastRipple = { x, y, at: clock };
		}
		kick();
	};
	const resize = new ResizeObserver(() => {
		const main = document.querySelector(column);
		const inset = main ? Math.max(0, main.getBoundingClientRect().left - (field.offsetParent ?? field).getBoundingClientRect().left) : 0;
		field.style.left = `${Math.round(inset)}px`;
		const nextWidth = host.clientWidth, nextHeight = host.clientHeight;
		density = Math.min(2, window.devicePixelRatio || 1);
		canvas.width = Math.max(1, Math.round(nextWidth * density));
		canvas.height = Math.max(1, Math.round(nextHeight * density));
		if (!lanterns.length || Math.abs(nextWidth - width) > 160) {
			lanterns = riverLanterns(nextWidth);
			lights = skyLanterns(nextWidth);
		}
		width = nextWidth;
		height = nextHeight;
		// Reduced motion draws the river as it stands a few seconds in, and nothing moves after.
		if (still && !clock) clock = 4;
		draw();
	});
	const visible = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
		seen = entry.isIntersecting;
		if (seen) kick();
	});
	const onVisibility = () => {
		if (!document.hidden) kick();
	};
	// A theme switch changes the custom properties, so the river takes the new colours.
	const theme = new MutationObserver(() => {
		palette = readPalette(field);
		draw();
	});
	resize.observe(host);
	const main = document.querySelector(column);
	if (main) resize.observe(main);
	visible?.observe(host);
	theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
	if (!still) {
		window.addEventListener('pointermove', onPointer, { passive: true });
		document.addEventListener('visibilitychange', onVisibility);
	}
	kick();
	return () => {
		stopped = true;
		cancelAnimationFrame(frame);
		resize.disconnect();
		visible?.disconnect();
		theme.disconnect();
		window.removeEventListener('pointermove', onPointer);
		document.removeEventListener('visibilitychange', onVisibility);
		canvas.remove();
	};
}

/** Lantern river variant: lotus lanterns drifting downstream through the band, and paper lanterns rising over it. */
export function RiverBackdrop() {
	const field = useRef<HTMLDivElement>(null);
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!host.current || !field.current) return;
		return runRiver(host.current, field.current) ?? undefined;
	}, []);
	return (
		<div ref={field} className="river-field">
			<div ref={host} className="river-light" />
		</div>
	);
}
