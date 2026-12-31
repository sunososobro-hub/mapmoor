import SeededRandom from '../../math/SeededRandom.ts';

/** Where scooters stand in front of a house, across the strip: along the front, and how much each is turned */
export function getParkedScooters(id: number, houseWidth: number): {offset: number; turn: number}[] {
	const rnd = new SeededRandom(id * 7 + 3);
	const count = rnd.generate() < 0.2 ? 0 : 1 + Math.floor(rnd.generate() * 5);
	// A bay is this wide (`StreetHandler`)
	const pitch = 0.8;
	const start = -houseWidth / 2 + 0.45 + rnd.generate() * (houseWidth - 0.9 - (count - 1) * pitch);

	return Array.from({length: count}, (_, i) => ({offset: start + i * pitch, turn: (rnd.generate() - 0.5) * 0.06}));
}
