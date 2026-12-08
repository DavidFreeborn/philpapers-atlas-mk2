# PhilPapers Atlas Mk2

Open the [website edition](https://www.davidpeterwallisfreeborn.com/fun/philpapers-atlas-mk2/) or [GitHub Pages edition](https://davidfreeborn.github.io/philpapers-atlas-mk2/). For the local edition, open **Open Atlas Mk2.cmd** or visit http://127.0.0.1:4328/ while the local server is running. Mk2 uses Alex Cline’s Dewey and Nemotron data and the map controls, styling and categorical association analyses from David Freeborn’s PhilPapers Atlas. It has its own project, launcher and build.

## Exploring the map

**Map colours** controls the colours of the papers. **Select groups from** lets you add and remove groups from other lenses while keeping the current colouring. A paper selected several ways counts once. Escape and Deselect clear the selection. Opening a group, feature, search result or neighbour preserves the camera. Use Locate on map, Fit selection or Reset view for an explicit camera change.

**Dewey** and **Nemotron** use the source’s 2D UMAPs. **Joint 3D** combines both layouts for the 72,018 papers present in both, with one unit of mean squared radius per layout. Three principal components of the resulting four coordinates retain 85.6% of their variance. Drag to orbit, Shift-drag to pan or use the arrow keys. Scroll or pinch to zoom. Each projection remembers its camera. The default framing uses the 1st and 99th percentiles on each displayed axis. Outlying papers remain accessible.

The default lens uses all 24 Dewey k-means groups. The 96- and 384-way lenses, subject categories and periods also colour every assigned group by default. The two O-means lenses start with the largest 64 plus any selected groups from that lens. Choose **Colour all** to display the full palette. Grey also identifies papers with missing metadata.

The map loads the paper title index before enabling hover. Move over a point for its title and active lens assignment on the first tooltip. Where the corpus supplies no title, the tooltip identifies the bibliographic record by ID. Click the point to pin those details in the inspector. Hover and selection share the same spatial index in 2D and 3D.

**SAE features** uses the same click-to-toggle selection as the categorical lenses. Select several features, including across catalogues, or combine them with clusters. Open a feature from **Selected groups** to edit its limit. Each input caps at that feature’s supplied example count. Activation colour shows the strongest score relative to the displayed range of each selected feature. Unlisted scores are unknown.

The feature list shows terms recurring in the supplied example titles, ranked by TF–IDF against the atlas title reference. Names and coverage counts for every feature load with the map. Selecting one reads its ranked examples from a compressed local file. The inspector preserves the original candidate label, how many features share it and any supplied title or subject candidates. SPECTER2 features with no mapped rows open as reference lists, with arXiv links for recognised paper IDs.

## Label evidence

The five cluster lenses contain 25,077 nonempty groups. The published PhilPapers category memberships supply informative subject tags for 46,691 papers. The importer combines synonymous and miscellaneous subheadings within a subject, excludes catch-all headings and counts each paper once per subject. For each group, it ranks subject terms by within-group frequency times smoothed inverse paper frequency. The 24-way lens has short candidate names based on those terms.

20,147 groups have direct tag evidence. For the other 4,930, the label explicitly identifies the broader group containing at least 60% of their papers, or marks the subject mix if none does. The inspector shows the overlap. The category and date lenses use their original names.

Selecting a group also samples up to six titles at evenly spaced positions among its member rows and ranks their unigrams and bigrams by TF–IDF. The reference document frequencies come from 62,973 distinct paper IDs with titles in [Alex Cline’s title and neighbour table](https://github.com/alexcasper/data_aieth/blob/a2e6eaba0635a9b592567b43e28478c367a1329a/pp.parquet). The inspector reads each sampled paper’s title from its verified atlas row. With three or more titles, a displayed term must appear in at least two of them. Paper titles from the older table are never assigned to Mk2 rows by position. The completed index can also support corpus-wide analysis of titles. The inspector retrieves an available abstract from the CPL Corpus Explorer when a paper is opened.

## Build and data

Language qualifiers use the full indexed title list for each cluster. The inspector gives the number of titles classified, each named language’s share and the corresponding atlas-wide share. A plain qualifier covers at least 75% of classified titles. A mixed group can carry a qualifier such as “many Chinese titles”. The same comparison is available for SAE features with fully mapped local example lists. Evidence concerns the written title or supplied opening line. A translated title, shared author or journal can influence the result.

To reproduce the language audit alone, install the two detector packages pinned in `requirements.txt` (tested with Python 3.10) and run `python scripts/title_languages.py` from the Mk2 folder. It reads the current local lookup manifest and assignments. It uses the bundled fastText model at score 0.70 or higher, with an agreeing reliable CLD2 result covering at least 80% of the text. The methodology page gives the group thresholds. The compressed results are linked from `public/data/lookups/manifest.json` and are regenerated when the lookup index is packed.

Use Node 22.13+ and Python 3.10+. The bundled snapshot is sufficient for a local build.

```powershell
npm ci
npm run build
python scripts/serve.py
```

The [standalone methodology](http://127.0.0.1:4328/methodology.html) includes data sources and citations. It also opens through the Methodology tab and can be read without JavaScript.

The full static snapshot contains the three map layouts, seven categorical lenses, 21 pairwise association scores, a paper ID and title index for all 138,083 rows, and complete local example lists and descriptors for all 12,177 SAE features. In a release published during indexing, a missing title or example list is retrieved from the source when opened. Indexed records work without a connection to the source. Full paper records, text and semantic search, and nearest-paper retrieval use the read-only [CPL Corpus Explorer](https://dawn.saiga-beaufort.ts.net/dewey/). SAE activation values are available only for the supplied examples.

To regenerate the whole snapshot, install `requirements.txt` and run `python scripts/import_data.py`. This performs a bulk read of the explorer. It stages the result before replacing the current data. For an existing map snapshot, `python scripts/index_lookup.py` collects the feature records and missing paper titles in a resumable SQLite cache. It uses up to four concurrent requests at no more than 12 starts per second, with backoff. The importer reuses full example titles or titles confirmed by paper ID in the reference table, then requests the outstanding individual paper records. An existing Mk1 search index can also confirm exact title and bibliographic ID matches using `--confirm-with path/to/search.json`. The same option accepts its source metadata workbook when `openpyxl` is installed. Mk1 row numbers do not enter the index. Some records supply only a first-line excerpt. Where the source supplies neither a title nor an excerpt, the atlas shows the paper ID.

`python scripts/pack_lookup.py` builds the compressed paper index, the feature catalogue and shards of up to 64 example lists. Only a complete, validated set gets a new manifest. For a single end-to-end local refresh, run `python scripts/refresh_lookup.py`. It collects and packs the indexes, verifies the data and runs the offline Chrome checks on a staged build before switching the local site to the new version. The label and projection code is in `scripts/derive.py`. The feature descriptors use `app/rankTerms.ts` and the reference frequencies from `scripts/title_vocabulary.py`.

## Verification

For an interim release with records still being indexed, run `python tests/validate_snapshot.py --allow-pending`. This checks the pending markers, row alignment, lookup hashes, language-audit totals and every available feature shard. The default check below requires a complete index.

Run `python tests/validate_snapshot.py` to check row alignment, membership counts, label evidence, three-dimensional coordinates, associations and every local SAE feature, content hash and paper ID. With the local server running and Chrome installed, run `node tests/browser.cjs` to test the rendered WebGL map, first-hover titles, offline feature browsing across all 14 catalogues, camera stability, keyboard controls, feature limits, cross-lens selections, retrieval, comparisons and responsive layouts.
