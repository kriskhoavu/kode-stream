import { useEffect, useRef } from 'react';
import './lattice-backdrop.css';

/**
 * Lattice variant: a blueprint grid with a network of stars built along it.
 *
 * Every star rests on the grid, so every connector lies on a grid line or its
 * 45 degree diagonal. Stars twinkle, light runs along the connectors from star
 * to star, and the network answers the pointer: near stars lean to it and link
 * with it, a connector it crosses is plucked like a string, and a press sends
 * light out through the network from the nearest star.
 *
 * Grid and network share one offset, so they cannot drift apart.
 */

/*
 * Field the network is built in, then scaled to cover the band. The fades cover
 * what the band crops off its top and bottom.
 */
const fieldWidth = 1200;
const fieldHeight = 240;

/** Fine grid the walks step along, and the coarse grid whose nodes are junctions. */
const cell = 24;
const coarseCell = 96;

const walkCount = 12;
const minSteps = 4;
const maxSteps = 10;
const maxStepCells = 4;

/** Distance over which the field fades into its top and bottom edges. */
const edgeFade = 56;

/** Orthogonal and diagonal only: any other angle leaves the grid. */
const directions = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [-1, 1], [1, -1], [-1, -1]
] as const;

/*
 * Neon commits its 29 placements as a literal because they are readable as
 * one. A lattice cannot: its meaning is in the walk structure, which a flat
 * list of coordinates hides. So the field is generated from this seed instead,
 * and the geometric properties that make it a lattice are asserted in tests.
 */
const seed = 20260830;

/** Park-Miller LCG. Deterministic, and enough randomness for a decorative walk. */
function generator(from: number) {
  let state = from % 2147483647;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

export type LatticeEdge = { x1: number; y1: number; x2: number; y2: number; opacity: number };
export type LatticeNode = { x: number; y: number; junction: boolean; degree: number; r: number; opacity: number };
export type LatticeField = { edges: LatticeEdge[]; nodes: LatticeNode[] };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const snap = (value: number, limit: number) => clamp(Math.round(value / cell) * cell, 0, limit);

/** Fades a mark toward the field's top and bottom, so a crop never cuts hard. */
function edgeWeight(y: number) {
  return clamp(Math.min(y, fieldHeight - y) / edgeFade, 0.18, 1);
}

/**
 * Walk the grid, emitting an edge per step and a node at every turn.
 *
 * One walk starts in each vertical band, so coverage reaches the left nav, the
 * page title and the right edge instead of clumping. Walks vary in length: a
 * field of identically long runs reads as a pattern rather than a drawing.
 */
export function buildLattice(from = seed): LatticeField {
  const next = generator(from);
  const edges: LatticeEdge[] = [];
  const points = new Map<string, { x: number; y: number; degree: number; opacity: number }>();

  const touch = (x: number, y: number, along: number) => {
    const key = `${x},${y}`;
    // A walk fades along its length, so it trails off rather than stopping.
    const opacity = (1 - along * 0.55) * edgeWeight(y);
    const existing = points.get(key);
    if (existing) {
      existing.degree += 1;
      // Where walks cross, the brighter claim wins.
      existing.opacity = Math.max(existing.opacity, opacity);
    } else {
      points.set(key, { x, y, degree: 1, opacity });
    }
  };

  const band = fieldWidth / walkCount;
  for (let walk = 0; walk < walkCount; walk += 1) {
    let x = snap(walk * band + next() * band, fieldWidth);
    let y = snap(edgeFade + next() * (fieldHeight - edgeFade * 2), fieldHeight);
    const steps = minSteps + Math.floor(next() * (maxSteps - minSteps + 1));

    for (let step = 0; step < steps; step += 1) {
      const [dx, dy] = directions[Math.floor(next() * directions.length)];

      /*
       * Shorten the step to fit the field rather than clamping each axis on
       * its own: clamping one axis of a diagonal leaves an edge at an
       * arbitrary angle, which is exactly what puts the network off the grid.
       */
      let cells = 1 + Math.floor(next() * maxStepCells);
      if (dx > 0) cells = Math.min(cells, (fieldWidth - x) / cell);
      if (dx < 0) cells = Math.min(cells, x / cell);
      if (dy > 0) cells = Math.min(cells, (fieldHeight - y) / cell);
      if (dy < 0) cells = Math.min(cells, y / cell);
      // No room left in this direction; try another rather than emitting nothing.
      if (cells < 1) continue;

      const toX = x + dx * cells * cell;
      const toY = y + dy * cells * cell;
      const along = (step + 1) / steps;

      edges.push({
        x1: x, y1: y, x2: toX, y2: toY,
        opacity: (1 - along * 0.6) * edgeWeight((y + toY) / 2)
      });
      touch(x, y, along);
      touch(toX, toY, along);
      x = toX;
      y = toY;
    }
  }

  /*
   * Highlights land where the drawing is actually dense: a node three or more
   * edges meet, or one sitting on a coarse-grid intersection where the network
   * touches the blueprint's major rules. Both are structural. Marking arbitrary
   * grid coincidences alone gave three highlights across the whole field, most
   * of them where nothing was happening.
   */
  const nodes: LatticeNode[] = [...points.values()].map((point) => {
    const onCoarse = point.x % coarseCell === 0 && point.y % coarseCell === 0;
    const junction = point.degree >= 3 || onCoarse;
    return {
      x: point.x,
      y: point.y,
      degree: point.degree,
      junction,
      // Bigger where more edges converge, so weight follows the structure.
      r: junction ? 2.9 + Math.min(point.degree, 5) * 0.16 : 2.1,
      opacity: point.opacity
    };
  });

  return { edges, nodes };
}

/** A star at rest at `x`,`y` in the field, with its spring offset in band pixels. */
export type Star = LatticeNode & { phase: number; ox: number; oy: number; vx: number; vy: number; heat: number };
/** A connector between two stars. `bend` is how far its middle is off the straight line, in pixels. */
export type Link = { a: number; b: number; opacity: number; bend: number; speed: number };
export type Network = { stars: Star[]; links: Link[]; around: number[][] };
/** Light running along a link. A wave carries the stars it has lit, so it passes each one once. */
type Signal = { link: number; from: number; along: number; energy: number; hops: number; wave?: Set<number> };

/** How far the pointer reaches, in band pixels. */
export const reach = 150;
const maxSignals = 90;

/** The network of a field: one link per connected pair, and the links at each star. */
export function buildNetwork(field: LatticeField): Network {
  const index = new Map(field.nodes.map((node, at) => [`${node.x},${node.y}`, at]));
  const next = generator(seed + 1);
  const stars = field.nodes.map((node) => ({ ...node, phase: next() * Math.PI * 2, ox: 0, oy: 0, vx: 0, vy: 0, heat: 0 }));
  const links: Link[] = [];
  const around: number[][] = stars.map(() => []);
  const joined = new Map<string, Link>();
  for (const edge of field.edges) {
    const a = index.get(`${edge.x1},${edge.y1}`)!;
    const b = index.get(`${edge.x2},${edge.y2}`)!;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    const known = joined.get(key);
    if (known) {
      known.opacity = Math.max(known.opacity, edge.opacity);
      continue;
    }
    const link = { a, b, opacity: edge.opacity, bend: 0, speed: 0 };
    joined.set(key, link);
    around[a].push(links.length);
    around[b].push(links.length);
    links.push(link);
  }
  return { stars, links, around };
}

/** The pull of the pointer on a star: toward it, strongest halfway out, none at the pointer or past its reach. */
export function pullToward(px: number, py: number, x: number, y: number): [number, number] {
  const dx = px - x, dy = py - y;
  const distance = Math.hypot(dx, dy);
  if (distance >= reach || distance < 1) return [0, 0];
  const force = Math.sin((distance / reach) * Math.PI) * 420;
  return [(dx / distance) * force, (dy / distance) * force];
}

/** A star is on a spring to its place on the grid. */
export function stepStar(star: Star, seconds: number, [fx, fy]: readonly [number, number] = [0, 0]) {
  star.vx += (fx - star.ox * 30 - star.vx * 5) * seconds;
  star.vy += (fy - star.oy * 30 - star.vy * 5) * seconds;
  star.ox += star.vx * seconds;
  star.oy += star.vy * seconds;
  star.heat *= Math.exp(-1.6 * seconds);
}

/** A plucked link swings about its straight line until it settles. */
export function stepLink(link: Link, seconds: number) {
  link.speed += (-link.bend * 420 - link.speed * 3.4) * seconds;
  link.bend = clamp(link.bend + link.speed * seconds, -16, 16);
}

type Point = { x: number; y: number };

/** Which way a move from `p` to `q` crosses the line from `a` to `b`: 1, -1, or 0 when it does not cross. */
export function crossing(p: Point, q: Point, a: Point, b: Point): number {
  const side = (o: Point, u: Point, v: Point) => (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x);
  const before = side(a, b, p), after = side(a, b, q);
  if (before * after >= 0 || side(p, q, a) * side(p, q, b) >= 0) return 0;
  return after > 0 ? 1 : -1;
}

/** Real stars flicker without a beat: three waves that never line up. 0.6 to 1. */
export function twinkle(time: number, phase: number): number {
  const wave = Math.sin(time * 1.1 + phase) * 0.5 + Math.sin(time * 2.7 + phase * 3.1) * 0.3 + Math.sin(time * 6.1 + phase * 5.3) * 0.2;
  return 0.8 + wave * 0.2;
}

type Rgb = [number, number, number];
type Palette = { ink: Rgb; core: Rgb; light: boolean };
type Sprites = { glow: HTMLCanvasElement; flare: HTMLCanvasElement };

const rgba = ([r, g, b]: Rgb, alpha: number) => `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;

/** The colours, from the stylesheet's custom properties, so each mode gives its own. */
function readPalette(host: HTMLElement): Palette {
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const probe = document.createElement('span');
  probe.style.display = 'none';
  host.appendChild(probe);
  const read = (name: string): Rgb => {
    probe.style.color = `var(${name})`;
    if (!pixel) return [128, 128, 128];
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(probe).color;
    pixel.fillRect(0, 0, 1, 1);
    const data = pixel.getImageData(0, 0, 1, 1).data;
    return [data[0], data[1], data[2]];
  };
  const palette = { ink: read('--lattice-ink'), core: read('--lattice-core'), light: document.documentElement.dataset.theme !== 'dark' };
  probe.remove();
  return palette;
}

const spriteSize = 128;

/** The halo and the lens flare are painted once per palette and then stamped, which costs far less than a gradient per star. */
function paintSprites({ ink }: Palette): Sprites {
  const make = (paint: (ctx: CanvasRenderingContext2D, middle: number) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = spriteSize;
    const ctx = canvas.getContext('2d');
    if (ctx) paint(ctx, spriteSize / 2);
    return canvas;
  };
  const glow = make((ctx, middle) => {
    const halo = ctx.createRadialGradient(middle, middle, 0, middle, middle, middle);
    halo.addColorStop(0, rgba(ink, 0.9));
    halo.addColorStop(0.12, rgba(ink, 0.42));
    halo.addColorStop(0.35, rgba(ink, 0.12));
    halo.addColorStop(1, rgba(ink, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, spriteSize, spriteSize);
  });
  const flare = make((ctx, middle) => {
    for (const [angle, length] of [[0, 1], [Math.PI / 2, 1], [Math.PI / 4, 0.42], [-Math.PI / 4, 0.42]]) {
      const half = middle * length;
      ctx.save();
      ctx.translate(middle, middle);
      ctx.rotate(angle);
      const ray = ctx.createLinearGradient(-half, 0, half, 0);
      ray.addColorStop(0, rgba(ink, 0));
      ray.addColorStop(0.5, rgba(ink, 1));
      ray.addColorStop(1, rgba(ink, 0));
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(-half, 0);
      ctx.lineTo(0, -1.8);
      ctx.lineTo(half, 0);
      ctx.lineTo(0, 1.8);
      ctx.fill();
      ctx.restore();
    }
  });
  return { glow, flare };
}

/** What a press on the band is for when it lands on one of these: the control, not the network. */
const controls = 'a, button, input, select, textarea, label, [role="button"], [role="menu"], [role="listbox"], [role="dialog"]';

/** Draws the lattice into `host` until the returned function is called. Null without a 2D canvas. */
export function runLattice(host: HTMLElement) {
  if (typeof ResizeObserver === 'undefined' || typeof CanvasRenderingContext2D === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'lattice-canvas';
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  host.appendChild(canvas);
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { stars, links, around } = buildNetwork(buildLattice());
  const junctions = stars.flatMap((star, index) => (star.junction && around[index].length ? [index] : []));
  const random = generator(seed + 2);
  let palette = readPalette(host);
  let sprites = paintSprites(palette);
  let width = 0, height = 0, density = 1, scale = 1;
  let signals: Signal[] = [];
  let pointer: Point | null = null;
  let hand: Point = { x: 0, y: 0 };
  let presence = 0, nextSignal = 0.6;
  let frame = 0, last = 0, clock = 0, seen = true, stopped = false;

  // The whole drawing sways a little; it never travels, so it never has to jump back.
  const origin = (): Point => ({
    x: (width - fieldWidth * scale) / 2 + Math.sin(clock * 0.07) * 14,
    y: (height - fieldHeight * scale) / 2 + Math.sin(clock * 0.09) * 5
  });
  const place = (star: Star, from = origin()): Point => ({ x: from.x + star.x * scale + star.ox, y: from.y + star.y * scale + star.oy });

  /** Sends light from a star along its links. An idle signal takes one of them, a wave takes all it has not lit. */
  const send = (from: number, energy: number, hops: number, wave?: Set<number>, cameBy = -1) => {
    let ways = around[from].filter((link) => link !== cameBy);
    if (wave) ways = ways.filter((link) => !wave.has(links[link].a === from ? links[link].b : links[link].a));
    else if (ways.length) ways = [ways[Math.floor(random() * ways.length) % ways.length]];
    for (const link of ways) if (signals.length < maxSignals) signals.push({ link, from, along: 0, energy, hops, wave });
  };

  const step = (seconds: number) => {
    clock += seconds;
    presence += ((pointer ? 1 : 0) - presence) * Math.min(1, seconds * 7);
    const from = origin();
    for (const star of stars) {
      const at = place(star, from);
      stepStar(star, seconds, pointer ? pullToward(pointer.x, pointer.y, at.x, at.y) : undefined);
    }
    for (const link of links) stepLink(link, seconds);
    nextSignal -= seconds;
    if (nextSignal <= 0 && junctions.length) {
      nextSignal = 0.5 + random() * 0.9;
      send(junctions[Math.floor(random() * junctions.length) % junctions.length], 0.65, 4);
    }
    const running = signals;
    signals = [];
    for (const signal of running) {
      const { a, b } = links[signal.link];
      const length = Math.hypot(stars[a].x - stars[b].x, stars[a].y - stars[b].y) * scale;
      signal.along += ((signal.wave ? 420 : 130) * seconds) / Math.max(1, length);
      if (signal.along < 1) {
        signals.push(signal);
        continue;
      }
      const to = signal.from === a ? b : a;
      if (signal.wave?.has(to)) continue;
      signal.wave?.add(to);
      stars[to].heat = Math.max(stars[to].heat, signal.energy);
      if (signal.hops > 1) send(to, signal.energy * 0.86, signal.hops - 1, signal.wave, signal.link);
    }
  };

  const draw = () => {
    const { ink, core, light } = palette;
    const from = origin();
    const at = stars.map((star) => place(star, from));
    // 1 beside the pointer, 0 past its reach.
    const near = at.map(({ x, y }) => clamp(1 - Math.hypot(hand.x - x, hand.y - y) / reach, 0, 1) * presence);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';

    for (const [size, alpha] of [[cell, 0.07], [coarseCell, 0.12]]) {
      const gap = size * scale;
      ctx.beginPath();
      for (let x = ((from.x % gap) + gap) % gap; x < width; x += gap) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
      for (let y = ((from.y % gap) + gap) % gap; y < height; y += gap) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
      ctx.strokeStyle = rgba(ink, alpha);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (!light) ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    // The point a link's curve bends around, off its middle by twice the bend.
    const controlOf = (link: Link): Point => {
      const a = at[link.a], b = at[link.b];
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * link.bend * 2, y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * link.bend * 2 };
    };
    for (const link of links) {
      const a = at[link.a], b = at[link.b], mid = controlOf(link);
      // Lit by its two stars: bright where it leaves each one, fainter between them.
      const lit = (index: number) => link.opacity * 0.62 + near[index] * 0.4 + stars[index].heat * 0.35;
      const line = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      line.addColorStop(0, rgba(ink, lit(link.a)));
      line.addColorStop(0.5, rgba(ink, (lit(link.a) + lit(link.b)) * 0.25 + Math.abs(link.bend) * 0.03));
      line.addColorStop(1, rgba(ink, lit(link.b)));
      ctx.strokeStyle = line;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mid.x, mid.y, b.x, b.y);
      ctx.stroke();
    }

    const stamp = (sprite: HTMLCanvasElement, { x, y }: Point, radius: number, alpha: number) => {
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = 1;
    };

    // The pointer joins the network: a thread to each of the stars nearest to it.
    if (presence > 0.02) {
      const nearest = near.map((value, index) => ({ value, index })).filter(({ value }) => value > 0).sort((a, b) => b.value - a.value).slice(0, 5);
      for (const { value, index } of nearest) {
        const thread = ctx.createLinearGradient(hand.x, hand.y, at[index].x, at[index].y);
        thread.addColorStop(0, rgba(ink, value * 0.25));
        thread.addColorStop(1, rgba(ink, value * 0.8));
        ctx.strokeStyle = thread;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hand.x, hand.y);
        ctx.lineTo(at[index].x, at[index].y);
        ctx.stroke();
      }
      stamp(sprites.glow, hand, 46, presence * 0.3);
    }

    for (const signal of signals) {
      const link = links[signal.link];
      const start = at[signal.from], end = at[signal.from === link.a ? link.b : link.a], mid = controlOf(link);
      const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
      // A short tail: the same light, a little earlier.
      for (let back = 0; back < 14; back += 1) {
        const t = signal.along - (back * 1.8) / length;
        if (t < 0) break;
        const u = 1 - t;
        const spot = { x: u * u * start.x + 2 * u * t * mid.x + t * t * end.x, y: u * u * start.y + 2 * u * t * mid.y + t * t * end.y };
        stamp(sprites.glow, spot, 9 - back * 0.5, signal.energy * 0.6 * (1 - back / 14));
      }
    }

    stars.forEach((star, index) => {
      const life = still ? 0.9 : twinkle(clock, star.phase);
      const lift = Math.min(1, near[index] * 0.8 + star.heat);
      const bright = Math.min(1, star.opacity * life + lift * 0.6);
      const r = star.r * Math.sqrt(scale) * (star.junction ? 0.88 : 0.64) * (1 + lift * 0.35);
      stamp(sprites.glow, at[index], r * (star.junction ? 7.5 : 5) * (0.85 + life * 0.15 + lift * 0.3), bright * (light ? 0.75 : 0.9));
      if (star.junction || lift > 0.25) stamp(sprites.flare, at[index], r * (star.junction ? 6 : 3.5) * (0.6 + life * 0.4 + lift * 0.7), bright * (star.junction ? 0.85 : lift));
      ctx.fillStyle = rgba(star.junction || lift > 0.4 ? core : ink, 0.35 + bright * 0.65);
      ctx.beginPath();
      ctx.arc(at[index].x, at[index].y, r, 0, Math.PI * 2);
      ctx.fill();
    });
    canvas.dataset.shown = '';
  };

  const tick = (ms: number) => {
    frame = 0;
    if (stopped) return;
    const seconds = last ? Math.min(0.033, (ms - last) / 1000) : 0;
    last = ms;
    step(seconds);
    draw();
    if (seen && !document.hidden) frame = requestAnimationFrame(tick);
    else last = 0;
  };
  const kick = () => {
    if (!stopped && !still && !frame) frame = requestAnimationFrame(tick);
  };
  // The band takes no pointer events, so the window reports where the pointer is over it.
  const over = (event: PointerEvent): Point | null => {
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    return x < 0 || y < 0 || x > box.width || y > box.height ? null : { x, y };
  };
  const onMove = (event: PointerEvent) => {
    const next = over(event);
    if (next && pointer) {
      const from = origin();
      const pace = Math.hypot(next.x - pointer.x, next.y - pointer.y);
      for (const link of links) {
        const way = crossing(pointer, next, place(stars[link.a], from), place(stars[link.b], from));
        if (way) link.speed += way * Math.min(170, 50 + pace * 5);
      }
    }
    pointer = next;
    if (next) hand = next;
  };
  const onLeave = () => {
    pointer = null;
  };
  const onPress = (event: PointerEvent) => {
    const spot = over(event);
    if (!spot || (event.target instanceof Element && event.target.closest(controls))) return;
    const from = origin();
    let nearest = 0, best = Infinity;
    stars.forEach((star, index) => {
      const at = place(star, from);
      const distance = Math.hypot(at.x - spot.x, at.y - spot.y);
      if (distance < best) { best = distance; nearest = index; }
      // The press itself knocks the stars around it outward.
      if (distance < reach && distance > 1) {
        const knock = (1 - distance / reach) * 130;
        star.vx += ((at.x - spot.x) / distance) * knock;
        star.vy += ((at.y - spot.y) / distance) * knock;
      }
    });
    stars[nearest].heat = 1;
    send(nearest, 1, 9, new Set([nearest]));
  };
  const resize = new ResizeObserver(() => {
    width = host.clientWidth;
    height = host.clientHeight;
    density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * density));
    canvas.height = Math.max(1, Math.round(height * density));
    scale = Math.max(width / fieldWidth, height / fieldHeight);
    draw();
  });
  const visible = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    if (seen) kick();
  });
  const onVisibility = () => {
    if (!document.hidden) kick();
  };
  // A mode switch changes the custom properties, so the network takes the new colours.
  const theme = new MutationObserver(() => {
    palette = readPalette(host);
    sprites = paintSprites(palette);
    draw();
  });
  resize.observe(host);
  visible?.observe(host);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  if (!still) {
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onPress, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
  }
  kick();
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    visible?.disconnect();
    theme.disconnect();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onPress);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.remove();
  };
}

export function LatticeBackdrop() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => (host.current ? runLattice(host.current) ?? undefined : undefined), []);
  return (
    <>
      <div ref={host} className="lattice-field" />
      <div className="lattice-sweep" />
    </>
  );
}
