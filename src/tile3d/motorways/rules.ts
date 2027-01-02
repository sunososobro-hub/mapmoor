/** What the edges of motorways look like (#169). All in meters, and all with a usual value */
export interface MotorwayRules {
	/** OSM highway values of the carriageways and of their ramps */
	main?: readonly string[];
	links?: readonly string[];
	/** Traffic on the left: the shoulders and the middle change sides */
	drivesLeft?: boolean;
	/** A lane as the map draws it. What a road is wider than its lanes is shoulder already */
	laneWidth?: number;
	/** Shoulders at the outer and at the inner edge, where there is room */
	outerShoulder?: number;
	innerShoulder?: number;
	/** From the edge of the pavement to the middle of the barrier */
	barrierOut?: number;
	/** Kept free from the edge of the pavement to a house or another road: the barrier stands in it */
	room?: number;
	/** Two carriageways whose pavements are no further apart than this have one barrier between them: of opposite ways, of the same way */
	oneMedian?: number;
	oneBetween?: number;
	/** The same of two decks, whichever way they go: they are made wider until they meet below it, for nothing stands between two bridges */
	oneOnBridge?: number;
	/** The inner edge belongs to the middle of the motorway while the other way is no further off than this */
	medianReach?: number;
	/** Where a ramp leaves or joins, the barriers end where the roadways are this near to each other */
	nose?: number;
	/** Two roadways further apart in height have nothing to do with each other */
	level?: number;
	/** The pavement gets wider or narrower by no more than one meter in so many */
	taper?: number;
	/** Shorter pieces of barrier are left out */
	leastPiece?: number;
	/** Between two points of a line, at most */
	step?: number;
}

const Usual: Required<MotorwayRules> = {
	main: ['motorway'], links: ['motorway_link'], drivesLeft: false, laneWidth: 3, outerShoulder: 3, innerShoulder: 1, barrierOut: 0.3, room: 0.6, oneMedian: 6,
	oneBetween: 1.5, oneOnBridge: 1.5, medianReach: 30, nose: 3, level: 3, taper: 10, leastPiece: 4, step: 4
};

export const getMotorwayRules = (rules: MotorwayRules = {}): Required<MotorwayRules> => ({...Usual, ...rules});
