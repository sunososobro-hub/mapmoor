/** How the stairs of the map are built (#174). Meters, slopes in meters up for each meter along */
export interface StairRules {
	/** Of one step; what there is to climb is shared out evenly, so each is a little more or less */
	rise: number;
	/** The same where the land is steeper than stairs */
	steepRise: number;
	/** What is walked on between the curbs, where the map gives no width */
	width: number;
	/** Of the curb on either side, and how far it stands out above the edges of the steps */
	curb: number;
	curbHeight: number;
	/** From one edge to the next where the land is steep */
	tread: number;
	/** The same where the steps would be higher than `leastOver` above the land otherwise, and the least of all, where there is no room */
	steepTread: number;
	leastOver: number;
	leastTread: number;
	/** Where one step would be longer than this, a few of them come together with a landing behind */
	longTread: number;
	/** So many, `tread` apart */
	group: number;
	/** Land that climbs less than this for `flatLength` stays a path */
	leastSlope: number;
	flatLength: number;
	/** It goes up and down again by less than this: no stairs of their own on the way back */
	dip: number;
	/** What climbs less than this in all stays a path */
	leastClimb: number;
	/** The steps are at least so far above the highest land under them */
	lift: number;
	/** Where the land beside the middle is higher than that by more than this, the stairs end at it: they are narrower, down to `leastWidth` */
	bank: number;
	/** Foot of the sides, below the land */
	foot: number;
	/** Kept between the stairs and a wall; where less than `leastWidth` is left there are none */
	toHouse: number;
	leastWidth: number;
	/** Kept from the edge of a road without a sidewalk */
	toRoad: number;
	/** In a built-up place the steps are concrete: so near to a house */
	townReach: number;
}

export const DefaultStairRules: StairRules = {
	rise: 0.16, steepRise: 0.2, width: 1.8, curb: 0.18, curbHeight: 0.08, tread: 0.3, steepTread: 0.2, leastOver: 0.45, leastTread: 0.14, longTread: 0.7, group: 3, leastSlope: 0.07, flatLength: 6,
	dip: 0.5, leastClimb: 0.3, lift: 0.03, bank: 0.6, foot: 0.3, toHouse: 0.04, leastWidth: 0.9, toRoad: 0.3, townReach: 25
};
