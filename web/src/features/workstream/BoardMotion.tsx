import { Component, createRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { clearFlights, readBoard, settleBoard } from './cardMotion';
import type { BoardSnapshot } from './cardMotion';

interface Props {
	// Which card is where, as text. The board is read only when this changes, so a render that moves nothing costs nothing.
	signature: string;
	// The card a person is dragging: its drop is not replayed as a flight.
	still?: string;
	className: string;
	style?: CSSProperties;
	busy?: boolean;
	children: ReactNode;
}

// BoardMotion is the board's element. It reads the cards' places right before a render changes them, which only a
// class component can do, and plays the move after it.
export class BoardMotion extends Component<Props> {
	private board = createRef<HTMLDivElement>();

	getSnapshotBeforeUpdate(previous: Props): BoardSnapshot | null {
		if (previous.signature === this.props.signature || !this.board.current) return null;
		return readBoard(this.board.current);
	}

	componentDidUpdate(_previous: Props, _state: unknown, before: BoardSnapshot | null) {
		if (before && this.board.current) settleBoard(this.board.current, before, this.props.still);
	}

	componentWillUnmount() { clearFlights(); }

	render() {
		return <div ref={this.board} className={this.props.className} style={this.props.style} aria-busy={this.props.busy}>{this.props.children}</div>;
	}
}
