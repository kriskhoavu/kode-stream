import { describe, expect, it } from 'vitest';
import { readPhases } from './planPhases';

const plan = `# Implementation Plan

## Delegation

| Wave | Phases (in order) | Depends on | Agent |
|------|-------------------|------------|-------|
| 1    | B1 → B2           | —          | implementer |
| 2    | F1                | wave 1     | implementer |

## Backend Phases

### Phase B1: Map projection
- [x] One
- [x] Two

### Phase B2: Page cap
- [x] One
- [ ] Two

#### Notes
- [ ] Still B2

## Frontend Phases

### Phase F1: Box split
- [ ] One

### Phase P1: Benchmark
Prose only.

## Post-Implementation Checklist
- [ ] Not a phase
`;

describe('readPhases', () => {
	it('reads each phase, its wave and its checkboxes up to the next heading of its level', () => {
		expect(readPhases(plan)).toEqual([
			{ id: 'B1', title: 'Map projection', wave: 1, done: 2, total: 2, status: 'done', items: [{ text: 'One', done: true }, { text: 'Two', done: true }] },
			{ id: 'B2', title: 'Page cap', wave: 1, done: 1, total: 3, status: 'in_progress', items: [{ text: 'One', done: true }, { text: 'Two', done: false }, { text: 'Still B2', done: false }] },
			{ id: 'F1', title: 'Box split', wave: 2, done: 0, total: 1, status: 'pending', items: [{ text: 'One', done: false }] },
			{ id: 'P1', title: 'Benchmark', wave: undefined, done: 0, total: 0, status: 'no_checklist', items: [] },
		]);
	});

	it('reads no phases from a plan without phase headings', () => {
		expect(readPhases('# Plan\n\n- [ ] A task')).toEqual([]);
	});
});
