export default class Coast { static create(source: any): any { return Mapmoor.createCoast(source); } }
export const {quayTop: QuayTop, bedDepth: BedDepth, wallUnit: WallUnit, coastShare: CoastShare} = Mapmoor.getGroundGrid();
