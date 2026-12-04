# Frozen test samples

`export-v<N>.json` is an export file exactly as version N of the app wrote it (made-up data: a small cut of the example hospital). The upgrade tests (`tests/unit/migrate-226.test.mjs`) load it to prove an old file still imports.

**Never regenerate or edit these files**, by hand or by a script. A sample that follows the app's changes no longer proves anything about old files. When the export version goes up, add a new `export-v<N+1>.json` beside the old ones and keep them all.
