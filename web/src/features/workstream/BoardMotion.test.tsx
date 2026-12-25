import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardMotion } from './BoardMotion';

function Board({ signature, column }: { signature: string; column: 'draft' | 'in_progress' }) {
	const card = <article key="task:1" className="plan-card" data-card-key="task:1" data-card-kind="plan">PM-1</article>;
	return (
		<BoardMotion className="workstream-board" signature={signature}>
			<div data-status="draft">{column === 'draft' && card}</div>
			<div data-status="in_progress">{column === 'in_progress' && card}</div>
		</BoardMotion>
	);
}

describe('BoardMotion', () => {
	afterEach(() => { delete (HTMLElement.prototype as Partial<HTMLElement>).animate; });

	it('reads the board only when its signature changes, and clears its copies when it leaves', () => {
		const animate = vi.fn(() => ({ finished: new Promise<void>(() => undefined) }));
		HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
		const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
		const view = render(<Board signature="task:1:draft" column="draft" />);
		rect.mockClear();
		view.rerender(<Board signature="task:1:draft" column="draft" />);
		expect(rect).not.toHaveBeenCalled();
		// The card's column changes, and with it its place: jsdom gives every element the same box, so the test moves one.
		rect.mockImplementation(function (this: HTMLElement) {
			const left = this.closest('[data-status="in_progress"]') ? 200 : 0;
			return { left, top: 0, width: 180, height: 100, right: left + 180, bottom: 100, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
		});
		view.rerender(<Board signature="task:1:in_progress" column="in_progress" />);
		expect(document.body.querySelector('.card-flight')).toHaveTextContent('PM-1');
		view.unmount();
		expect(document.body.querySelector('.card-flight')).toBeNull();
		rect.mockRestore();
	});
});
