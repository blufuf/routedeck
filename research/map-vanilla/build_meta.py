import json
import os
import sys
import time

root = os.path.dirname(os.path.abspath(__file__))
client = os.path.join(root, "truckdash-src", "client")
sys.path.insert(0, client)

from mapbuild import build_route_graph, build_cities_json, extract_road_names  # noqa: E402
from mapbuild import pois as mapbuild_pois  # noqa: E402

work = os.path.join(root, "work")
parser_dir = os.path.join(work, "parser")
out_dir = os.path.join(work, "local_ets2")
os.makedirs(out_dir, exist_ok=True)

def log(message):
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)

log("route graph: start")
graph_json = os.path.join(out_dir, "route-graph-local_ets2.json")
build_route_graph.main(["", parser_dir, "europe", graph_json])
log("route graph: files written")

log("cities: start")
build_cities_json.main(["", os.path.join(parser_dir, "europe-cities.json"), os.path.join(out_dir, "Cities.json")])
log("cities: done")

log("road names: start")
extract_road_names.main(["", os.path.join(parser_dir, "europe-signs.json"), os.path.join(out_dir, "road-names.json")])
log("road names: done")

log("pois: start")
pois = mapbuild_pois.build(parser_dir, "europe")
if pois is not None:
    mapbuild_pois.write(pois, os.path.join(work, "pois-local_ets2.json"))
    log(f"pois: written ({len(pois.get('companies', []))} companies, {len(pois.get('facilities', []))} facilities)")
else:
    log("pois: builder returned None")

with open(os.path.join(parser_dir, "europe-cities.json"), encoding="utf-8") as f:
    cities = json.load(f)
manifest = {
    "format": 4,
    "game": "ets2",
    "variant": "local_ets2",
    "fingerprint": "vanilla-1.62.4.2",
    "build": "vanilla-" + time.strftime("%Y%m%d-%H%M%S"),
    "built": time.strftime("%Y-%m-%dT%H:%M:%S"),
    "cities": len(cities),
    "mods": [],
    "companyIcons": 0,
    "clientVersion": "RouteDeck-vanilla-builder",
}
with open(os.path.join(work, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
log(f"manifest written: {len(cities)} cities")
log("DONE")
