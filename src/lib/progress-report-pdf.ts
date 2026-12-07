import { RECEIPT_PALETTES } from "@/lib/receipt-branding";

/** Conteúdo já traduzido e formatado; o PDF só desenha (sem cálculos nem textos próprios). */
export interface ProgressReportPdfModel {
  brand: string;
  heading: string;
  title: string;
  studentLabel: string;
  studentName: string;
  periodLabel: string;
  periodText: string;
  lessonsLabel: string;
  lessonsText: string;
  criteriaTitle: string;
  criteriaHeaders: { criterion: string; average: string; lessons: string };
  criteria: Array<{ label: string; average: string; lessons: string; value: number | null }>;
  bodyTitle: string;
  body: string;
  footer: string;
}

const LAYOUT = {
  width: 210,
  height: 297,
  margin: 18,
  footerH: 14,
  line: 5.2,
  bodySize: 10.5,
} as const;

/** Relatório consolidado em A4 com a identidade Bloom (paleta verde dos documentos), com quebra de página. */
export async function renderProgressReportPdf(model: ProgressReportPdfModel) {
  const { jsPDF } = await import("jspdf");
  const P = RECEIPT_PALETTES.green;
  const { width: W, height: H, margin: M, footerH, line } = LAYOUT;
  const contentW = W - 2 * M;
  const bottom = H - footerH - 8;
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  doc.setProperties({ title: model.title, creator: model.brand });
  const lineFactor = line / (LAYOUT.bodySize * 0.3528);

  const paintPage = () => {
    doc.setFillColor(P.page);
    doc.rect(0, 0, W, H, "F");
    doc.setFillColor(P.accent);
    doc.rect(0, 0, W, 6, "F");
  };
  paintPage();
  let y = 0;
  const newPage = () => {
    doc.addPage();
    paintPage();
    y = 18;
  };
  const ensure = (h: number) => {
    if (y + h > bottom) newPage();
  };

  // Cabeçalho
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(P.accent);
  doc.text(model.brand.toUpperCase(), M, 17);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(P.muted);
  doc.text(model.heading, W - M, 17, { align: "right" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(P.accent);
  const titleLines = (doc.splitTextToSize(model.title, contentW) as string[]).slice(0, 3);
  doc.text(titleLines, M, 30, { lineHeightFactor: 1.15 });
  y = 30 + (titleLines.length - 1) * 8.2 + 7;
  doc.setDrawColor(P.border);
  doc.setLineWidth(0.3);
  doc.line(M, y, W - M, y);
  y += 6;

  // Dados: aluno, período, aulas avaliadas
  const facts = [
    [model.studentLabel, model.studentName],
    [model.periodLabel, model.periodText],
    [model.lessonsLabel, model.lessonsText],
  ];
  const colW = contentW / 3;
  facts.forEach(([label, value], i) => {
    const x = M + i * colW;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(P.muted);
    doc.text(label.toUpperCase(), x, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(P.text);
    doc.text((doc.splitTextToSize(value, colW - 4) as string[]).slice(0, 2), x, y + 5.5);
  });
  y += 19;

  // Tabela de critérios (cartão branco)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(P.accent);
  doc.text(model.criteriaTitle, M, y);
  y += 4;
  const rowH = 8.5,
    headH = 7.5;
  const tableH = headH + rowH * model.criteria.length;
  ensure(tableH + 4);
  doc.setFillColor(P.white);
  doc.setDrawColor(P.border);
  doc.roundedRect(M, y, contentW, tableH, 2.5, 2.5, "FD");
  const colAvg = M + contentW * 0.52,
    colBar = M + contentW * 0.66,
    colLessons = W - M - 3;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(P.muted);
  doc.text(model.criteriaHeaders.criterion.toUpperCase(), M + 4, y + 5);
  doc.text(model.criteriaHeaders.average.toUpperCase(), colAvg, y + 5);
  doc.text(model.criteriaHeaders.lessons.toUpperCase(), colLessons, y + 5, { align: "right" });
  let ry = y + headH;
  for (const row of model.criteria) {
    doc.setDrawColor(P.border);
    doc.line(M, ry, W - M, ry);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(P.text);
    doc.text(row.label, M + 4, ry + 5.6);
    doc.setFont("helvetica", row.value === null ? "normal" : "bold");
    doc.setTextColor(row.value === null ? P.muted : P.accent);
    doc.text(row.average, colAvg, ry + 5.6);
    // Barra proporcional à média registrada (1–5); sem média, nenhuma barra.
    const barW = colLessons - 22 - colBar;
    doc.setFillColor(P.border);
    doc.roundedRect(colBar, ry + 3.2, barW, 2.4, 1.2, 1.2, "F");
    if (row.value !== null) {
      doc.setFillColor(P.accent);
      doc.roundedRect(colBar, ry + 3.2, Math.max(2.4, (barW * row.value) / 5), 2.4, 1.2, 1.2, "F");
    }
    doc.setFont("helvetica", "normal");
    doc.setTextColor(P.muted);
    doc.text(row.lessons, colLessons, ry + 5.6, { align: "right" });
    ry += rowH;
  }
  y += tableH + 10;

  // Texto final revisado pelo professor
  ensure(14);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(P.accent);
  doc.text(model.bodyTitle, M, y);
  y += 6.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(LAYOUT.bodySize);
  doc.setTextColor(P.text);
  for (const paragraph of model.body.replace(/\r\n/g, "\n").split("\n")) {
    if (paragraph.trim() === "") {
      y += line * 0.6;
      continue;
    }
    const wrapped = doc.splitTextToSize(paragraph, contentW) as string[];
    for (const text of wrapped) {
      ensure(line);
      doc.text(text, M, y, { lineHeightFactor: lineFactor });
      y += line;
    }
  }

  // Rodapé em todas as páginas
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setFillColor(P.accent);
    doc.rect(0, H - footerH, W, footerH, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(P.accentText);
    doc.text(model.footer, M, H - footerH / 2 + 1.2);
    doc.text(`${i}/${pages}`, W - M, H - footerH / 2 + 1.2, { align: "right" });
  }
  return doc;
}
