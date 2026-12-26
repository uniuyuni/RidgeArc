# Far terrain: out to where the highest mountain sinks below the horizon

Owner, 2026-12-25: 「地平線が隠れるまでぐらい」. Until now every ray stopped at 70 km, so
Fuji was missing from the Miura peninsula, Tokyo or Chiba (80–150 km), in the picture and
in the checks whether the sun is hidden.

## Range
- Per observer: the eye's sea horizon plus the distance at which 3,776 m sinks below it,
  with the app's curvature (d²/2R, no refraction, as everywhere else in the app):
  `dmax = √(2R·eye) + √(2R·3776)`. 28 m eye: 19 + 219 = 238 km; Takao (600 m): 87 + 219 =
  306 km. Capped at 342.4 km (the last sample).
- With standard refraction (k = 0.13) the distances would be about 7 % longer
  (`R/(1−k)`): 255 km and 328 km; not used, so the app stays consistent with its checks.

## Samples (one distance list for every observer)
- Unchanged to 70 km (1035 samples).
- 70.5–150 km every 500 m (160), 150.8–342.4 km every 800 m (240): 1435 in all.
- Beyond `dmax` a sample is not read (height 0: below the horizon whatever it is).
- The rest read the z9 DEM (one pixel ≈ 250 m) to 150 km and z8 (≈ 500 m) beyond: few
  tiles, as the network is the cost. A sample within 300 m of the height needed to show
  above the horizon there, `(d − √(2R·eye))² / 2R`, that is also a crest along its ray
  (no higher neighbour) is read again at a third of a step either side and keeps the
  highest, so a summit between samples is not cut down. The eye includes a 50 m margin.
- No data (open sea): the sea (NaN), as before.
- Tried and dropped: a z8 coarse pass with a z11 read (slower: two passes of tiles);
  skipping directions hidden behind nearer mountains (not deterministic while near and far
  are read in parallel by part workers); a five-point read across every step (cost).
- Fuji summit, direct calculation vs the app (azimuth / altitude): Chiba 127.8 km
  258.01/1.116 vs 258.00/1.113; Tocho 94.6 km 247.54/1.835 vs 247.51/1.823; Miura 84.7 km
  287.05/2.169 vs 287.49/2.151; Tsukuba (872 m) 157.2 km 232.71/0.351 vs 232.75/0.313
  (the summit falls between 0.25° rays, ~685 m apart there).

## Summits at their real place (Diamond Fuji)
- The skyline is a line through the 0.25° rays; a summit between two rays was cut down and
  moved to a ray (Fuji from Miura 0.44° off, from Tsukuba 0.04° low; the old version was
  74 s late on the Diamond Fuji time from Miura).
- After the rays are in, the skyline's prominent local maxima past 15 km (up to 32, at
  least 0.02° above the line within ±1°) are searched in the DEM around the crest (to the
  neighbouring rays across, ±max(1 km, 1.2 % of the distance) along; z13 under 50 km, z12
  beyond: half a pixel under 0.03°) for the pixel of the highest angle. Each becomes a
  vertex of the skyline at its own azimuth (`profile.peaks`, core `horizonAt`, used only
  where it stands above the line): checks, the date search and the "ridge" button use it.
  Stored with the refined rays (ray model v4).
- The fine rays (picture) read, around each such summit, the highest DEM point of each
  sample's cell (half a step along, half a fine ray across) at the same zoom.
- Measured against the 10 m DEM (apparent top near Fuji; from Tokyo and Takao it is
  Hakusan-dake, 3,756 m, which stands higher there than Kengamine): app top az/alt within
  0.01° / 0.004° at Miura, Tsukuba, Chiba, Tocho, Takao; at Kengamine's azimuth the skyline
  is within 0.011° and the picture within 0.007°. Diamond Fuji from Miura, 2027-08-12 and
  05-01: the time from the app's summit is within 1 s of the direct one.
- Cost: about 0.35 s more on the first open (alongside the ridge refinement).

## Everything on the same distances
- Terrain worker (0.25° rays, part workers, stored rays: the ray model's fingerprint
  includes the bands, so stored rays are rebuilt), fine 0.05° rays (same far reading).
- GPU grid: 1435 columns (distAt / stepAt / distIndex, the shadow table).
- The previous drawing, the checks (horizon, sun hidden) and search use the profile made
  from the rays, so they follow; peak names to `dmax`.
- Crisp faces stay within their ±80 km table (about 76 km used); farther land has smooth
  shading only. The snow line's teeth fade out between 40 and 90 km (steps there are
  hundreds of metres). Distance colour spans to 400 km. 3D terrain (trial) keeps its 70 km.
- Search adds samples every 1 km to 150 km and every 1.5 km beyond, up to `dmax`; a
  missing height past 70 km counts as the sea, not as incomplete.

## Speed and memory
- Measured before and after: first open, reopen, small move. Goal: first open ≤ +20 %,
  memory ≤ +10 %. If the far part costs more, it is added after the 70 km picture (the
  near picture does not change when it comes), and checks treat the far part as pending
  meanwhile (nothing wrong is stored).

Measured (default scene, fresh profile, Mac load 25–55): first open 4.6 / 5.0 s against
4.1 / 3.9 s (about +20 %); reopen 0.4–0.6 s, unchanged. Main page heap 24.6 → 25.4 MB
(+3 %); worker heights and the GPU table grow with the columns, 1035 → 1435 (about +39 %,
computed: 11.9 → 16.5 MB, 35.8 → 49.6 MB). Accepted (coordinator 2026-12-25): the "70 km first,
far later" path is not built. With the summits: first open 5.4–5.7 s against 3.9–4.3 s
(about +30 %, Mac load 40–50).
