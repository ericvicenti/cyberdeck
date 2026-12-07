# Mozilla PDF.js viewer

The archive contains the unmodified generic viewer HTML, CSS, JavaScript,
translations and license from Mozilla’s [PDF.js 6.4.299 distribution](https://github.com/mozilla/pdf.js/releases/tag/v6.4.299).
The renderer, worker, images, fonts, maps and decoders come from the matching
pinned npm package. The build extracts the local archive with tar. The browser
loads its viewer and document resources from Cyberdeck.

For an upgrade, take the three web/viewer files, the complete web/locale tree
and LICENSE from the corresponding official generic release. Check both the
form/annotation fixture and the original-file browser suite before updating the
version and archive digest in the build.

The build inserts the small find-selection method into the pinned controller and emits a page-text-ready event. This lets a shared search select its exact occurrence once indexing reaches that page. The archive stays reproducible and the build checks both insertion points.
