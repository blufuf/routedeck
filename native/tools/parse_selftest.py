"""Validate the formatter packets written by build/tests/telemetry_selftest.exe.

Usage: python native/tools/parse_selftest.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(os.path.dirname(HERE), "build", "telemetry_selftest.out.txt")
lines = [l.strip() for l in open(path, encoding="utf-8-sig") if l.strip()]
failures = []


def check(cond, msg):
    print(("  ok   " if cond else "  FAIL ") + msg)
    if not cond:
        failures.append(msg)


PREFIX = "ROUTEDECK_TELEMETRY "
check(len(lines) == 3, f"exactly 3 packets (got {len(lines)})")
objs = []
for i, line in enumerate(lines):
    check(line.startswith(PREFIX), f"packet {i}: prefix")
    try:
        objs.append(json.loads(line[len(PREFIX):]))
        check(True, f"packet {i}: valid JSON")
    except Exception as e:  # noqa: BLE001
        check(False, f"packet {i}: valid JSON ({e})")

if len(objs) == 3:
    full, minimal, broken = objs
    check(full["cargo"] == 'Cargo "quoted" \\ slash\nnewline\ttab', "full: quotes/backslash/newline/tab escaped")
    check(full["sourceCity"] == "Санкт-Петербург", "full: UTF-8 city survives")
    check(full["sourceCompany"] == "LKW Логистика", "full: UTF-8 company survives")
    check(full["income"] == 123456789, "full: u64 income as JSON number")
    check(full["paused"] is False and full["jobActive"] is True, "full: booleans")
    check(abs(full["headingDeg"] - 123.456) < 0.01, "full: headingDeg")
    check(abs(full["routeTimeMin"] - 62.0917) < 0.01, "full: routeTimeMin derived from seconds")
    check(set(minimal) == {"x", "y", "z", "headingDeg", "jobActive", "paused"}, "minimal: optional keys omitted")
    check(minimal["paused"] is True and minimal["jobActive"] is False, "minimal: booleans always present")
    check("speedKph" not in minimal and "cargo" not in minimal, "minimal: no invented values")
    check(broken["cargo"].startswith("bad \ufffd"), "broken UTF-8 replaced with U+FFFD")
    # After JSON decoding the control characters are of course present in the string; what matters is
    # that the wire text itself escapes them (no raw 0x01/0x1F bytes inside the JSON string literal).
    raw_broken = lines[2]
    check("\x01" not in raw_broken and "\x1f" not in raw_broken, "control characters are not sent raw")
    check("\\u0001" in raw_broken and "\\u001F" in raw_broken, "control characters escaped as \\u00XX")

if failures:
    print(f"FAILED: {len(failures)} check(s)")
    sys.exit(1)
print("ALL FORMATTER CHECKS PASSED")
