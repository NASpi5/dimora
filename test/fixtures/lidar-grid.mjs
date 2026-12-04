// Made-up LiDAR grids for the tests (no real place or data): the Environment Agency's WCS plain-text format,
// 1 m cells over a box, heights from a function of the made-up street's own metres.

/** `geo([x, y]) → { lat, lon }` and its inverse `plan({ lat, lon }) → [x, y]` place the made-up street; `height([x, y])`
 *  is the height there. Returns the grid text the service would send for the box around [x0, y0]–[x1, y1]. */
export function gridText({ plan, geo, height, from = [-20, -20], to = [30, 30], nodata = () => false }) {
  const corners = [from, [to[0], from[1]], to, [from[0], to[1]]].map(geo);
  const lat0 = Math.max(...corners.map((c) => c.lat)), lon0 = Math.min(...corners.map((c) => c.lon));
  const lat1 = Math.min(...corners.map((c) => c.lat)), lon1 = Math.max(...corners.map((c) => c.lon));
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574, dlon = 1 / kx, dlat = -1 / ky, gx = 7, gy = 11;
  const cols = Math.ceil((lon1 - lon0) / dlon), rows = Math.ceil((lat1 - lat0) / dlat);
  const lines = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const p = plan({ lat: lat0 + r * dlat, lon: lon0 + c * dlon });
      row.push(nodata(p) ? '-3.4028235E38' : height(p).toFixed(3));
    }
    lines.push(row.join(' '));
  }
  // The affine is shifted back by the grid range's start, as the service does.
  return `Grid bounds: GeneralBounds[(${lon0}, ${lat1}), (${lon1}, ${lat0})]
Grid CRS: GEOGCS["WGS 84"]
Grid range: GeneralGridEnvelope[${gx}..${gx + cols - 1}, ${gy}..${gy + rows - 1}]
Grid to world: PARAM_MT["Affine", 
  PARAMETER["num_row", 3], 
  PARAMETER["num_col", 3], 
  PARAMETER["elt_0_0", ${dlon}], 
  PARAMETER["elt_0_2", ${lon0 - gx * dlon}], 
  PARAMETER["elt_1_1", ${dlat}], 
  PARAMETER["elt_1_2", ${lat0 - gy * dlat}]]
Contents:
Band 0:
${lines.join('\n')}
`;
}
