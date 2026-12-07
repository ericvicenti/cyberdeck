/** Original deterministic three-page PDF; no private/user document is read. */
export function navigationPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [10 0 R] /DR << /Font << /Helv 9 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>",
  ];
  for (let page = 1; page <= 3; page++) {
    const contents = `BT /F1 24 Tf 40 700 Td (Navigation fixture page ${page}) Tj 0 -32 Td (Navigation note) Tj ET\n`;
    objects.push(`<< /Type /Page /Parent 2 0 R ${page === 2 ? "/Annots [10 0 R 11 0 R]" : ""} /MediaBox [0 0 600 800] /Resources << /Font << /F1 9 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(`<< /Length ${contents.length} >>\nstream\n${contents}endstream`);
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objects.push("<< /Type /Annot /Subtype /Widget /FT /Tx /T (Fixture field) /Rect [20 500 260 535] /P 5 0 R /F 4 /V (Unedited) /DA (/Helv 12 Tf 0 g) >>");
  objects.push("<< /Type /Annot /Subtype /Text /Rect [30 430 55 455] /P 5 0 R /Contents (Fixture annotation) >>");
  let source = "%PDF-1.7\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(source.length); source += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) source += `${String(offset).padStart(10, "0")} 00000 n \n`;
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return source;
}
