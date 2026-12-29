# 64° North — Phase 8: Urban Planning

Open the **Urban Planning** map icon on the Reykjavík tool rail. Choose Land use, Housing or Both; filter land-use categories, select source housing records, click the map to inspect, and focus a specific polygon. Close to return to the normal city. The planning tool switches to daylight model temporarily and clears active physics and building-use overlays to avoid confusing multiple classifications.

This release does not require a new tile archive. Run against the Phase 7 municipal-enhanced dataset (or earlier compatible city tiles). The planning snapshot is shipped with the source code. The visualization does not introduce projected buildings or simulate future development. Source fields can be incomplete, and a project may be completed, in construction or in an earlier planning stage.

The planning textures use nearest-neighbor categorical IDs, not height displacement or a coplanar floating plane. This preserves ground and building geometry and avoids overlay z-fighting. A 4 m inner-city raster replaces 16 m region pixels where available; the picker uses the same ID pixels. Small and overlapping polygons may be hidden by rasterization, although in-extent records remain in the project chooser.

See [source and reuse notes](../cities/reykjavik/DATA_SOURCES.md). The detailed municipal 3D scene, elevation model, LiDAR and individually authored landmark models require separate verification/permission before integration.
