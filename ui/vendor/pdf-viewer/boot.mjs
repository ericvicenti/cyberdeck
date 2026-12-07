// Only the embedding Cyberdeck document can supply the PDF. Opening the
// viewer shell itself must never load a sample or a query-selected file.
if (window.parent === window || location.search || location.hash ||
    !window.frameElement?.hasAttribute("data-cyberdeck-pdf-viewer")) {
  document.body.textContent = "Open this document from Cyberdeck.";
} else {
  const blockReplacement = event => {
    if (event.type === "drop" || event.type === "change" && event.target instanceof HTMLInputElement && event.target.type === "file" && event.target.id === "fileInput" ||
        event.type === "keydown" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  for (const type of ["drop", "change", "keydown"]) document.addEventListener(type, blockReplacement, true);
  const openButton = document.getElementById("secondaryOpenFile");
  if (openButton) { openButton.hidden = true; openButton.disabled = true; openButton.style.display = "none"; }
  await import("../build/pdf.mjs");
  await import("./viewer.mjs");
}
