"""Validate the output of native/build/tests/telemetry_udp_test.exe (fake SCS host, real UDP sender).

Usage: python native/tools/parse_udp_test.py [path-to-telemetry_udp_test.out.txt]
Exit code 0 = all contract checks passed.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT = os.path.join(os.path.dirname(HERE), "build", "telemetry_udp_test.out.txt")
path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT
raw = open(path, encoding="utf-8-sig").read().splitlines()

steps, packets = [], {}
current = None
for line in raw:
    if line.startswith("STEP "):
        current = line[5:].split()[0]
        steps.append(line[5:])
    elif line.startswith("PKT "):
        packets.setdefault(current, []).append(line[4:])

failures = []
def check(cond, msg):
    if cond:
        print("  ok  ", msg)
    else:
        print("  FAIL", msg)
        failures.append(msg)

for s in steps:
    check(s.endswith("PASS"), "step reported PASS: " + s)

PREFIX = "ROUTEDECK_TELEMETRY "

def parse(step, index=-1):
    assert step in packets and packets[step], f"{step}: no packet"
    datagram = packets[step][index]
    check(datagram.startswith(PREFIX), f"{step}: datagram starts with '{PREFIX.strip()}'")
    check(datagram.rstrip("\n").count("\n") == 0, f"{step}: single-line JSON payload")
    return json.loads(datagram[len(PREFIX):])

print("T1 (no packet before 'started'):", "ok" if not packets.get("T1_no_packets_before_started") else "FAIL - packets: %r" % packets.get("T1_no_packets_before_started"))
if packets.get("T1_no_packets_before_started"):
    failures.append("packet was sent before the game reported started")

print("T2 driving packet:")
p = parse("T2_driving_packets")
expect = {
    "x": 1000.5, "y": 20.25, "z": 3000.75, "headingDeg": 90.0, "speedKph": 90.0, "limitKph": 80.0,
    "cruiseKph": 85.0, "routeDistanceKm": 123.456, "routeTimeSec": 3725.0, "fuelLiters": 412.5,
    "fuelCapacityLiters": 700.0, "localScale": 19.0, "truckMake": "Volvo", "truckModel": "FH 2012",
    "truckName": "FH 2012", "jobActive": True, "cargo": 'Cargo "A" \\ test',
    "sourceCity": "Санкт-Петербург", "sourceCityId": "saint_petersburg", "sourceCompany": "LKW Логистика",
    "sourceCompanyId": "lkwlog", "destCity": "Berlin", "destCityId": "berlin", "destCompany": "Tradeaux",
    "destCompanyId": "tradeaux", "income": 123456, "paused": False,
}
for key, want in expect.items():
    if key not in p:
        check(False, f"T2 key present: {key}")
        continue
    got = p[key]
    ok = abs(got - want) < 0.01 if isinstance(want, float) else got == want
    check(ok, f"T2 {key} = {got!r} (want {want!r})")
check(abs(p["routeTimeMin"] - 62.083) < 0.01, f"T2 routeTimeMin = {p['routeTimeMin']}")
check("truckId" not in p, "T2 unknown config attribute (id) not leaked into packet")
check(set(p) <= set(expect) | {"routeTimeMin"}, "T2 no unexpected keys: " + ", ".join(sorted(set(p) - set(expect) - {"routeTimeMin"})))

print("T3 paused packet:")
p = parse("T3_paused_packets")
check(p["paused"] is True, "T3 paused = true")
check(abs(p["x"] - 1000.5) < 0.001, "T3 last position kept while paused")
check(p["jobActive"] is True, "T3 jobActive still true")
check(abs(p["speedKph"] - 90.0) < 0.01, "T3 last speed kept while paused")

print("T4 job delivered:")
p = parse("T4_job_cleared")
check(p["jobActive"] is False, "T4 jobActive = false")
for key in ("cargo", "sourceCity", "sourceCityId", "sourceCompany", "sourceCompanyId", "destCity", "destCityId", "destCompany", "destCompanyId", "income"):
    check(key not in p, f"T4 '{key}' omitted after job.delivered")

print("T5 empty job configuration:")
p = parse("T5_empty_job_config")
check(p["jobActive"] is False, "T5 jobActive = false")

print("T6 unavailable channel (speed callback value=NULL):")
p = parse("T6_unavailable_channel_omitted")
check("speedKph" not in p, "T6 speedKph omitted when the channel is unavailable")
check("limitKph" in p, "T6 other channels still present")
check("x" in p and "paused" in p, "T6 placement + paused still present")

print("T7/T8:", "ok" if "T7_no_listener_survived PASS" in steps and "T8_stopped PASS" in steps else "FAIL")

print()
if failures:
    print(f"FAILED: {len(failures)} check(s)")
    for f in failures:
        print(" -", f)
    sys.exit(1)
print("ALL TELEMETRY CONTRACT CHECKS PASSED")
