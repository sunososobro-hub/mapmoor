// Real land for the tests of snow (#107): reading it, what has to be true of the snow on any mountain, and a picture from above
import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs'; import { crc32, deflateSync, gunzipSync } from 'node:zlib';
/** Mercator meters from one height to the next in a tile of zoom 12 with 512 heights a side */
export const Spacing = 40075016.68 / 4096 / 512;
/** Jade Mountain: 256 x 256 heights with the summit in the middle, out of the four tiles that meet there, 3423 and 3424 / 1772 and 1773, packed as they
 * are (docs/ground.md). Heights: 內政部地政司 20 m DTM, Open Government Data License 1.0 */
export function readYushan() {
  const size = 256, packed = new Uint16Array(new Uint8Array(gunzipSync(readFileSync(new URL('./fixtures/yushan.heights.gz', import.meta.url)))).buffer), heights = new Float32Array(size * size);
  for (let row = 0; row < size; row++) for (let i = 0, value = 0; i < size; i++) { value = value + packed[row * size + i] & 0xffff; heights[row * size + i] = value / 4 - 500; }
  return { size, heights, scale: 1 / Math.cos(23.47 * Math.PI / 180), heightScale: 1, spacing: Spacing };
}
/** Cuts a piece of land into tiles of `size`, and gives the one at a column and row with its neighbors */
export function cut(land, size, column, row) {
  const count = land.size / size, get = (c, r) => {
    if (c < 0 || r < 0 || c >= count || r >= count) return null;
    const out = new Float32Array(size * size); for (let i = 0; i < size; i++) out.set(land.heights.subarray((r * size + i) * land.size + c * size, (r * size + i) * land.size + (c + 1) * size), i * size); return out;
  };
  return { ...land, size, getTile: (east, south) => get(column + east, row + south) };
}
export const whole = land => cut(land, land.size, 0, 0);
/** Real land, no numbers chosen to fit: more in gullies than on ridges, more on gentle ground than on steep, more on the side away from the sun. Compared at the same heights */
export function checkMountain(api, land, rules, name) {
  const { amount } = api.createSnowMap(whole(land), rules), { form } = api.createLandFormMap(whole(land)), { heights, size } = land, groups = {};
  const add = (key, i) => { const g = groups[key] ??= [0, 0]; g[0] += amount[i] / 255; g[1]++; };
  for (let row = 1; row < size - 1; row++) for (let column = 1; column < size - 1; column++) {
    const i = row * size + column, h = heights[i], slope = form[i * 2] / 100, hollow = (form[i * 2 + 1] - 128) / 127;
    if (h < rules.line - 500) assert.equal(amount[i], 0, `${name}: snow at ${h} m`);
    // the band in which the line is, so that height itself decides nothing
    if (Math.abs(h - rules.line - rules.edge / 2) < rules.edge / 2) {
      if (slope < .9) { if (hollow > .4) add('gully', i); else if (hollow < -.4) add('ridge', i); }
      const north = heights[i - size] - heights[i + size], east = heights[i + 1] - heights[i - 1];
      if (slope > .3 && slope < .9 && Math.abs(north) > 2 * Math.abs(east)) add(north < 0 === (rules.sun === 180) ? 'shaded' : 'sunny', i);
    }
    if (h > rules.line + rules.edge && Math.abs(hollow) < .4) { if (slope > 1.4) add('wall', i); else if (slope < .8) add('gentle', i); }
  }
  const mean = Object.fromEntries(Object.entries(groups).map(([k, [sum, n]]) => [k, { mean: +(sum / n).toFixed(2), pixels: n }])); console.log(name, JSON.stringify(mean));
  for (const [more, less] of [['gully', 'ridge'], ['gentle', 'wall'], ['shaded', 'sunny']]) if (mean[more] && mean[less]) assert.ok(mean[more].mean > mean[less].mean + .15, `${name}: ${more} ${mean[more].mean}, ${less} ${mean[less].mean}`);
  return mean;
}
/** From above, north up, light from the north-west. Left the land with snow on it, right how much there is, white for all. The bytes of a PNG */
export function draw({ heights, size, scale, heightScale, spacing }, map) {
  const width = size * 2, line = width * 3 + 1, rgb = Buffer.alloc(line * size), step = 2 * spacing / scale * heightScale, last = size - 1, at = (r, c) => heights[Math.min(last, Math.max(0, r)) * size + Math.min(last, Math.max(0, c))];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    const east = (at(r, c + 1) - at(r, c - 1)) / step, south = (at(r + 1, c) - at(r - 1, c)) / step, light = .35 + .75 * Math.max(0, (east * .5 + south * .5 + .7) / Math.hypot(east, south, 1)), snow = map ? map.amount[r * size + c] / 255 : 0;
    [[95, 245], [105, 248], [70, 255]].forEach(([ground, white], k) => { rgb[r * line + 1 + c * 3 + k] = Math.min(255, (ground * (1 - snow) + white * snow) * light); rgb[r * line + 1 + (size + c) * 3 + k] = snow * 255; });
  }
  const chunk = (type, body) => { const out = Buffer.alloc(body.length + 12); out.writeUInt32BE(body.length); out.write(type, 4, 'latin1'); body.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rgb)), chunk('IEND', Buffer.alloc(0))]);
}
