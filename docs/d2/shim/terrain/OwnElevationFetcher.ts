const {fetchHeights: fallback} = Mapmoor.createTerrariumSource({endpoint: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'});
export default class OwnElevationFetcher {
	public readonly fetch: any;
	constructor(url: string, addOwn: any) { this.fetch = Mapmoor.createHeightSource({url, fallback, addOwn, cacheName: 'tiecuo-map'}).fetchHeights; }
}
