import json, sys, math
proj=sys.argv[1]
sys.path.insert(0, proj+r"\research\map-vanilla\truckdash-src\client")
from mapbuild import build_route_graph as b
parser=proj+r"\research\map-vanilla\work\parser"
prefabs=json.load(open(parser+r"\europe-prefabs.json",encoding="utf-8"))
descs=json.load(open(parser+r"\europe-prefabDescriptions.json",encoding="utf-8")); bytoken={d["token"]:d for d in descs}
nodes_json=json.load(open(parser+r"\europe-nodes.json",encoding="utf-8")); node_coords={n["uid"]:(n["x"],n["y"]) for n in nodes_json}; node_rot={n["uid"]:n["rotation"] for n in nodes_json}
for p in prefabs:
    if p["uid"] in ("764e9c495eb0043","72c89f8223b0001"):
        desc=bytoken[p["token"]]; paths=b.prefab_nav_paths(desc); tx=b.prefab_transform(p,desc,node_coords,node_rot); rotated=b.rotate_right(p["nodeUids"],p.get("originNodeIndex",0))
        print("== prefab",p["uid"],p["token"],"rotated",rotated,"origin",p.get("originNodeIndex"))
        for (ia,ib),(chain,length) in paths.items():
            ua=rotated[ia]; ub=rotated[ib]; local=b.curve_chain_points(desc,chain); world=[tx(x,y) for x,y in local]
            A=node_coords[ua]; B=node_coords[ub]; world2=b.align_to_nodes(world,A,B); mids=b.prefab_mid_points(world2,A,B)
            print(" ",ia,"->",ib,ua[:8],"->",ub[:8],"rawlen",round(b.largo_de(world),1),"alignedlen",round(b.largo_de(world2),1),"mids",len(mids or []),"A",tuple(round(v,1) for v in A),"B",tuple(round(v,1) for v in B),"first",tuple(round(v,1) for v in world2[0]),"last",tuple(round(v,1) for v in world2[-1]))
