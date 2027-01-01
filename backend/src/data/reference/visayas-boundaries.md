# Visayas coverage boundaries

`visayas-region-boundaries.geojson` contains corrected outlines for Western
Visayas, Central Visayas and the Negros Island Region (NIR).
`nir-locality-boundaries.geojson` contains all 63 NIR cities and municipalities,
including Bacolod, using the codes in `psgc-localities-2025.json`.

The historical source is the same MIT-licensed PSA/NAMRIA-derived boundary release
used elsewhere in this app, pinned to `v2026.4.13.0` of
[barangay-boundaries-repository](https://github.com/bendlikeabamboo/barangay-boundaries-repository).
See `nir-boundaries.LICENSE` and each GeoJSON collection's provenance metadata.
The source geometry dates to 2023; regrouping it does not certify later local
boundary changes.

The [PSA composition](https://psa.gov.ph/classification/psgc/provinces/1800000000)
places Negros Occidental, including Bacolod, Negros Oriental and Siquijor in NIR.
The generator unions the three historical province polygons and Bacolod, then
subtracts this union from the historical Western and Central Visayas outlines.
Locality codes are mapped to current NIR codes only when they match the bundled
PSGC reference. The generator rejects missing or conflicting locality geometry.

To regenerate, download `regions.geojson`, `provinces.geojson`,
`municipalities.geojson`, `highly_urbanized_cities.geojson`,
`component_cities.geojson` and `independent_component_cities.geojson` from that
pinned release into one directory, then run:

```sh
node backend/scripts/generateNirBoundaries.mjs /path/to/snapshots
npm run test:maps
```

Both frontend map panels use the shared geography endpoint. It serves these
three regional outlines and NIR locality/province selections from bundled files,
including combined coverage requests. National responses replace the two old
Visayas outlines and add NIR. Tests check current PSGC membership, province
counts, inclusion of Bacolod, finite polygons, negligible shared-edge overlap,
offline selections and an 18-region national map.
