import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LatticeBackdrop, buildLattice, buildNetwork, crossing, pullToward, reach, stepLink, stepStar, twinkle } from './LatticeBackdrop';

afterEach(cleanup);

describe('LatticeBackdrop', () => {
  it('renders the field and the sweep, and no canvas where the browser has none', () => {
    const { container } = render(<LatticeBackdrop />);

    expect(container.querySelector('.lattice-field')).toBeTruthy();
    expect(container.querySelector('.lattice-sweep')).toBeTruthy();
    expect(container.querySelector('canvas')).toBeNull();
  });

  it('places every node on the fine grid', () => {
    for (const node of buildLattice().nodes) {
      expect(node.x % 24).toBe(0);
      expect(node.y % 24).toBe(0);
    }
  });

  it('draws every edge orthogonally or at exactly 45 degrees', () => {
    for (const edge of buildLattice().edges) {
      const dx = Math.abs(edge.x2 - edge.x1);
      const dy = Math.abs(edge.y2 - edge.y1);
      expect(dx === 0 || dy === 0 || dx === dy).toBe(true);
    }
  });

  it('emits no zero-length edge, even where a walk clamps against the field edge', () => {
    for (const edge of buildLattice().edges) {
      expect(edge.x1 !== edge.x2 || edge.y1 !== edge.y2).toBe(true);
    }
  });

  it('builds the same field twice, so a new mount never reshuffles it', () => {
    expect(buildLattice()).toEqual(buildLattice());
    expect(buildNetwork(buildLattice())).toEqual(buildNetwork(buildLattice()));
  });

  it('highlights nodes where edges converge, or coarse-grid landmarks', () => {
    const { nodes } = buildLattice();
    const junctions = nodes.filter((node) => node.junction);

    expect(junctions.length).toBeGreaterThan(5);
    for (const node of junctions) {
      const onCoarse = node.x % 96 === 0 && node.y % 96 === 0;
      expect(node.degree >= 3 || onCoarse).toBe(true);
    }
    expect(junctions.some((node) => node.degree >= 3)).toBe(true);
  });

  it('sizes a highlight by how many edges meet on it', () => {
    const { nodes } = buildLattice();
    const plain = nodes.filter((n) => !n.junction);
    const junctions = nodes.filter((n) => n.junction);

    expect(Math.max(...plain.map((n) => n.r))).toBeLessThan(Math.min(...junctions.map((n) => n.r)));
  });

  it('joins two stars once, and lists each link at both of its stars', () => {
    const { stars, links, around } = buildNetwork(buildLattice());
    const pairs = links.map(({ a, b }) => [a, b].sort((x, y) => x - y).join('-'));

    expect(new Set(pairs).size).toBe(links.length);
    expect(stars.length).toBeGreaterThan(20);
    links.forEach(({ a, b }, index) => {
      expect(around[a]).toContain(index);
      expect(around[b]).toContain(index);
    });
  });

  it('pulls a star toward the pointer, within its reach only', () => {
    expect(pullToward(100, 50, 60, 50)[0]).toBeGreaterThan(0);
    expect(pullToward(100, 50, 140, 50)[0]).toBeLessThan(0);
    expect(pullToward(100, 50, 100 + reach, 50)).toEqual([0, 0]);
    expect(pullToward(100, 50, 100, 50)).toEqual([0, 0]);
  });

  it('lets a pulled star lean and then settle back on the grid', () => {
    const [star] = buildNetwork(buildLattice()).stars;
    for (let index = 0; index < 60; index += 1) stepStar(star, 0.016, [420, 0]);
    expect(star.ox).toBeGreaterThan(5);
    expect(star.ox).toBeLessThan(30);
    for (let index = 0; index < 400; index += 1) stepStar(star, 0.016);
    expect(Math.abs(star.ox)).toBeLessThan(0.1);
  });

  it('swings a plucked link to both sides and lets it settle, even at the longest frame', () => {
    const [link] = buildNetwork(buildLattice()).links;
    link.speed = 170;
    const bends: number[] = [];
    for (let index = 0; index < 200; index += 1) {
      stepLink(link, 0.033);
      bends.push(link.bend);
    }
    expect(Math.max(...bends)).toBeGreaterThan(2);
    expect(Math.min(...bends)).toBeLessThan(-1);
    expect(Math.abs(link.bend)).toBeLessThan(0.1);
  });

  it('plucks a link only when the pointer crosses it, in the direction of the move', () => {
    const a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
    expect(crossing({ x: 50, y: -10 }, { x: 50, y: 10 }, a, b)).toBe(1);
    expect(crossing({ x: 50, y: 10 }, { x: 50, y: -10 }, a, b)).toBe(-1);
    expect(crossing({ x: 150, y: -10 }, { x: 150, y: 10 }, a, b)).toBe(0);
    expect(crossing({ x: 50, y: 5 }, { x: 50, y: 10 }, a, b)).toBe(0);
  });

  it('twinkles within bounds', () => {
    for (let time = 0; time < 60; time += 0.37) {
      expect(twinkle(time, 1.3)).toBeGreaterThanOrEqual(0.6);
      expect(twinkle(time, 1.3)).toBeLessThanOrEqual(1);
    }
  });

  it('spreads walks across the field rather than clumping', () => {
    const xs = buildLattice().nodes.map((node) => node.x);
    expect(Math.min(...xs)).toBeLessThan(200);
    expect(Math.max(...xs)).toBeGreaterThan(1000);
  });

  // `slice` crops the field, so marks near its edges must already be faint.
  it('fades marks toward the top and bottom of the field', () => {
    const { nodes } = buildLattice();
    const edgeBand = nodes.filter((n) => Math.min(n.y, 240 - n.y) <= 24);
    const middle = nodes.filter((n) => Math.min(n.y, 240 - n.y) >= 96);

    expect(edgeBand.length).toBeGreaterThan(0);
    expect(middle.length).toBeGreaterThan(0);
    expect(Math.max(...edgeBand.map((n) => n.opacity)))
      .toBeLessThan(Math.max(...middle.map((n) => n.opacity)));
  });

  it('keeps every mark within a usable opacity range', () => {
    const { edges, nodes } = buildLattice();
    for (const mark of [...edges, ...nodes]) {
      expect(mark.opacity).toBeGreaterThan(0);
      expect(mark.opacity).toBeLessThanOrEqual(1);
    }
  });

  it('varies walk length, so the field does not read as a repeated pattern', () => {
    // Walks are the only source of edges, so walk counts show up as edge opacities.
    const opacities = new Set(buildLattice().edges.map((e) => e.opacity.toFixed(3)));
    expect(opacities.size).toBeGreaterThan(20);
  });

  it('reshapes the field for a different seed', () => {
    expect(buildLattice(1).edges).not.toEqual(buildLattice(2).edges);
  });
});
