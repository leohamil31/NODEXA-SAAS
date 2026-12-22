import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { ColType, Report } from "./reports";

const show = (v: any, t: ColType) => {
  if (v == null || v === "") return "";
  if (t === "money") return (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  if (t === "number") return Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  if (t === "pct") return `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  if (t === "date") return String(v).slice(0, 10).split("-").reverse().join("/");
  return String(v);
};
const totals = (r: Report) => (r.columns.some((c) => c.sum) && r.rows.length ? Object.fromEntries(r.columns.map((c, i) => [c.key, c.sum ? r.rows.reduce((a, x) => a + (Number(x[c.key]) || 0), 0) : i === 0 ? "Total" : ""])) : null);

export async function toXlsx(r: Report & { period?: string }, company: string) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(r.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), { views: [{ state: "frozen", ySplit: 4 }] });
  ws.addRow([company]).font = { bold: true, size: 14 };
  ws.addRow([`${r.title}. ${r.period ?? ""}`]);
  ws.addRow([]);
  ws.addRow(r.columns.map((c) => c.label)).font = { bold: true };
  const cell = (v: any, t: ColType) => (v == null || v === "" ? null : typeof v === "string" && t !== "date" ? v : t === "money" ? v / 100 : t === "pct" ? v / 100 : t === "date" ? new Date(String(v).slice(0, 10) + "T00:00:00Z") : v);
  for (const row of r.rows) ws.addRow(r.columns.map((c) => cell(row[c.key], c.type)));
  const t = totals(r);
  if (t) ws.addRow(r.columns.map((c, i) => (i === 0 ? "Total" : c.sum ? { formula: `SUM(${ws.getColumn(i + 1).letter}5:${ws.getColumn(i + 1).letter}${r.rows.length + 4})`, result: cell(t[c.key], c.type) as number } : null))).font = { bold: true };
  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(45, Math.max(c.label.length + 3, 14, ...r.rows.slice(0, 200).map((x) => show(x[c.key], c.type).length + 2)));
    col.numFmt = { money: 'R$ #,##0.00;[Red]-R$ #,##0.00', number: "#,##0.###", pct: "0.0%", date: "dd/mm/yyyy", text: "@" }[c.type];
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function toPdf(r: Report & { period?: string }, company: string) {
  const pdf = await PDFDocument.create();
  const [font, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const known = new Set(font.getCharacterSet());
  const clean = (s: string) => [...s.normalize("NFC").replace(/[\u00a0\u202f]/g, " ")].map((ch) => (known.has(ch.codePointAt(0)!) ? ch : "?")).join("");
  const land = r.columns.length > 5, W = land ? 842 : 595, H = land ? 595 : 842, M = 40, size = 9;
  const fit = (s: string, w: number, f: PDFFont) => { let t = clean(s); if (f.widthOfTextAtSize(t, size) <= w) return t; while (t && f.widthOfTextAtSize(t + "...", size) > w) t = t.slice(0, -1); return t + "..."; };
  // Largura proporcional ao conteúdo de cada coluna.
  const need = r.columns.map((c) => Math.min(220, 12 + Math.max(bold.widthOfTextAtSize(clean(c.label), size), ...r.rows.slice(0, 300).map((x) => font.widthOfTextAtSize(clean(show(x[c.key], c.type)), size)), c.sum ? 70 : 0)));
  const k = (W - 2 * M) / need.reduce((a, b) => a + b, 0), widths = need.map((n) => n * k);
  let page = pdf.addPage([W, H]), y = H - M;
  const row = (vals: string[], f: PDFFont) => {
    let x = M;
    vals.forEach((v, i) => {
      const t = fit(v, widths[i] - 8, f), right = r.columns[i].type !== "text" && r.columns[i].type !== "date";
      page.drawText(t, { x: right ? x + widths[i] - 4 - f.widthOfTextAtSize(t, size) : x + 4, y, size, font: f, color: rgb(0.1, 0.12, 0.15) });
      x += widths[i];
    });
    page.drawLine({ start: { x: M, y: y - 5 }, end: { x: W - M, y: y - 5 }, thickness: 0.5, color: rgb(0.85, 0.87, 0.9) });
    y -= 17;
  };
  page.drawText(clean(company), { x: M, y: y - 6, size: 15, font: bold });
  page.drawText(clean(`${r.title}. ${r.period ?? ""}`), { x: M, y: y - 24, size: 10, font });
  y -= 50;
  const head = () => row(r.columns.map((c) => c.label), bold);
  head();
  for (const x of r.rows) {
    if (y < M + 30) { page = pdf.addPage([W, H]); y = H - M; head(); }
    row(r.columns.map((c) => show(x[c.key], c.type)), font);
  }
  if (!r.rows.length) page.drawText("Nenhum registro no período.", { x: M + 4, y, size, font });
  const t = totals(r);
  if (t) row(r.columns.map((c, i) => (i === 0 ? "Total" : c.sum ? show(t[c.key], c.type) : "")), bold);
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`Página ${i + 1} de ${pages.length}`, { x: M, y: 20, size: 8, font, color: rgb(0.4, 0.43, 0.48) }));
  return Buffer.from(await pdf.save());
}
