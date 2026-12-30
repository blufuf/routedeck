// Writes the final verification spec (shots for tools/shoot.mjs) into specs/final.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const SPECS = path.join(here, "..", "specs");
const P = (extra) => ({ theme: "dark", w: 1280, h: 720, ...extra });
const M = (extra) => ({ theme: "dark", w: 390, h: 844, mobile: true, ...extra });
const shots = [
  P({ id: "europe-z4", theme: "dark", center: [10.5, 50.5], zoom: 4 }),
  P({ id: "europe-z4", theme: "light", center: [10.5, 50.5], zoom: 4 }),
  P({ id: "belgium-z8", theme: "dark", center: [4.2, 50.85], zoom: 8, probe: ["pm-road-local", "pm-road-freeway", "detail-road-3", "detail-road-2", "ferry-line"] }),
  P({ id: "belgium-z8", theme: "light", center: [4.2, 50.85], zoom: 8 }),
  P({ id: "belgium-z10", theme: "dark", center: [4.2, 50.85], zoom: 10 }),
  P({ id: "belgium-z10", theme: "light", center: [4.2, 50.85], zoom: 10 }),
  P({ id: "germany-z8", theme: "dark", center: [8.6, 51.0], zoom: 8 }),
  P({ id: "germany-z10", theme: "dark", center: [6.5, 51.35], zoom: 10, probe: ["pm-road-freeway", "pm-road-divided", "pm-road-local", "detail-road-3", "detail-road-2", "detail-road-1"] }),
  P({ id: "dijon-z8", theme: "dark", center: [4.6, 47.36], zoom: 8, probe: ["pm-road-freeway", "pm-road-local", "detail-road-3", "detail-road-2"] }),
  P({ id: "dijon-z8", theme: "light", center: [4.6, 47.36], zoom: 8 }),
  P({ id: "dijon-z10", theme: "dark", center: [4.6, 47.36], zoom: 10, probe: ["pm-road-freeway", "pm-road-local", "detail-road-3", "detail-road-2", "detail-road-1"] }),
  P({ id: "iceland-z6", theme: "dark", center: [-14.8, 61.2], zoom: 6 }),
  P({ id: "iceland-z7", theme: "dark", center: [-14.8, 61.2], zoom: 7, probe: ["iceland-land", "city-label", "pm-road-local", "detail-c3-overzoom", "ferry-line"] }),
  P({ id: "iceland-z7", theme: "light", center: [-14.8, 61.2], zoom: 7 }),
  P({ id: "iceland-z8", theme: "dark", center: [-14.8, 61.2], zoom: 8, probe: ["iceland-land", "city-label", "pm-road-local"] }),
  P({ id: "frankfurt-z11", theme: "dark", center: [8.4, 50.26], zoom: 11, probe: ["pm-road-freeway", "pm-road-divided", "pm-road-local", "detail-road-3", "detail-road-2", "detail-road-1"] }),
  P({ id: "frankfurt-z11", theme: "light", center: [8.4, 50.26], zoom: 11 }),
  P({ id: "amsterdam-z11", theme: "dark", center: [4.60, 52.36], zoom: 12, probe: ["poi-fuel", "poi-company", "poi-service", "poi-parking", "poi-viewpoint", "poi-bus", "poi-label-company", "city-label", "pm-road-local", "pm-road-divided", "detail-road-2", "detail-road-1"] }),
  M({ id: "belgium-z9", theme: "dark", center: [4.2, 50.85], zoom: 9 }),
  M({ id: "iceland-z7", theme: "light", center: [-14.8, 61.2], zoom: 7 }),
];
fs.writeFileSync(path.join(SPECS, "final.json"), JSON.stringify({ shots }, null, 1));
console.log(`final.json: ${shots.length} shots`);

