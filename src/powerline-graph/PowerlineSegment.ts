import PowerlineNode from './PowerlineNode.ts';

export default class PowerlineSegment {
	public readonly start: PowerlineNode;
	public readonly end: PowerlineNode;

	public constructor(start: PowerlineNode, end: PowerlineNode) {
		this.start = start;
		this.end = end;
	}
}
