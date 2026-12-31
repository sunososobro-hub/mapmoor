export default class Earthworks { constructor(strips: any, getNatural: any, getBump: any = null, coast: any = null, getDetail: any = null) { return Mapmoor.createEarthworks({strips, getNatural, getBump, coast, getDetail}); } }
export enum Lie {Known = 1, Plain = 2, Bare = 4, HasEdge = 8}
export const {indexSide: IndexSide, reach: Reach} = Mapmoor.getGroundGrid();
