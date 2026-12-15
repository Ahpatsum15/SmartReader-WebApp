function buildSampleScientificPdf() {
  const escapePdf = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const page1Stream = [
    'BT',
    '/F1 9 Tf 1 0 0 1 72 758 Tm (arXiv:2501.04192v2 [cs.LG] Preprint - Under Review) Tj',
    '/F2 19 Tf 1 0 0 1 72 720 Tm (Adaptive Attention Scaling for Long-Context) Tj',
    '/F2 19 Tf 1 0 0 1 72 698 Tm (Scientific Document Understanding) Tj',
    '/F1 11 Tf 1 0 0 1 72 672 Tm (Elena Vance, Marcus Chen, Priya Ramanathan) Tj',
    '/F2 12 Tf 1 0 0 1 72 640 Tm (Abstract) Tj',
    '/F1 10 Tf 1 0 0 1 72 622 Tm (We present Adaptive Attention Scaling \\(AAS\\), a lightweight mechanism for) Tj',
    '/F1 10 Tf 1 0 0 1 72 608 Tm (processing multi-column academic manuscripts with linear memory growth.) Tj',
    '/F1 10 Tf 1 0 0 1 72 594 Tm (Across 4 benchmark suites, AAS lowers memory overhead by 62%.) Tj',
    '/F2 13 Tf 1 0 0 1 72 556 Tm (1. Introduction) Tj',
    '/F1 10 Tf 1 0 0 1 72 538 Tm (Reading long scientific papers requires rapid navigation across dense) Tj',
    '/F1 10 Tf 1 0 0 1 72 524 Tm (mathematical derivations, multi-column layouts, and cross-referenced) Tj',
    '/F1 10 Tf 1 0 0 1 72 510 Tm (figures. Standard viewers often misidentify headers as titles.) Tj',
    '/F2 11 Tf 1 0 0 1 72 478 Tm (1.1. Motivation and Contributions) Tj',
    '/F1 10 Tf 1 0 0 1 72 460 Tm (Our contributions are three-fold: structure-aware chunking, normalized) Tj',
    '/F1 10 Tf 1 0 0 1 72 446 Tm (spectral attention weights, and fast table-of-contents recovery.) Tj',
    'ET'
  ].join('\n');

  const page2Stream = [
    'BT',
    '/F2 13 Tf 1 0 0 1 72 740 Tm (2. Mathematical Formulation) Tj',
    '/F1 10 Tf 1 0 0 1 72 720 Tm (Given query matrix Q and key matrix K, the scaled attention weight is:) Tj',
    '/F1 11 Tf 1 0 0 1 92 694 Tm (A\\(Q, K\\) = softmax\\(Q * K^T / sqrt\\(d_k\\)\\)                    \\(1\\)) Tj',
    '/F2 11 Tf 1 0 0 1 72 662 Tm (Theorem 1 \\(Variance Normalization\\):) Tj',
    '/F1 10 Tf 1 0 0 1 72 646 Tm (If entries of Q and K have zero mean and unit variance, then) Tj',
    '/F1 10 Tf 1 0 0 1 72 632 Tm (Var\\(q^T k / sqrt\\(d_k\\)\\) = 1 for all embedding dimensions d_k >= 1.) Tj',
    '/F2 13 Tf 1 0 0 1 72 590 Tm (3. Experimental Evaluation) Tj',
    '/F1 10 Tf 1 0 0 1 72 572 Tm (Figure 1: Scaling latency across 10 to 200 PDF pages on Windows, macOS, and Linux.) Tj',
    '/F1 10 Tf 1 0 0 1 72 554 Tm (As shown in Figure 1, windowed page rendering keeps GPU memory flat.) Tj',
    'ET'
  ].join('\n');

  const page3Stream = [
    'BT',
    '/F2 13 Tf 1 0 0 1 72 740 Tm (4. Conclusion) Tj',
    '/F1 10 Tf 1 0 0 1 72 720 Tm (Adaptive Attention Scaling enables instant cross-platform paper analysis) Tj',
    '/F1 10 Tf 1 0 0 1 72 706 Tm (without external system binaries.) Tj',
    '/F2 13 Tf 1 0 0 1 72 666 Tm (References) Tj',
    '/F1 10 Tf 1 0 0 1 72 646 Tm ([1] Vaswani et al. Attention Is All You Need. NeurIPS, 2017.) Tj',
    '/F1 10 Tf 1 0 0 1 72 630 Tm ([2] Robertson and Zaragoza. The Probabilistic Relevance Framework: BM25. 2009.) Tj',
    'ET'
  ].join('\n');

  const objects = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>');
  objects.push('<< /Type /Pages /Kids [5 0 R 6 0 R 7 0 R] /Count 3 >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 8 0 R >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 9 0 R >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 10 0 R >>');
  objects.push(`<< /Length ${Buffer.byteLength(page1Stream)} >>\nstream\n${page1Stream}\nendstream`);
  objects.push(`<< /Length ${Buffer.byteLength(page2Stream)} >>\nstream\n${page2Stream}\nendstream`);
  objects.push(`<< /Length ${Buffer.byteLength(page3Stream)} >>\nstream\n${page3Stream}\nendstream`);
  objects.push('<< /Type /Outlines /First 12 0 R /Last 16 0 R /Count 5 >>');
  objects.push(`<< /Title (${escapePdf('1. Introduction')}) /Parent 11 0 R /Next 14 0 R /First 13 0 R /Last 13 0 R /Count 1 /Dest [5 0 R /XYZ 0 570 0] >>`);
  objects.push(`<< /Title (${escapePdf('1.1. Motivation and Contributions')}) /Parent 12 0 R /Dest [5 0 R /XYZ 0 490 0] >>`);
  objects.push(`<< /Title (${escapePdf('2. Mathematical Formulation')}) /Parent 11 0 R /Prev 12 0 R /Next 15 0 R /Dest [6 0 R /XYZ 0 750 0] >>`);
  objects.push(`<< /Title (${escapePdf('3. Experimental Evaluation')}) /Parent 11 0 R /Prev 14 0 R /Next 16 0 R /Dest [6 0 R /XYZ 0 600 0] >>`);
  objects.push(`<< /Title (${escapePdf('4. Conclusion & References')}) /Parent 11 0 R /Prev 15 0 R /Dest [7 0 R /XYZ 0 750 0] >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

module.exports = { buildSampleScientificPdf };
