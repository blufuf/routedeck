import json, sys, math
proj=sys.argv[1]
sys.path.insert(0, proj+r"\research\map-vanilla\truckdash-src\client")
from mapbuild import build_route_graph as b
descs=json.load(open(proj+r"\research\map-vanilla\work\parser\europe-prefabDescriptions.json",encoding="utf-8"))
for token in ["dlc_it_149","dlc_it_108","dlc_it_136"]:
    desc=next(d for d in descs if d["token"]==token)
    paths=b.prefab_nav_paths(desc)
    print("==",token,desc["path"],"physical",[(i,n.get("endIndex")) for i,n in enumerate(desc["navNodes"]) if n.get("type")=="physical"])
    print(" paths",len(paths))
    for (a,c),(chain,length) in list(paths.items())[:12]:
        print("  ",a,"->",c,"len",round(length,1),"curves",chain)
