# Third-party components (research/map/vendor)

Files copied from the installed TruckDash 1.5.53 web cache
(`%LOCALAPPDATA%\TruckDash\webcache\app\vendor`) and map-builder resources
(`%LOCALAPPDATA%\TruckDash\map-builder\1.5.53\resources`) on 2026-12-30.
They are NOT modified; copies live only under `research/map/vendor` for the
research demo. For the final app, prefer installing the same versions from
npm and shipping their LICENSE files.

| File / dir | Version | Upstream | License |
|---|---|---|---|
| `maplibre-gl-5.24.0.js`, `.css` | 5.24.0 | https://github.com/maplibre/maplibre-gl-js | BSD-3-Clause (contains mapbox-gl-js v1.13 BSD-3-Clause, glfx.js MIT, d3-color BSD-3-Clause) |
| `pmtiles-4.5.0.js` | 4.5.0 | https://github.com/protomaps/PMTiles | BSD-3-Clause (reference implementations); PMTiles spec is public domain / CC0 |
| `proj4-2.15.0.js` | 2.15.0 | https://github.com/proj4js/proj4js | MIT (Proj4js) |
| `glyphs-open-sans-omt2/*.pbf` | — | OpenMapTiles fonts (https://github.com/openmaptiles/fonts), same bytes TruckDash serves | Open Sans font: SIL Open Font License 1.1; README of openmaptiles/fonts says fonts are OFL or Apache — check upstream before redistribution |
| `basemap/water.geojson`, `basemap/countries.geojson` | — | Natural Earth (via TruckDash map-builder `resources/`) | Natural Earth data is public domain (https://www.naturalearthdata.com/about/terms-of-use/) |

Note: `maplibre-gl-5.24.0.css` and `maplibre-gl-5.24.0.js` contain their license
markers in the header. `pmtiles-4.5.0.js` / `proj4-2.15.0.js` do not embed the
full license text; texts below are from the upstream repositories (fetched
2026-12-30).

## MapLibre GL JS — BSD-3-Clause

Copyright (c) 2023, MapLibre contributors. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
* Neither the name of MapLibre GL JS nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

Additional components bundled in MapLibre GL JS: mapbox-gl-js v1.13 and earlier
(BSD-3-Clause, Copyright (c) 2020, Mapbox), glfx.js (MIT, Copyright (C) 2011 by
Evan Wallace), d3-color (BSD-3-Clause, Copyright 2010-2016 Mike Bostock).
Full text: https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt

## PMTiles JS — BSD-3-Clause

Copyright 2021 Protomaps LLC

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## Proj4js — MIT

Copyright (c) 2014, Mike Adair, Richard Greenwood, Didier Richard, Stephen Irons,
Olivier Terral and Calvin Metcalf.

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## TruckDash / TruckSim Maps

- TruckDash map-builder 1.5.53: GPL-3.0-or-later (see its `SOURCE.txt` / `LICENSE`;
  built from https://github.com/truckermudgeon/maps.git at d56d0e3 + truckdash.patch).
- TruckSim Maps navigation sources in `roaddeck/vendor/trucksim-maps`: GPL-3.0.
- The map DATA produced by TruckDash (route-graph bins, Cities.json, POIs,
  local_ets2.pmtiles) is read by our own code. Our research code in
  `research/map/src` was written after reading TruckDash's GPL-3.0-or-later
  frontend for format/projection details; treat it as GPL-3.0-or-later-compatible
  and keep the GPL text (`research/map/LICENSE-GPL-3.0-or-later.txt`) with it if
  redistributed.
- Map style JSON (style-light.json / style-dark.json) is original work, inspired
  by the general look of Yandex Maps and by TruckDash's layer schema.
