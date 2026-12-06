// Builds the downloadable PDF report in the browser. Nothing is uploaded:
// the visitor's figures go straight from the page into the PDF file.
import { METRICS } from "./ratios.js";

const NAVY = [6, 30, 72], ORANGE = [242, 140, 40], MUTED = [71, 84, 103], LINE = [220, 228, 236], SOFT = [238, 243, 248];
const GROUPS = ["Income", "Balance Sheet", "Supply Chain"];

function loadScript(src) {
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error("Could not load " + src));
    document.head.append(s);
  });
}
async function libs() {
  if (!window.jspdf) await loadScript("vendor/jspdf.umd.min.js");
  if (!window.svg2pdf) await loadScript("vendor/svg2pdf.umd.min.js");
  return window.jspdf.jsPDF;
}
async function imageData(url) {
  const blob = await (await fetch(url)).blob();
  return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
}
// jsPDF's built-in fonts are Latin-1 only.
const clean = (s) => String(s ?? "").replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...").replace(/[^\x20-\xFF]/g, "");

export async function buildReport({ state, rows, median, lead, chartSvg, fmt, naReason, ranks, CONFIG }) {
  const jsPDF = await libs();
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 44;
  const yours = [...rows.filter((r) => r.you), ...rows.filter((r) => r.comp)].slice(0, 3);
  const peers = rows.filter((r) => !r.you && !r.comp);
  const date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const logo = await imageData("assets/iscs-logo.png").catch(() => null);
  let y = M;

  const setText = (rgb, size, style = "normal") => { doc.setTextColor(...rgb); doc.setFontSize(size); doc.setFont("helvetica", style); };
  const newPage = () => { doc.addPage(); y = M + 10; };
  const ensure = (h) => { if (y + h > H - 60) newPage(); };

  // ---- cover block ----
  if (logo) doc.addImage(logo, "PNG", M, y - 6, 150, 50);
  setText(MUTED, 9);
  doc.text("Free Financial Benchmarking Tool", W - M, y + 10, { align: "right" });
  doc.text(clean(`© Intelligent Supply Chain Solutions (ISCS)`), W - M, y + 23, { align: "right" });
  y += 62;
  doc.setDrawColor(...ORANGE); doc.setLineWidth(2); doc.line(M, y, W - M, y);
  y += 34;
  setText(NAVY, 22, "bold");
  const subject = yours.length ? `${yours.map((r) => r.name).join(", ")} vs. ${state.industry} peers` : `${state.industry} peer benchmark`;
  const titleLines = doc.splitTextToSize(clean(subject), W - 2 * M);
  doc.text(titleLines, M, y);
  y += titleLines.length * 26;
  setText(MUTED, 11);
  doc.text(clean(`Financial Benchmarking Report  |  Fiscal year ${state.year}  |  ${peers.length} public companies  |  ${date}`), M, y);
  y += 18;
  if (lead.name) { doc.text(clean(`Prepared for ${lead.name}${lead.position ? ", " + lead.position : ""}${lead.company ? ", " + lead.company : ""}`), M, y); y += 18; }

  // ---- headline ----
  if (yours.length && yours[0].you) {
    const you = yours[0];
    let better = 0, total = 0;
    for (const k of Object.keys(METRICS)) {
      if (k === "revenue") continue;
      const v = you.r[k], m = median[k];
      if (v == null || m == null) continue;
      total++;
      if (METRICS[k].higherIsBetter ? v > m : v < m) better++;
    }
    y += 10;
    doc.setFillColor(...SOFT); doc.roundedRect(M, y, W - 2 * M, 54, 6, 6, "F");
    setText(NAVY, 15, "bold");
    doc.text(clean(`${you.name} beats the industry median on ${better} of ${total} ratios.`), M + 16, y + 23);
    setText(MUTED, 10);
    doc.text("Ratios are ranked against the selected public peers. Rank 1 is best.", M + 16, y + 40);
    y += 72;
  } else {
    y += 8;
  }

  // ---- tables ----
  const cols = yours.length
    ? [{ h: "Metric", w: 0.34 }, ...yours.map((r) => ({ h: r.name, w: 0.44 / yours.length })), { h: "Industry median", w: 0.22 }]
    : [{ h: "Metric", w: 0.34 }, { h: "Industry median", w: 0.22 }, { h: "Best performer", w: 0.44 }];
  const tw = W - 2 * M;
  for (const g of GROUPS) {
    const keys = Object.keys(METRICS).filter((k) => METRICS[k].group === g);
    ensure(40 + keys.length * 30);
    setText(NAVY, 13, "bold");
    doc.text(g, M, y);
    y += 10;
    // header
    doc.setFillColor(...NAVY); doc.rect(M, y, tw, 22, "F");
    setText([255, 255, 255], 9, "bold");
    let x = M;
    for (const c of cols) { doc.text(doc.splitTextToSize(clean(c.h), c.w * tw - 10)[0], x + 6, y + 14); x += c.w * tw; }
    y += 22;
    keys.forEach((k, i) => {
      const m = METRICS[k];
      const rk = ranks(k, rows);
      if (i % 2) { doc.setFillColor(...SOFT); doc.rect(M, y, tw, 28, "F"); }
      x = M;
      setText(NAVY, 9.5, "bold");
      doc.text(clean(m.label), x + 6, y + 12);
      setText(MUTED, 7.5);
      doc.text(m.higherIsBetter ? "Higher is better" : "Lower is better", x + 6, y + 22);
      x += cols[0].w * tw;
      const cells = yours.length
        ? yours.map((r) => {
            const v = r.r[k];
            return v == null ? [naReason(r.f, k), ""] : [fmt(v, m.unit), `Rank ${rk.rank(v)} of ${rk.of}`];
          }).concat([[fmt(median[k], m.unit) ?? "-", ""]])
        : (() => {
            const best = peers.filter((r) => r.r[k] != null).sort((a, b) => (m.higherIsBetter ? b.r[k] - a.r[k] : a.r[k] - b.r[k]))[0];
            return [[fmt(median[k], m.unit) ?? "-", ""], best ? [fmt(best.r[k], m.unit), best.name] : ["-", ""]];
          })();
      cells.forEach(([main, sub], ci) => {
        const c = cols[ci + 1];
        const isYou = yours.length && ci < yours.length;
        setText(isYou ? NAVY : MUTED, 10, isYou ? "bold" : "normal");
        doc.text(clean(main), x + 6, y + 12);
        if (sub) { setText(MUTED, 7.5); doc.text(doc.splitTextToSize(clean(sub), c.w * tw - 10)[0], x + 6, y + 22); }
        x += c.w * tw;
      });
      y += 28;
    });
    doc.setDrawColor(...LINE); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
    y += 24;
  }

  // ---- charts ----
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-10000px;top:0;width:560px";
  document.body.append(host);
  try {
    for (const [gi, g] of GROUPS.entries()) {
      if (gi === 0) ensure(260); else newPage();
      setText(NAVY, 16, "bold");
      doc.text(`${g} charts, FY ${state.year}`, M, y);
      setText(MUTED, 9);
      doc.text(clean("Bars are sorted best to worst. Orange is your company, dark blue is a competitor you added; the dashed line is the industry median."), M, y + 15);
      y += 34;
      for (const k of Object.keys(METRICS).filter((k) => METRICS[k].group === g)) {
        host.innerHTML = chartSvg(k, rows, { rowH: 14, barH: 9 });
        const svg = host.querySelector("svg");
        const m = METRICS[k];
        if (!svg) {
          ensure(40);
          setText(NAVY, 11, "bold"); doc.text(clean(m.label), M, y);
          setText(MUTED, 9); doc.text("No company reports this metric for this year.", M, y + 14);
          y += 34;
          continue;
        }
        const [, , vw, vh] = svg.getAttribute("viewBox").split(" ").map(Number);
        const w = (W - 2 * M) * 0.85, h = (vh / vw) * w;
        setText(MUTED, 8.5);
        const whyLines = doc.splitTextToSize(clean(`Why it matters: ${m.why}`), W - 2 * M);
        ensure(h + 34 + whyLines.length * 11);
        setText(NAVY, 11, "bold");
        doc.text(clean(`${m.label}  (${m.higherIsBetter ? "higher" : "lower"} is better)`), M, y);
        y += 13;
        setText(MUTED, 8.5);
        doc.text(whyLines, M, y);
        y += whyLines.length * 11 - 3;
        await doc.svg(svg, { x: M, y, width: w, height: h });
        y += h + 22;
      }
    }
  } finally {
    host.remove();
  }

  // ---- next step ----
  ensure(120);
  y += 6;
  doc.setFillColor(...NAVY); doc.roundedRect(M, y, W - 2 * M, 96, 8, 8, "F");
  setText([255, 255, 255], 15, "bold");
  doc.text("Want to know what's behind the numbers?", M + 18, y + 28);
  setText([201, 214, 227], 10);
  doc.text(doc.splitTextToSize("ISCS helps manufacturers and mining operations cut excess inventory, steady the plan and modernize procurement. A 30-minute discovery call shows where your gaps are worth the most.", W - 2 * M - 36), M + 18, y + 46);
  setText(ORANGE, 11, "bold");
  doc.textWithLink(clean(`Book a discovery call: ${CONFIG.contactUrl}  |  ${CONFIG.contactEmail}`), M + 18, y + 82, { url: CONFIG.contactUrl });

  // ---- footers ----
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.5); doc.line(M, H - 40, W - M, H - 40);
    setText(MUTED, 7.5);
    doc.text(clean("Free Financial Benchmarking Tool © Intelligent Supply Chain Solutions (ISCS)"), M, H - 27);
    doc.text("Data: annual reports filed with the SEC (EDGAR). For information only; not investment advice.", M, H - 16);
    doc.text(`Page ${i} of ${n}`, W - M, H - 27, { align: "right" });
  }

  const slug = (yours[0]?.name || state.industry).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  doc.save(`ISCS-Benchmark-${slug}-FY${state.year}.pdf`);
}
