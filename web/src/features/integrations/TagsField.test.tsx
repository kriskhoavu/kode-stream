import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TagsField } from './TagsField';

afterEach(cleanup);

function setup(values: string[]) {
	const onChange = vi.fn();
	render(<TagsField label="Ready statuses" addLabel="Add a status" placeholder="Add a status, then Enter" values={values} onChange={onChange} />);
	return { onChange, field: screen.getByRole('textbox', { name: 'Add a status' }) };
}

describe('TagsField', () => {
	it('adds a tag on Enter and empties the field', () => {
		const { onChange, field } = setup(['Ready']);
		fireEvent.change(field, { target: { value: ' Ready for dev ' } });
		fireEvent.keyDown(field, { key: 'Enter' });
		expect(onChange).toHaveBeenCalledWith(['Ready', 'Ready for dev']);
		expect(field).toHaveValue('');
	});

	it('adds no tag twice, whatever its case, and no empty tag', () => {
		const { onChange, field } = setup(['Ready']);
		fireEvent.change(field, { target: { value: 'READY' } });
		fireEvent.keyDown(field, { key: 'Enter' });
		fireEvent.keyDown(field, { key: 'Enter' });
		expect(onChange).not.toHaveBeenCalled();
	});

	it('removes the last tag on Backspace in an empty field only', () => {
		const { onChange, field } = setup(['Ready', 'Next']);
		fireEvent.change(field, { target: { value: 'x' } });
		fireEvent.keyDown(field, { key: 'Backspace' });
		expect(onChange).not.toHaveBeenCalled();
		fireEvent.change(field, { target: { value: '' } });
		fireEvent.keyDown(field, { key: 'Backspace' });
		expect(onChange).toHaveBeenCalledWith(['Ready']);
	});

	it('ignores a Backspace that a person holds, so the tags do not all go', () => {
		const { onChange, field } = setup(['Ready', 'Next']);
		fireEvent.keyDown(field, { key: 'Backspace', repeat: true });
		expect(onChange).not.toHaveBeenCalled();
	});

	it('leaves Enter to the input method while a person composes', () => {
		const { onChange, field } = setup(['Ready']);
		fireEvent.change(field, { target: { value: 'じゅんび' } });
		fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
		expect(onChange).not.toHaveBeenCalled();
		expect(field).toHaveValue('じゅんび');
	});

	it('moves the focus to the field when a tag is removed, because its button goes with it', () => {
		setup(['Ready', 'Next']);
		const button = screen.getByRole('button', { name: 'Remove Ready' });
		button.focus();
		fireEvent.click(button);
		expect(screen.getByRole('textbox', { name: 'Add a status' })).toHaveFocus();
	});

	it('gives each tag a button with its name, and names the group', () => {
		const { onChange } = setup(['Ready', 'Next']);
		expect(screen.getByRole('group', { name: 'Ready statuses' })).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Remove Ready' }));
		expect(onChange).toHaveBeenCalledWith(['Next']);
	});

	it('keeps what a person typed when the field loses the focus', () => {
		const { onChange, field } = setup([]);
		fireEvent.change(field, { target: { value: 'Ready' } });
		fireEvent.blur(field);
		expect(onChange).toHaveBeenCalledWith(['Ready']);
	});
});
