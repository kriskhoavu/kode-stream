import { useEffect, useRef } from 'react';
import './aurora-backdrop.css';

/**
 * Aurora variant: a polar night. Curtains of green and blue light drift over a sky of stars and a few
 * snow mountains. The light leans toward the pointer and the stars near it brighten. A press on an
 * empty part of the band sends one shooting star, and a wave through the light.
 *
 * The sky is the stylesheet's gradient. The canvas paints the stars, the light and the mountains, so
 * the band keeps its sky without a canvas.
 */

type Rgb = [number, number, number];

export type AuroraStar = {
	x: number;
	y: number;
	size: number;
	/** How bright the star is at rest, from 0 to 1. */
	glow: number;
	phase: number;
	/** How fast it twinkles, in radians per second. */
	speed: number;
	/** A large star has four thin arms. */
	large: boolean;
	/** 0 is white, 1 takes the green of the light, 2 the blue. */
	tint: 0 | 1 | 2;
};

/** A mountain: where its top stands and how high it is, in px. */
export type AuroraPeak = { x: number; height: number };

/** Three curtains: where the bright foot stands and how high the rays reach, as parts of the band's height, and how strong. */
export const curtains = [{ foot: 0.54, reach: 0.4, strength: 0.9, seed: 1.3 }, { foot: 0.43, reach: 0.35, strength: 0.75, seed: 4.1 }, { foot: 0.33, reach: 0.29, strength: 0.55, seed: 7.7 }] as const;
/** How far from the pointer, in px, the light still leans toward it. */
export const pullRadius = 150;
/** How fast the wave of a press runs through the light, in px per second, and how long it lasts, in seconds. */
export const waveSpeed = 520;
export const waveLife = 1.6;
/** The light is painted at half size and scaled, which softens its rays. */
const lightScale = 0.5;
/** Multiplies the drift of the light: below 1 is slower. */
const drift = 0.55;
/** A press on one of these is a press on the control, not on the band. */
const controls = 'button, a, input, select, textarea, summary, label, [role="button"], [role="menu"], [role="dialog"], [role="listbox"], [contenteditable="true"]';

const hash = (index: number): number => {
	let value = Math.imul(index ^ 0x9e3779b9, 0x85ebca6b);
	value ^= value >>> 13;
	value = Math.imul(value, 0xc2b2ae35);
	return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
};
/** A number from 0 to 1 that is the same on every run, so the stars and the mountains keep their places. */
export function auroraRandom(index: number, key: number): number {
	return hash(Math.imul(index + 1, 374761393) ^ Math.imul(key + 1, 668265263));
}
const noise = (x: number): number => {
	const whole = Math.floor(x), part = x - whole, ease = part * part * (3 - 2 * part);
	return hash(whole) * (1 - ease) + hash(whole + 1) * ease;
};
const smooth = (from: number, to: number, x: number): number => {
	const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
	return t * t * (3 - 2 * t);
};
const rgba = ([r, g, b]: Rgb, alpha: number) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;

/** The stars of a band, most of them in its upper part. A larger band holds more, up to 260. */
export function auroraStars(width: number, height: number): AuroraStar[] {
	const count = Math.max(0, Math.min(260, Math.round((width * height) / 2100)));
	return Array.from({ length: count }, (_, index) => {
		const pick = (key: number) => auroraRandom(index, key);
		const large = pick(0) > 0.93;
		return { x: pick(1) * width, y: Math.pow(pick(2), 1.35) * height * 0.82, size: large ? 1.1 + pick(3) * 0.5 : 0.35 + pick(3) * 0.7, glow: 0.3 + pick(4) * 0.6, phase: pick(5) * 6.2832, speed: 0.5 + pick(6) * 1.3, large, tint: pick(7) > 0.8 ? 1 : pick(7) > 0.6 ? 2 : 0 };
	});
}

/**
 * The mountains of a band. The large ones stand at even steps across it, the highest at its two ends,
 * so the light keeps the middle of the sky. A small one stands in front of each gap.
 */
export function auroraPeaks(width: number, height: number): { large: AuroraPeak[]; small: AuroraPeak[] } {
	if (width <= 0 || height <= 0) return { large: [], small: [] };
	const count = Math.max(3, Math.min(14, Math.round(width / (height * 1.55))));
	const large = Array.from({ length: count }, (_, index) => {
		const at = (index + 0.5 + (auroraRandom(index, 11) - 0.5) * 0.3) / count;
		return { x: at * width, height: height * 0.62 * (0.62 + 0.38 * Math.pow(Math.abs(2 * at - 1), 1.2)) * (0.88 + 0.12 * auroraRandom(index, 12)) };
	});
	const small = Array.from({ length: count - 1 }, (_, index) => {
		const at = (index + 1 + (auroraRandom(index, 13) - 0.5) * 0.3) / count;
		return { x: at * width, height: height * (0.17 + 0.1 * Math.abs(2 * at - 1)) * (0.8 + 0.4 * auroraRandom(index, 14)) };
	});
	return { large, small };
}

/** How much the light at `x` leans toward a pointer at `pointerX`: `energy` at the pointer, and close to nothing past the radius. */
export function pointerPull(x: number, pointerX: number, energy: number): number {
	return Math.exp(-(((x - pointerX) / pullRadius) ** 2)) * energy;
}

/** How bright the wave of a press at `origin` is at `x`, `age` seconds after the press. The front runs outward and fades. */
export function waveAt(x: number, origin: number, age: number): number {
	if (age < 0 || age >= waveLife) return 0;
	return Math.exp(-(((Math.abs(x - origin) - age * waveSpeed) / 70) ** 2)) * (1 - age / waveLife);
}

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Palette = {
	/** The four lights, from green to violet. */
	lights: Rgb[];
	rock: Rgb;
	snow: Rgb;
	ice: Rgb;
	edge: Rgb;
	canvas: Rgb;
	light: boolean;
};

const fallback: Palette = { lights: [[141, 255, 191], [47, 224, 192], [47, 143, 255], [140, 92, 255]], rock: [39, 67, 127], snow: [220, 255, 246], ice: [88, 169, 212], edge: [8, 18, 38], canvas: [13, 22, 38], light: false };

/** The colours, from the stylesheet's custom properties, so a theme and a mode can change them. */
function readPalette(host: HTMLElement): Palette {
	const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	if (!pixel) return fallback;
	const probe = document.createElement('span');
	probe.style.display = 'none';
	host.appendChild(probe);
	// A colour string becomes RGB through a one-pixel canvas, so any CSS colour works.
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
		lights: [1, 2, 3, 4].map((index) => read(`--aurora-${index}`, fallback.lights[index - 1])),
		rock: read('--aurora-rock', fallback.rock),
		snow: read('--aurora-snow', fallback.snow),
		ice: read('--aurora-ice', fallback.ice),
		edge: read('--aurora-edge', fallback.edge),
		canvas: read('--canvas', fallback.canvas),
		light: document.documentElement.dataset.theme !== 'dark'
	};
	probe.remove();
	return palette;
}

type RangeColours = { shade: [Rgb, Rgb]; lit: [Rgb, Rgb]; line: Rgb };

/** What the canvas paints with, worked out of the palette. On a light sky the lights cover one another: added together they would turn to white. */
function sceneOf(palette: Palette) {
	const [green, teal, blue, violet] = palette.lights;
	const farTop = mix(palette.rock, palette.ice, 0.22);
	const far: RangeColours = { shade: [farTop, mix(farTop, palette.canvas, 0.35)], lit: [mix(palette.snow, palette.ice, 0.25), mix(palette.ice, palette.rock, 0.25)], line: mix(palette.edge, palette.rock, 0.2) };
	const near: RangeColours = { shade: [palette.rock, mix(palette.rock, palette.canvas, 0.35)], lit: [palette.snow, palette.ice], line: palette.edge };
	return {
		// Each curtain: its foot, its middle and the top of its rays.
		curtains: [[green, teal, blue], [mix(green, teal, 0.6), mix(teal, blue, 0.6), mix(blue, violet, 0.5)], [mix(teal, blue, 0.7), mix(blue, violet, 0.3), violet]] as [Rgb, Rgb, Rgb][],
		far, near,
		white: [255, 255, 255] as Rgb,
		gain: palette.light ? 0.9 : 0.82,
		blend: (palette.light ? 'source-over' : 'lighter') as GlobalCompositeOperation,
		rays: palette.light ? 0.1 : 0.2,
		topFade: palette.light ? 0.95 : 0.3,
		starGain: palette.light ? 0.85 : 1,
		edge: palette.light ? 0.88 : 0.55,
		edgeWidth: palette.light ? 1.3 : 1
	};
}
type Scene = ReturnType<typeof sceneOf>;

/** A curtain is drawn as thin columns of this picture: a sharp bright foot, and rays that fade upward. */
function curtainPicture([foot, middle, top]: [Rgb, Rgb, Rgb], rays: number): HTMLCanvasElement | null {
	const picture = document.createElement('canvas');
	picture.width = 1;
	picture.height = 256;
	const ctx = picture.getContext('2d');
	if (!ctx) return null;
	const fill = ctx.createLinearGradient(0, 0, 0, 256);
	fill.addColorStop(0, rgba(top, 0));
	fill.addColorStop(0.42, rgba(top, rays));
	fill.addColorStop(0.78, rgba(middle, 0.58));
	fill.addColorStop(0.92, rgba(foot, 1));
	fill.addColorStop(0.965, rgba(foot, 0.5));
	fill.addColorStop(1, rgba(foot, 0));
	ctx.fillStyle = fill;
	ctx.fillRect(0, 0, 1, 256);
	return picture;
}

/** The band is wider than the picture of a range by this much on each side, so the range can shift with the pointer. */
const rangePad = 60;

/** One range of mountains, each one drawn alone. The face toward the middle of the band is in the light. */
function rangePicture(peaks: AuroraPeak[], colours: RangeColours, key: number, width: number, height: number, density: number, scene: Scene): HTMLCanvasElement | null {
	const picture = document.createElement('canvas');
	picture.width = Math.max(1, Math.ceil((width + rangePad * 2) * density));
	picture.height = Math.max(1, Math.ceil(height * density));
	const ctx = picture.getContext('2d');
	if (!ctx) return null;
	ctx.scale(density, density);
	ctx.translate(rangePad, 0);
	const shaped = peaks.map((peak, index) => ({ ...peak, left: peak.height * (1.2 + 0.35 * auroraRandom(index, key)), right: peak.height * (1.2 + 0.35 * auroraRandom(index, key + 1)), jag: 0.4 + 0.6 * auroraRandom(index, key + 2) }));
	// The highest is drawn first, so a lower one stands in front of it.
	for (const peak of shaped.sort((one, other) => other.height - one.height)) {
		const top = height - peak.height, toRight = peak.x < width / 2, side = toRight ? 1 : -1;
		const left: [number, number] = [peak.x - peak.left, height], right: [number, number] = [peak.x + peak.right, height];
		const shoulderLeft: [number, number] = [peak.x - peak.left * 0.5, height - peak.height * (0.5 + 0.08 * peak.jag)];
		const shoulderRight: [number, number] = [peak.x + peak.right * 0.45, height - peak.height * (0.55 - 0.07 * peak.jag)];
		const outline = () => {
			ctx.beginPath();
			ctx.moveTo(...left);
			ctx.lineTo(...shoulderLeft);
			ctx.lineTo(peak.x, top);
			ctx.lineTo(...shoulderRight);
			ctx.lineTo(...right);
		};

		// The whole mountain, in shadow.
		const shade = ctx.createLinearGradient(0, top, 0, height);
		shade.addColorStop(0, rgba(colours.shade[0], 1));
		shade.addColorStop(1, rgba(colours.shade[1], 1));
		outline();
		ctx.closePath();
		ctx.fillStyle = shade;
		ctx.fill();

		// Its lit face: from the top down a broken ridge line, as snow under the light.
		const lit = ctx.createLinearGradient(0, top, 0, height);
		lit.addColorStop(0, rgba(colours.lit[0], 0.92));
		lit.addColorStop(1, rgba(colours.lit[1], 0.92));
		const steps = 6;
		ctx.beginPath();
		ctx.moveTo(peak.x, top);
		ctx.lineTo(...(toRight ? shoulderRight : shoulderLeft));
		ctx.lineTo(...(toRight ? right : left));
		ctx.lineTo(peak.x + side * peak.height * 0.3, height);
		for (let step = steps; step >= 1; step -= 1) {
			const part = step / steps, out = (step % 2 ? 1 : -0.3) * side * peak.height * 0.12 * part;
			ctx.lineTo(peak.x + side * peak.height * 0.22 * part + out, top + peak.height * part * 0.94);
		}
		ctx.closePath();
		ctx.fillStyle = lit;
		ctx.fill();

		// The edge is drawn last, so it runs over the lit face too.
		outline();
		ctx.strokeStyle = rgba(colours.line, scene.edge);
		ctx.lineWidth = scene.edgeWidth;
		ctx.lineJoin = 'round';
		ctx.stroke();
	}
	return picture;
}

type Shooting = { x: number; y: number; side: number; at: number };
type Wave = { x: number; at: number };

/**
 * Runs the night over a canvas in `host`. Returns null without a 2D canvas, so the sky alone stays.
 * The band spans the whole shell, so `column` names the element whose left edge the sky starts at:
 * the sidebar stays plain. Kode Stream and the console both name their content column `.main-content`.
 */
export function runAurora(host: HTMLElement, field: HTMLElement, { column = '.app-shell > .main-content' }: { column?: string } = {}) {
	if (typeof ResizeObserver === 'undefined' || typeof CanvasRenderingContext2D === 'undefined') return null;
	const canvas = document.createElement('canvas');
	canvas.className = 'aurora-canvas';
	const ctx = canvas.getContext('2d');
	const light = document.createElement('canvas');
	const lightCtx = light.getContext('2d');
	if (!ctx || !lightCtx) return null;
	host.appendChild(canvas);
	const still = reducedMotion();
	let scene = sceneOf(readPalette(field)), canvasColour = fallback.canvas;
	let width = 0, height = 0, density = 1;
	let stars: AuroraStar[] = [];
	let pictures: (HTMLCanvasElement | null)[] = [];
	let far: HTMLCanvasElement | null = null, near: HTMLCanvasElement | null = null;
	const shooting: Shooting[] = [], waves: Wave[] = [];
	// Where the pointer is over the band, where the light has followed it to, and how much it stirs the light.
	const pointer = { x: 0, y: 0, followX: 0, followY: 0, energy: 0, over: false };
	let frame = 0, last = 0, clock = 0, seen = true, stopped = false;

	const build = () => {
		const palette = readPalette(field);
		scene = sceneOf(palette);
		canvasColour = palette.canvas;
		pictures = scene.curtains.map((colours) => curtainPicture(colours, scene.rays));
		const peaks = auroraPeaks(width, height);
		far = rangePicture(peaks.large, scene.far, 20, width, height, density, scene);
		near = rangePicture(peaks.small, scene.near, 30, width, height, density, scene);
	};

	const drawLight = () => {
		lightCtx.globalCompositeOperation = 'source-over';
		lightCtx.globalAlpha = 1;
		lightCtx.clearRect(0, 0, light.width, light.height);
		lightCtx.globalCompositeOperation = scene.blend;
		const time = clock * drift;
		curtains.forEach((curtain, index) => {
			const picture = pictures[index];
			if (!picture) return;
			for (let column = -2; column < light.width + 2; column += 2) {
				const x = column / lightScale, along = x / 240;
				const sway = Math.sin(along * 0.8 + time * 0.5 + curtain.seed) * 0.07 + Math.sin(along * 2.1 - time * 0.8 + curtain.seed * 1.7) * 0.04 + (noise(along * 1.4 + curtain.seed * 3 + time * 0.15) - 0.5) * 0.1;
				let foot = height * (curtain.foot + sway);
				let reach = height * curtain.reach * (0.7 + 0.6 * noise(along * 1.1 + curtain.seed + time * 0.1));
				const ray = 0.35 + 0.65 * noise(along * 14 + curtain.seed * 9 + time * 0.6);
				let alpha = curtain.strength * ray * smooth(0.2, 0.7, noise(along * 0.45 - time * 0.06 + curtain.seed * 2.3));
				if (pointer.energy > 0.01) {
					const pull = pointerPull(x, pointer.followX, pointer.energy);
					foot += (pointer.followY - foot) * 0.22 * pull;
					reach *= 1 + 0.28 * pull;
					alpha = alpha * (1 + 0.85 * pull) + 0.08 * pull * ray;
				}
				for (const wave of waves) {
					const front = waveAt(x, wave.x, clock - wave.at);
					alpha += 0.45 * front * ray;
					foot -= 7 * front;
				}
				if (alpha < 0.01) continue;
				lightCtx.globalAlpha = Math.min(1, alpha);
				lightCtx.drawImage(picture, column, (foot - reach) * lightScale, 2, reach * 1.07 * lightScale);
			}
		});
		// The rays end before the top edge of the band, so no colour gathers along it.
		const fade = lightCtx.createLinearGradient(0, 0, 0, light.height * 0.34);
		fade.addColorStop(0, `rgba(0,0,0,${scene.topFade})`);
		fade.addColorStop(1, 'rgba(0,0,0,0)');
		lightCtx.globalCompositeOperation = 'destination-out';
		lightCtx.globalAlpha = 1;
		lightCtx.fillStyle = fade;
		lightCtx.fillRect(0, 0, light.width, light.height * 0.34);
	};

	const draw = () => {
		ctx.setTransform(density, 0, 0, density, 0, 0);
		ctx.clearRect(0, 0, width, height);
		const lean = pointer.energy > 0.01 ? pointer.followX / Math.max(1, width) - 0.5 : 0;
		const tints = [scene.white, mix(scene.white, scene.curtains[0][0], 0.3), mix(scene.white, scene.curtains[0][2], 0.3)];

		for (const star of stars) {
			const distance = (star.x - pointer.followX) ** 2 + (star.y - pointer.followY) ** 2;
			const lit = pointer.energy * Math.exp(-distance / 9000);
			const alpha = Math.min(1, (star.glow * (0.6 + 0.4 * Math.sin(clock * star.speed + star.phase)) + lit * 0.6) * scene.starGain);
			const size = star.size * (1 + lit * 0.7), x = star.x - lean * 3;
			ctx.fillStyle = rgba(tints[star.tint], alpha);
			ctx.beginPath();
			ctx.arc(x, star.y, size, 0, Math.PI * 2);
			ctx.fill();
			if (star.large) {
				const arm = size * 3.2;
				ctx.strokeStyle = rgba(tints[star.tint], alpha * 0.55);
				ctx.lineWidth = 0.6;
				ctx.beginPath();
				ctx.moveTo(x - arm, star.y);
				ctx.lineTo(x + arm, star.y);
				ctx.moveTo(x, star.y - arm);
				ctx.lineTo(x, star.y + arm);
				ctx.stroke();
			}
		}

		drawLight();
		ctx.globalCompositeOperation = scene.blend;
		ctx.globalAlpha = scene.gain;
		ctx.drawImage(light, 0, 0, width, height);
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'source-over';

		// A shooting star for each press: it runs down toward the middle of the band and fades.
		for (const star of shooting) {
			const age = clock - star.at, part = age / 0.75;
			if (part >= 1) continue;
			const headX = star.x + star.side * 290 * age, headY = star.y + 130 * age, tail = 75 * Math.min(1, part * 4), length = Math.hypot(290, 130);
			const tailX = headX - (star.side * 290 / length) * tail, tailY = headY - (130 / length) * tail, fade = 1 - part * part;
			const line = ctx.createLinearGradient(headX, headY, tailX, tailY);
			line.addColorStop(0, rgba(scene.white, fade));
			line.addColorStop(1, rgba(mix(scene.white, scene.curtains[0][0], 0.5), 0));
			ctx.strokeStyle = line;
			ctx.lineWidth = 1.6;
			ctx.lineCap = 'round';
			ctx.beginPath();
			ctx.moveTo(headX, headY);
			ctx.lineTo(tailX, tailY);
			ctx.stroke();
			ctx.fillStyle = rgba(scene.white, fade);
			ctx.beginPath();
			ctx.arc(headX, headY, 1.7, 0, Math.PI * 2);
			ctx.fill();
		}

		// The mountains, the far range first, and the snow that meets the page.
		if (far) ctx.drawImage(far, -rangePad - lean * 6, 0, width + rangePad * 2, height);
		if (near) ctx.drawImage(near, -rangePad - lean * 12, 0, width + rangePad * 2, height);
		const ground = ctx.createLinearGradient(0, height * 0.86, 0, height);
		ground.addColorStop(0, rgba(canvasColour, 0));
		ground.addColorStop(1, rgba(canvasColour, 0.8));
		ctx.fillStyle = ground;
		ctx.fillRect(0, height * 0.86, width, height * 0.14);
		canvas.dataset.shown = '';
	};

	const step = (seconds: number) => {
		clock += seconds;
		pointer.followX += (pointer.x - pointer.followX) * Math.min(1, seconds * 7);
		pointer.followY += (pointer.y - pointer.followY) * Math.min(1, seconds * 7);
		pointer.energy += ((pointer.over ? 0.45 : 0) - pointer.energy) * Math.min(1, seconds * 1.6);
		while (shooting.length && clock - shooting[0].at > 0.8) shooting.shift();
		while (waves.length && clock - waves[0].at > waveLife) waves.shift();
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
	const place = (event: PointerEvent): [number, number] | null => {
		const box = canvas.getBoundingClientRect();
		const x = event.clientX - box.left, y = event.clientY - box.top;
		return x < 0 || y < 0 || x > box.width || y > box.height ? null : [x, y];
	};
	const onPointer = (event: PointerEvent) => {
		const at = place(event);
		pointer.over = Boolean(at);
		if (!at) return;
		// A fast pointer stirs the light more than a slow one.
		const moved = Math.hypot(at[0] - pointer.x, at[1] - pointer.y);
		pointer.energy = Math.min(1, pointer.energy + Math.min(0.25, moved / 50));
		[pointer.x, pointer.y] = at;
	};
	const onLeave = () => {
		pointer.over = false;
	};
	const onPress = (event: PointerEvent) => {
		const at = place(event);
		if (!at || (event.target instanceof Element && event.target.closest(controls))) return;
		if (shooting.length < 4) shooting.push({ x: at[0], y: Math.min(at[1], height * 0.5), side: at[0] < width / 2 ? 1 : -1, at: clock });
		if (waves.length < 4) waves.push({ x: at[0], at: clock });
		[pointer.x, pointer.y] = at;
		pointer.over = true;
		pointer.energy = 1;
	};
	const resize = new ResizeObserver(() => {
		const main = document.querySelector(column);
		const inset = main ? Math.max(0, main.getBoundingClientRect().left - (field.offsetParent ?? field).getBoundingClientRect().left) : 0;
		field.style.left = `${Math.round(inset)}px`;
		width = host.clientWidth;
		height = host.clientHeight;
		density = Math.min(2, window.devicePixelRatio || 1);
		canvas.width = Math.max(1, Math.round(width * density));
		canvas.height = Math.max(1, Math.round(height * density));
		light.width = Math.max(1, Math.ceil(width * lightScale));
		light.height = Math.max(1, Math.ceil(height * lightScale));
		stars = auroraStars(width, height);
		build();
		// Reduced motion draws the night as it stands a few seconds in, and nothing moves after.
		if (still && !clock) clock = 12;
		draw();
	});
	const visible = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
		seen = entry.isIntersecting;
		if (seen) kick();
	});
	const onVisibility = () => {
		if (!document.hidden) kick();
	};
	// A theme or mode switch changes the custom properties, so the night takes the new colours.
	const theme = new MutationObserver(() => {
		build();
		draw();
	});
	resize.observe(host);
	const main = document.querySelector(column);
	if (main) resize.observe(main);
	visible?.observe(host);
	theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
	if (!still) {
		window.addEventListener('pointermove', onPointer, { passive: true });
		window.addEventListener('pointerdown', onPress, { passive: true });
		document.documentElement.addEventListener('mouseleave', onLeave);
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
		window.removeEventListener('pointerdown', onPress);
		document.documentElement.removeEventListener('mouseleave', onLeave);
		document.removeEventListener('visibilitychange', onVisibility);
		canvas.remove();
	};
}

/** Aurora variant: green and blue light over stars and snow mountains. */
export function AuroraBackdrop() {
	const field = useRef<HTMLDivElement>(null);
	const host = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!host.current || !field.current) return;
		return runAurora(host.current, field.current) ?? undefined;
	}, []);
	return (
		<div ref={field} className="aurora-field">
			<div ref={host} className="aurora-light" />
		</div>
	);
}
