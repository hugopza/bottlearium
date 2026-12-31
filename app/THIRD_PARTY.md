The full texts of the licences are in `/llicencies.txt` of the published site, made by `scripts/pages.mjs` on building.

# Third-party components of the label reader

The reader runs entirely in the browser. Everything is served from the app's own origin.

| Component | Use | Licence | Source |
| --- | --- | --- | --- |
| onnxruntime-web and onnxruntime-common 1.31.1 (Microsoft) | Model runtime (WebAssembly) | MIT | https://github.com/microsoft/onnxruntime |
| PP-OCRv5_mobile_det (PaddlePaddle), revision `e6f4fa85` | Finds text in the photo | Apache-2.0 | https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx |
| latin_PP-OCRv5_mobile_rec (PaddlePaddle), revision `89d3a50e` | Reads the text | Apache-2.0 | https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx |

The models are not stored in this repository. `npm run models` downloads them into `public/models/` and checks their
SHA-256. `dict.json` is generated from the recognizer's `inference.yml`.

Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0

# Photos of the example profiles

Views cut from these panoramas of Poly Haven, all CC0. The people, places and bottles of the examples are fictional.

| Files in `public/examples/` | Source |
| --- | --- |
| `terrace.webp`, `pergola.webp` | https://polyhaven.com/a/st_blaize_cafe_02 |
| `deck.webp` | https://polyhaven.com/a/st_blaize_cafe_01 |
| `harbour.webp`, `street.webp` | https://polyhaven.com/a/vignaioli |
| `dinner.webp` | https://polyhaven.com/a/warm_restaurant_night |
| `patio.webp` | https://polyhaven.com/a/qwantani_patio |
| `garden.webp` | https://polyhaven.com/a/lythwood_terrace |
| `river.webp` | https://polyhaven.com/a/nkuhlu |

# Third-party components of the bottle's look

Finding the bottle in the photo also runs in the browser, on the same onnxruntime-web.

| Component | Use | Licence | Source |
| --- | --- | --- | --- |
| U2-Net, small version (`u2netp`), by Xuebin Qin and others | Separates the bottle from the background | Apache-2.0 | https://github.com/xuebinqin/U-2-Net |
| ONNX conversion of `u2netp` published by rembg (Daniel Gatis), release `v0.0.0` | The file that is downloaded, as `public/models/bottle.onnx` | MIT (rembg) | https://github.com/danielgatis/rembg |

`npm run models` downloads it too and checks its SHA-256.

# Third-party components of the 3D cellar

| Component | Use | Licence | Source |
| --- | --- | --- | --- |
| three 0.188.0 | WebGL renderer | MIT | https://github.com/mrdoob/three.js |
| White Sandstone Blocks 02 (Poly Haven) | `public/tex/wall_*`; cut and rearranged in `public/tex/vault_*` | CC0 | https://polyhaven.com/a/white_sandstone_blocks_02 |
| Large Floor Tiles 02 (Poly Haven) | Cut and rearranged in `public/tex/floor_*` | CC0 | https://polyhaven.com/a/large_floor_tiles_02 |
| Dark Wood (Poly Haven) | Recoloured in `public/tex/wood_*` | CC0 | https://polyhaven.com/a/dark_wood |

`public/tex/picture.webp`, `public/cellar.webp`, `public/example-*.webp` (views of this cellar), everything in `public/cellar/`, the bottles and their neutral labels are made by this project,
with the scripts in `tools/cellar/` and the code in `src/cellar3d/`.

CC0: https://creativecommons.org/publicdomain/zero/1.0/

# Third-party components of the map

Loaded only when somebody opens a map. Until then the app does not contact any of these services.

| Component | Use | Licence or terms | Source |
| --- | --- | --- | --- |
| maplibre-gl 6.23.1 | Draws the map; served from the app's own origin | BSD-3-Clause | https://github.com/maplibre/maplibre-gl-js |
| OpenFreeMap, public instance | Map tiles and fonts, with a style of our own | [Terms](https://openfreemap.org/tos/), no guarantee of service | https://openfreemap.org |
| OpenMapTiles | Schema of the tiles | Attribution required, shown on the map | https://openmaptiles.org |
| OpenStreetMap | Data of the map and of the search | [ODbL](https://www.openstreetmap.org/copyright), attribution shown on the map | https://www.openstreetmap.org |
| Photon, public server of komoot | Search of places and names of points | Only occasional searches; a larger app needs its own server | https://github.com/komoot/photon |

# Third-party components of the interface and of the accounts

| Component | Use | Licence | Source |
| --- | --- | --- | --- |
| react and react-dom 19.3.1 (Meta) | The interface | MIT | https://github.com/facebook/react |
| @supabase/supabase-js 2.121.0 | Signing in and syncing; loaded only when a server is configured | MIT | https://github.com/supabase/supabase-js |

# Style of the maps

| File | Licence | Source |
| --- | --- | --- |
| `src/place/liberty.json`: Liberty, by OpenFreeMap, an unmodified copy of 31 December 2026 | BSD-3-Clause (code), CC BY 3.0 (design) and MIT (changes of OpenFreeMap) | https://tiles.openfreemap.org/styles/liberty, https://github.com/hyperknot/openfreemap-styles, from https://github.com/maputnik/osm-liberty |

`src/place/style.ts` adapts it. Tiles, letters, icons (Maki, CC0) and relief (Natural Earth, public domain) are loaded from OpenFreeMap.
