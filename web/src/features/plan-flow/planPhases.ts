// The file a plan lists its phases in, as the feature-planning skill writes it.
export const implementationPlanFile = 'implementation-plan.md';

export type PhaseStatus = 'done' | 'in_progress' | 'pending' | 'no_checklist';

export interface PlanPhase {
	id: string;
	title: string;
	/** The wave the Delegation table puts the phase in, when it has one. */
	wave?: number;
	done: number;
	total: number;
	status: PhaseStatus;
	/** The phase's checkboxes, in the plan's order. */
	items: PhaseItem[];
}

export interface PhaseItem {
	text: string;
	done: boolean;
}

const phaseHeading = /^(#{2,4})\s+Phase\s+([A-Za-z0-9.-]+)\s*[:—–-]\s*(.+?)\s*$/;
const heading = /^(#{1,6})\s/;
const checkbox = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/;

// readPhases reads every "Phase <id>: <title>" heading and counts the checkboxes under it, up to the next heading of
// the same or a higher level. A phase with no checkbox has no status to read, so it says so instead of pending.
export function readPhases(markdown: string): PlanPhase[] {
	const phases: PlanPhase[] = [];
	let current: { phase: PlanPhase; level: number } | undefined;
	for (const line of markdown.split(/\r?\n/)) {
		const found = phaseHeading.exec(line);
		if (found) {
			current = { phase: { id: found[2], title: found[3], done: 0, total: 0, status: 'no_checklist', items: [] }, level: found[1].length };
			phases.push(current.phase);
			continue;
		}
		const other = heading.exec(line);
		if (other && current && other[1].length <= current.level) current = undefined;
		const box = current && checkbox.exec(line);
		if (current && box) {
			const done = box[1] !== ' ';
			current.phase.total += 1;
			if (done) current.phase.done += 1;
			current.phase.items.push({ text: box[2].trim(), done });
		}
	}
	const waves = readWaves(markdown);
	return phases.map((phase) => ({ ...phase, wave: waves.get(phase.id), status: statusOf(phase) }));
}

function statusOf({ done, total }: PlanPhase): PhaseStatus {
	if (total === 0) return 'no_checklist';
	if (done === total) return 'done';
	return done > 0 ? 'in_progress' : 'pending';
}

// readWaves reads the Delegation table: a row whose first cell is a number lists the phases of that wave.
function readWaves(markdown: string): Map<string, number> {
	const waves = new Map<string, number>();
	for (const line of markdown.split(/\r?\n/)) {
		const cells = line.split('|').map((cell) => cell.trim());
		if (cells.length < 4 || !/^\d+$/.test(cells[1])) continue;
		for (const id of cells[2].split(/→|->|,|\s+/).map((part) => part.trim()).filter(Boolean)) {
			if (/^[A-Za-z]*\d+[A-Za-z0-9.]*$/.test(id) && !waves.has(id)) waves.set(id, Number(cells[1]));
		}
	}
	return waves;
}
