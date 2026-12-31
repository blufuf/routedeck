import json, sys, math
proj=sys.argv[1]; sys.path.insert(0, proj+r"\research\map-vanilla\truckdash-src\client")
from mapbuild import build_route_graph as b
parser=proj+r"\research\map-vanilla\work\parser"
prefabs=json.load(open(parser+r"\europe-prefabs.json",encoding="utf-8")); descs=json.load(open(parser+r"\europe-prefabDescriptions.json",encoding="utf-8")); bytoken={d["token"]:d for d in descs}
nodes=json.load(open(parser+r"\europe-nodes.json",encoding="utf-8")); nc={n["uid"]:(n["x"],n["y"]) for n in nodes}; nr={n["uid"]:n["rotation"] for n in nodes}
p=next(p for p in prefabs if p["uid"]=="764e9c495eb0043"); desc=bytoken[p["token"]]; paths=b.prefab_nav_paths(desc); tx=b.prefab_transform(p,desc,nc,nr); rot=b.rotate_right(p["nodeUids"],p.get("originNodeIndex",0))
for (ia,ib),(chain,length) in paths.items():
    if (ia,ib) not in [(2,0),(0,2)]: continue
    ua,ub=rot[ia],rot[ib]; local=b.curve_chain_points(desc,chain); world=[tx(x,y) for x,y in local]; A=nc[ua]; B=nc[ub]; w2=b.align_to_nodes(world,A,B)
    print("path",ia,"->",ib,"A",A,"B",B,"len",round(b.largo_de(w2),1),"n",len(w2)); print(" ", [[round(x,1),round(y,1)] for x,y in w2])
