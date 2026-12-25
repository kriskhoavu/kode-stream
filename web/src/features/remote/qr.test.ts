import { describe, expect, it } from 'vitest';
import { qrMatrix, qrMaxBytes, qrPath } from './qr';

function finder(modules: boolean[][], left: number, top: number): string {
  return Array.from({ length: 7 }, (_, y) => Array.from({ length: 7 }, (_, x) => (modules[top + y][left + x] ? '#' : '.')).join('')).join('\n');
}

const finderPattern = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'].join('\n');

describe('qrMatrix', () => {
  it('draws a square with the three finder patterns', () => {
    const modules = qrMatrix('https://machine.example.ts.net/#pair=' + 'a'.repeat(43));
    const size = modules.length;
    expect(modules.every((row) => row.length === size)).toBe(true);
    expect((size - 17) % 4).toBe(0);
    expect(finder(modules, 0, 0)).toBe(finderPattern);
    expect(finder(modules, size - 7, 0)).toBe(finderPattern);
    expect(finder(modules, 0, size - 7)).toBe(finderPattern);
    // The module beside the lower left finder is always dark.
    expect(modules[size - 8][8]).toBe(true);
  });

  it('draws the known code of a short text', () => {
    // Version 1, level M: the format bits name the level and the mask, with their own error correction.
    const modules = qrMatrix('KS');
    expect(modules.length).toBe(21);
    let format = 0;
    const bits = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    bits.forEach(([x, y], i) => { if (modules[y][x]) format |= 1 << i; });
    const data = (format ^ 0x5412) >>> 10;
    expect(data >>> 3).toBe(0);
    let remainder = data;
    for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    expect((format ^ 0x5412) & 0x3ff).toBe(remainder & 0x3ff);
  });

  it('grows with the text and refuses a text that does not fit', () => {
    expect(qrMatrix('a'.repeat(14)).length).toBe(21);
    expect(qrMatrix('a'.repeat(15)).length).toBe(25);
    expect(qrMatrix('a'.repeat(qrMaxBytes)).length).toBe(53);
    expect(() => qrMatrix('a'.repeat(qrMaxBytes + 1))).toThrow(/too long/);
  });

  it('gives the same code for the same text', () => {
    expect(qrMatrix('same')).toEqual(qrMatrix('same'));
  });
});

describe('qrPath', () => {
  it('keeps a quiet zone of four modules around the code', () => {
    const modules = qrMatrix('KS');
    const drawing = qrPath(modules);
    expect(drawing.size).toBe(29);
    expect(drawing.path.startsWith('M4,4h1v1h-1z')).toBe(true);
  });
});
