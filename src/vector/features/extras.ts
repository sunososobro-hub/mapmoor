// The layers a game has to ask for (`extras` of the reader, #155). Values as in OpenStreetMap, absent where it says nothing
/** `landUse`: residential, commercial, retail, industrial */
export interface LandUseDescriptor {type: 'landUse'; landUse: string}
export interface ParkDescriptor {type: 'park'}
export interface WorshipDescriptor {type: 'placeOfWorship'; religion?: string; name?: string}
/** `tourism`: hotel, guest_house, hostel, apartment */
export interface LodgingDescriptor {type: 'lodging'; tourism: string; name?: string; nameEn?: string; brand?: string; brandEn?: string; operator?: string}
/** The OSM tags `crossing` and `crossing:markings` */
export interface CrossingDescriptor {type: 'crossing'; crossing?: string; crossingMarkings?: string}
/** `barrier`: gate, lift_gate, swing_gate, sliding_gate, entrance */
export interface GateDescriptor {type: 'gate'; barrier: string}
/** It holds up the land behind it. `height` in meters, without a usual one where the map gives none */
export interface RetainingWallDescriptor {type: 'retainingWall'; height?: number}
/** A node, line or area that says this of itself */
export type VectorExtra<T, D> = T extends unknown ? Omit<T, 'descriptor'> & {descriptor: D} : never;
