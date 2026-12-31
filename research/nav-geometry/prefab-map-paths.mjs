// Builds replacement interior points for prefab graph edges that could not be
// matched by node UIDs. It follows the per-road features of the non-coalesced
// vec map (the lines actually drawn on the map): a small Dijkstra over the
// feature endpoints of the same prefab token, from the vertex nearest the
// graph edge's start node to the vertex nearest its end node.
//
// The game's prefab navCurves are lane axes and can round off a sharp corner,
// while the map road strings go through the prefab centre. Following the map
// features keeps the blue route line exactly on the drawn roads.

const EMPTY = new Map();

export function buildPrefabPaths({ skip, graph, nodeUids, parserNodes, parserPrefabs, hasOverlay, ets2FromLngLat, maxEndpointDistance = 30 }) {
  void parserNodes;
  const roundKey = (x, y) => `${x.toFixed(1)},${y.toFixed(1)}`;
  const tokens = new Map(); // token -> { adjacency: Map key -> edges[], featureCount }
  const grid = new Map();   // spatial grid cell -> [{token,key,x,y}]
  const CELL = 150;
  const cellKey = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

  for (const f of skip.features) {
    const p = f.properties || {};
    if (p.type !== 'road' || !p.prefab || !f.geometry || f.geometry.type !== 'LineString') continue;
    const coords = f.geometry.coordinates.map(([lng, lat]) => ets2FromLngLat(lng, lat));
    if (coords.length < 2) continue;
    const keys = coords.map(([x, y]) => roundKey(x, y));
    const token = p.prefab;
    let tk = tokens.get(token);
    if (!tk) { tk = { adjacency: new Map(), featureCount: 0 }; tokens.set(token, tk); }
    tk.featureCount++;
    const add = (from, to, a, b) => {
      let list = tk.adjacency.get(from);
      if (!list) { list = []; tk.adjacency.set(from, list); }
      list.push({ to, coords: [a, b] });
    };
    // Every point of a feature is a vertex: one feature may pass through a
    // junction that is an endpoint of another feature (A -> centre -> B).
    const seen = new Set();
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      const ka = keys[i - 1], kb = keys[i];
      if (ka === kb) continue;
      add(ka, kb, a, b);
      add(kb, ka, b, a);
    }
    for (let i = 0; i < coords.length; i++) {
      const key = keys[i], pt = coords[i];
      if (seen.has(key)) continue;
      seen.add(key);
      const c = cellKey(pt[0], pt[1]);
      let arr = grid.get(c);
      if (!arr) { arr = []; grid.set(c, arr); }
      arr.push({ token, key, x: pt[0], y: pt[1] });
    }
  }

  const uidOfNode = nodeUids;
  const prefabsByUid = new Map();
  for (let pi = 0; pi < parserPrefabs.length; pi++) {
    const p = parserPrefabs[pi];
    for (const u of p.nodeUids || []) {
      let arr = prefabsByUid.get(u);
      if (!arr) { arr = []; prefabsByUid.set(u, arr); }
      arr.push(pi);
    }
  }
  const tokenOfEdge = (e) => {
    const [ia, ib] = graph.edges[e];
    const ua = uidOfNode[ia], ub = uidOfNode[ib];
    if (!ua || !ub) return null;
    const la = prefabsByUid.get(ua), lb = prefabsByUid.get(ub);
    if (!la || !lb) return null;
    const small = la.length <= lb.length ? la : lb, bigSet = new Set(small === la ? lb : la);
    for (const pi of small) if (bigSet.has(pi)) return parserPrefabs[pi].token || null;
    return null;
  };
  const nearestVertex = (token, x, y) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    const maxCells = Math.ceil(maxEndpointDistance / CELL) + 1;
    let best = null, bestD = maxEndpointDistance;
    for (let dx = -maxCells; dx <= maxCells; dx++) for (let dy = -maxCells; dy <= maxCells; dy++) {
      const arr = grid.get(`${cx + dx},${cy + dy}`);
      if (!arr) continue;
      for (const q of arr) {
        if (q.token !== token) continue;
        const d = Math.hypot(q.x - x, q.y - y);
        if (d <= bestD) { bestD = d; best = q; }
      }
    }
    return best;
  };
  const pathCache = new Map();
  const findPath = (token, startKey, endKey, limit) => {
    const cacheKey = `${token}\u0001${startKey}\u0001${endKey}\u0001${Math.ceil(limit / 50)}`;
    if (pathCache.has(cacheKey)) return pathCache.get(cacheKey);
    const tk = tokens.get(token);
    if (!tk) { pathCache.set(cacheKey, null); return null; }
    const dist = new Map([[startKey, 0]]);
    const prev = new Map();
    const heap = [{ key: startKey, d: 0 }];
    let found = false;
    while (heap.length) {
      // small graphs: a binary heap is overkill, but keep it correct for long prefabs
      heap.sort((a, b) => a.d - b.d);
      const cur = heap.shift();
      if (cur.d !== dist.get(cur.key)) continue;
      if (cur.key === endKey) { found = true; break; }
      if (cur.d > limit) break;
      for (const edge of tk.adjacency.get(cur.key) || []) {
        let len = 0;
        for (let i = 1; i < edge.coords.length; i++) len += Math.hypot(edge.coords[i][0] - edge.coords[i - 1][0], edge.coords[i][1] - edge.coords[i - 1][1]);
        const nd = cur.d + len;
        if (nd <= limit && nd < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, nd);
          prev.set(edge.to, { from: cur.key, coords: edge.coords });
          heap.push({ key: edge.to, d: nd });
        }
      }
    }
    let result = null;
    if (found) {
      const parts = [];
      let cur = endKey;
      while (cur !== startKey) {
        const step = prev.get(cur);
        if (!step) { parts.length = 0; break; }
        parts.unshift(step.coords);
        cur = step.from;
      }
      if (parts.length) {
        const pts = [];
        for (const part of parts) {
          for (let i = 0; i < part.length; i++) {
            if (pts.length && i === 0) continue;
            pts.push(part[i]);
          }
        }
        result = pts;
      }
    }
    pathCache.set(cacheKey, result);
    return result;
  };

  const out = new Map();
  for (let e = 0; e < graph.edges.length; e++) {
    if (hasOverlay(e)) continue;
    const [ia, ib, edgeLen] = graph.edges[e];
    // Only long coarse prefab edges (the ones that actually draw a straight
    // shortcut across a junction or loop). Short prefab edges keep their
    // carefully aligned navCurve geometry; replacing those changed the
    // approach angle of ordinary turns and broke maneuver classification.
    const origMids = graph.edges[e][5]?.length || 0;
    if (edgeLen < 50 || origMids > 2) continue;
    const token = tokenOfEdge(e);
    if (!token) continue;
    const ax = graph.nodes[ia][0], az = graph.nodes[ia][1];
    const bx = graph.nodes[ib][0], bz = graph.nodes[ib][1];
    const va = nearestVertex(token, ax, az);
    const vb = nearestVertex(token, bx, bz);
    if (process.env.PREFAB_DEBUG && e === Number(process.env.PREFAB_DEBUG)) {
      console.log('prefab-debug', { e, token, va, vb, edgeLen });
    }
    if (!va || !vb || va.key === vb.key) continue;
    const path = findPath(token, va.key, vb.key, Math.max(edgeLen * 3.5, edgeLen + 100));
    if (process.env.PREFAB_DEBUG && e === Number(process.env.PREFAB_DEBUG)) {
      console.log('prefab-debug path', path ? path.length : null, path ? path[0] : null, path ? path[path.length - 1] : null);
    }
    if (!path || path.length < 2) continue;
    // Only replace when the map path is not absurdly longer than the graph edge.
    let plen = 0;
    for (let i = 1; i < path.length; i++) plen += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (plen > edgeLen * 3.5 + 30) continue;
    const interior = path.slice(1, -1);
    out.set(e, interior);
  }
  return out.size ? out : EMPTY;
}
