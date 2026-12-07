import { CONFIG } from "./config.js";
import { METRICS, compute } from "./ratios.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LEAD_KEY = "iscs_fbt_lead";
const OWNER_KEY = "iscs_fbt_owner"; // set on David's own devices by the owner link
const SESSION_KEY = "iscs_fbt_session"; // one free session per sign-up; lasts until the tab closes
const ADDED_KEY = "iscs_fbt_added";

const INPUTS = [
  ["Income statement", [
    ["revenue", "Revenue"], ["cost_of_revenue", "Cost of revenue (COGS)"], ["sga", "SG&A expense"],
    ["operating_income", "Operating income"], ["dna", "Depreciation & amortization"],
    ["pretax_income", "Income before tax"], ["income_tax", "Income tax expense"], ["net_income", "Net income"],
  ]],
  ["Balance sheet", [
    ["total_assets", "Total assets"], ["current_assets", "Current assets"], ["inventory", "Inventory"],
    ["receivables", "Accounts receivable"], ["current_liabilities", "Current liabilities"],
    ["payables", "Accounts payable"], ["short_term_debt", "Short-term debt"], ["long_term_debt", "Long-term debt"],
    ["finance_leases", "Finance lease liabilities"], ["total_liabilities", "Total liabilities"],
    ["equity", "Shareholders' equity"],
  ]],
];

const state = { data: null, industry: null, year: null, peers: new Set(), group: "Income", added: [], sort: null };

// ---------- formatting ----------
function fmt(v, unit) {
  if (v == null) return null;
  if (unit === "pct") return (v * 100).toFixed(1) + "%";
  if (unit === "days") return Math.round(v).toLocaleString() + " days";
  if (unit === "x") return v.toFixed(2) + "x";
  if (unit === "usd") {
    const a = Math.abs(v);
    if (a >= 1e9) return "$" + (v / 1e9).toFixed(1) + "B";
    if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
    return "$" + Math.round(v);
  }
  return String(v);
}
function naReason(flags, key) {
  if (flags?.includes("negative_equity") && (key === "roe" || key === "debt_to_equity")) return "n/m (negative equity)";
  if (flags?.includes("negative_working_capital") && key === "wc_turns") return "n/m (negative working capital)";
  return "not reported";
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- leads ----------
function isOwner() { try { return localStorage.getItem(OWNER_KEY) === "1"; } catch { return false; } }
async function sendLead(payload) {
  if (!CONFIG.leadEndpoint) return true; // preview mode
  if (isOwner()) return true; // the owner's own use never emails anyone
  try {
    const res = await fetch(CONFIG.leadEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...CONFIG.leadExtra, ...payload }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
function lead() {
  try { return JSON.parse(localStorage.getItem(LEAD_KEY)); } catch { return null; }
}
function activity(kind, detail) {
  const l = lead() || {};
  sendLead({
    subject: `Benchmarking tool: ${l.company || "visitor"} ${kind}`,
    type: kind, detail, name: l.name, email: l.email, company: l.company, industry: state.industry, fiscal_year: state.year,
  });
}

function initGate() {
  const form = $("#leadForm");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const missing = ["name", "email", "phone", "company", "position"].filter((k) => !String(fd[k] || "").trim());
    if (missing.length) return ($("#leadError").textContent = "Please fill in every field.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fd.email)) return ($("#leadError").textContent = "Please enter a valid email address.");
    $("#leadError").textContent = "";
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    btn.textContent = "Opening…";
    const rec = { name: fd.name.trim(), email: fd.email.trim(), phone: fd.phone.trim(), company: fd.company.trim(), position: fd.position.trim(), contact_ok: fd.consent ? "Yes" : "No" };
    const ok = await sendLead({ subject: `New benchmarking tool sign-up: ${rec.company}`, type: "signup", ...rec, signed_up: new Date().toISOString() });
    if (!ok) {
      btn.disabled = false;
      btn.textContent = "Open the benchmarking tool";
      return ($("#leadError").textContent = "Something went wrong sending your details. Please try again.");
    }
    try { localStorage.setItem(LEAD_KEY, JSON.stringify(rec)); sessionStorage.setItem(SESSION_KEY, "1"); } catch {}
    openTool();
  });
}

// ---------- data helpers ----------
function industryCompanies() {
  return state.data.companies.filter((c) => c.industry === state.industry);
}
function rows() {
  const y = String(state.year);
  const out = industryCompanies()
    .filter((c) => state.peers.has(c.ticker) && c.years[y])
    .map((c) => ({ id: c.ticker, name: c.company, ticker: c.ticker, r: c.years[y].r, f: c.years[y].f, you: false }));
  for (const a of state.added) {
    const yr = a.years[y];
    if (yr) out.push({ id: a.id, name: a.name, ticker: a.ticker || "", r: yr.r, f: yr.f, you: a.role === "you", comp: a.role !== "you" });
  }
  return out;
}
function ranks(key, list) {
  const hib = METRICS[key].higherIsBetter;
  const vals = [...new Set(list.map((r) => r.r[key]).filter((v) => v != null))].sort((a, b) => (hib ? b - a : a - b));
  const pos = new Map(vals.map((v, i) => [v, i + 1]));
  return { of: list.filter((r) => r.r[key] != null).length, rank: (v) => (v == null ? null : pos.get(v)) };
}
function median() {
  return state.data.medians?.[state.industry]?.[String(state.year)] || {};
}

// ---------- filters ----------
function initFilters() {
  const d = state.data;
  $("#industrySel").innerHTML = d.industries.map((i) => `<option>${esc(i)}</option>`).join("");
  $("#yearSel").innerHTML = [...d.years].reverse().map((y) => `<option value="${y}">FY ${y}</option>`).join("");
  state.industry = d.industries[0];
  state.year = d.years[d.years.length - 1];
  $("#industrySel").addEventListener("change", (e) => { state.industry = e.target.value; resetPeers(); render(); });
  $("#yearSel").addEventListener("change", (e) => { state.year = Number(e.target.value); render(); });

  const btn = $("#peerBtn"), menu = $("#peerMenu");
  btn.addEventListener("click", () => { menu.hidden = !menu.hidden; btn.setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !e.target.closest(".peer-picker")) { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); }
  });
  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-peers]");
    if (!b) return;
    state.peers = new Set(b.dataset.peers === "all" ? industryCompanies().map((c) => c.ticker) : []);
    renderPeerList();
    render();
  });
  $("#peerList").addEventListener("change", (e) => {
    if (e.target.checked) state.peers.add(e.target.value); else state.peers.delete(e.target.value);
    render();
  });
  resetPeers();
}
function resetPeers() {
  state.peers = new Set(industryCompanies().map((c) => c.ticker));
  renderPeerList();
}
function renderPeerList() {
  $("#peerList").innerHTML = industryCompanies()
    .sort((a, b) => a.company.localeCompare(b.company))
    .map((c) => `<label><input type="checkbox" value="${esc(c.ticker)}" ${state.peers.has(c.ticker) ? "checked" : ""}>${esc(c.company)} <span class="muted small">${esc(c.ticker)}</span></label>`)
    .join("");
}

// ---------- add your company ----------
function initAdd() {
  $("#ownFields").innerHTML = INPUTS.map(([title, fields]) =>
    `<h3>${title}</h3>` + fields.map(([k, label]) => `<label>${label}<input name="${k}" inputmode="decimal" autocomplete="off"></label>`).join("")
  ).join("");
  $("#addBtn").addEventListener("click", () => {
    const p = $("#addPanel");
    p.hidden = !p.hidden;
    if (!p.hidden) p.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  $$("[data-add]").forEach((b) => b.addEventListener("click", () => {
    $$("[data-add]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    $("#ownForm").hidden = b.dataset.add !== "own";
    $("#tickerForm").hidden = b.dataset.add !== "ticker";
  }));

  $("#ownForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const scale = Number(fd.scale) || 1;
    const raw = {};
    for (const [, fields] of INPUTS) for (const [k] of fields) {
      const v = String(fd[k] || "").replace(/[$,\s]/g, "");
      raw[k] = v === "" || Number.isNaN(Number(v)) ? null : Number(v) * scale;
    }
    if (raw.revenue == null) return alertInline("#ownForm", "Revenue is needed to compare.");
    for (const k of ["short_term_debt", "long_term_debt", "finance_leases"]) if (raw[k] == null) raw[k] = 0;
    const { ratios, flags } = compute(raw);
    const name = (fd.name || "").trim() || "Your company";
    const entry = { id: "own-" + Date.now(), name, kind: "own", role: "you", years: { [state.year]: { r: ratios, f: flags } } };
    state.added = state.added.filter((a) => !(a.kind === "own" && a.name === name));
    setYou(entry);
    state.added.push(entry);
    // The figures themselves are never stored or sent. ISCS is told only that the feature was used.
    activity("used Enter your own numbers", `FY ${state.year}, ${state.industry}`);
    $("#addPanel").hidden = true;
    render();
  });

  $("#tickerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#tickerMsg");
    const tfd = new FormData(e.target);
    const t = String(tfd.get("ticker") || "").trim().toUpperCase();
    const role = tfd.get("role") === "you" ? "you" : "competitor";
    if (!/^[A-Z0-9.\-]{1,10}$/.test(t)) return (msg.textContent = "Please enter a valid ticker symbol.");
    const inList = state.data.companies.find((c) => c.ticker === t);
    if (inList) {
      state.industry = inList.industry;
      $("#industrySel").value = inList.industry;
      resetPeers();
      msg.textContent = `${inList.company} is already in the ${inList.industry} list, now shown below.`;
      return render();
    }
    if (!CONFIG.tickerApi) return (msg.textContent = "Ticker lookup will be switched on when the tool launches. For now, use Enter your own numbers.");
    msg.textContent = "Looking it up on SEC EDGAR…";
    try {
      const res = await fetch(`${CONFIG.tickerApi}?ticker=${encodeURIComponent(t)}`);
      const body = await res.json();
      if (!res.ok || !body.years || !Object.keys(body.years).length) {
        msg.textContent = body.error || `${t} wasn't found on SEC EDGAR. If it's privately held, use Enter your own numbers.`;
        return;
      }
      state.added = state.added.filter((a) => a.ticker !== t);
      const entry = { id: "tkr-" + t, name: body.company || t, ticker: t, kind: "ticker", role, years: body.years };
      if (role === "you") setYou(entry);
      state.added.push(entry);
      saveAdded();
      activity("added ticker", `${t} (${role === "you" ? "their own company" : "competitor"})`);
      msg.textContent = `${body.company || t} added.`;
      render();
    } catch {
      msg.textContent = "The lookup service didn't respond. Please try again in a minute.";
    }
  });
}
// Only one company is "yours" (orange). Any earlier one becomes a competitor (blue).
function setYou(entry) {
  for (const a of state.added) if (a !== entry && a.role === "you") a.role = "competitor";
  entry.role = "you";
}
function syncRoleDefault() {
  const hasYou = state.added.some((a) => a.role === "you");
  const r = $(`#tickerForm input[name=role][value=${hasYou ? "competitor" : "you"}]`);
  if (r) r.checked = true;
}
function alertInline(form, text) {
  let p = $(form).querySelector(".form-error");
  if (!p) { p = document.createElement("p"); p.className = "form-error"; $(form).append(p); }
  p.textContent = text;
}
// Only public companies added by ticker are remembered between visits. Own numbers never are.
function saveAdded() {
  try { localStorage.setItem(ADDED_KEY, JSON.stringify(state.added.filter((a) => a.kind === "ticker"))); } catch {}
}
function loadAdded() {
  try { state.added = (JSON.parse(localStorage.getItem(ADDED_KEY)) || []).filter((a) => a.kind === "ticker").map((a) => ({ ...a, role: a.role === "you" ? "you" : "competitor" })); } catch { state.added = []; }
}

function renderChips() {
  $("#yourCos").innerHTML = state.added.map((a) => {
    const yrs = Object.keys(a.years).sort();
    const note = a.kind === "own" ? `FY ${yrs.join(", ")}` : "SEC data";
    const you = a.role === "you";
    const tag = you ? "Your company" : "Competitor";
    const swap = you ? "" : `<button type="button" class="chip-mine" data-mine="${esc(a.id)}" title="Show this as your company">Make mine</button>`;
    return `<span class="chip ${you ? "chip-you" : "chip-comp"}"><span class="chip-tag">${tag}</span>${esc(a.name)} <span class="muted small">${esc(note)}</span>${swap}<button type="button" aria-label="Remove ${esc(a.name)}" data-remove="${esc(a.id)}">&times;</button></span>`;
  }).join("");
  syncRoleDefault();
  $$("[data-mine]").forEach((b) => b.addEventListener("click", () => {
    const e = state.added.find((a) => a.id === b.dataset.mine);
    if (e) { setYou(e); saveAdded(); render(); }
  }));
  $$("[data-remove]").forEach((b) => b.addEventListener("click", () => {
    state.added = state.added.filter((a) => a.id !== b.dataset.remove);
    saveAdded();
    render();
  }));
}

// ---------- scorecard ----------
function renderTable() {
  const keys = Object.keys(METRICS).filter((k) => METRICS[k].group === state.group);
  const list = rows();
  const rk = Object.fromEntries(keys.map((k) => [k, ranks(k, list)]));
  const sortKey = keys.includes(state.sort) ? state.sort : keys[0];
  const hib = METRICS[sortKey].higherIsBetter;
  list.sort((a, b) => {
    const va = a.r[sortKey], vb = b.r[sortKey];
    if (va == null && vb == null) return a.name.localeCompare(b.name);
    if (va == null) return 1;
    if (vb == null) return -1;
    return hib ? vb - va : va - vb;
  });
  const med = median();
  const head = `<thead><tr><th scope="col">Company</th>${keys.map((k) => `<th scope="col" data-sort="${k}" aria-sort="${k === sortKey ? "descending" : "none"}">${esc(METRICS[k].label)}${k === sortKey ? " ▾" : ""}</th>`).join("")}</tr></thead>`;
  const medRow = `<tr class="median"><td>Industry median</td>${keys.map((k) => `<td>${fmt(med[k], METRICS[k].unit) ?? "—"}</td>`).join("")}</tr>`;
  const body = list.map((r) => `<tr class="${r.you ? "you" : r.comp ? "comp" : ""}"><td>${esc(r.name)}${r.ticker ? ` <span class="muted small">${esc(r.ticker)}</span>` : ""}</td>${keys.map((k) => {
    const v = r.r[k];
    if (v == null) return `<td class="na" title="${naReason(r.f, k)}">${naReason(r.f, k)}</td>`;
    return `<td>${fmt(v, METRICS[k].unit)}<span class="rank">#${rk[k].rank(v)} of ${rk[k].of}</span></td>`;
  }).join("")}</tr>`).join("");
  $("#scoreTable").innerHTML = head + `<tbody>${medRow}${body || `<tr><td colspan="${keys.length + 1}">No companies selected.</td></tr>`}</tbody>`;
  $$("#scoreTable [data-sort]").forEach((th) => th.addEventListener("click", () => { state.sort = th.dataset.sort; renderTable(); }));
  $("#scoreTitle").textContent = `${state.group} scorecard, FY ${state.year}`;
  $("#scoreNote").textContent = `${state.industry}: ${list.length} companies. Rank 1 is best. Click a column to sort.`;
}

// ---------- charts ----------
function quantile(sorted, q) {
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
const C = { orange: "#F28C28", comp: "#0E5A8A", peer: "#9FB3C8", navy: "#061E48", muted: "#475467", axis: "#C5D1DD" };
const txt = (you) => `font-family="Helvetica, Arial, sans-serif" font-size="11" fill="${you ? C.navy : C.muted}"${you ? ' font-weight="bold"' : ""}`;
const mine = (r) => r.you || r.comp;
export function chartSvg(key, list, opts = {}) {
  const m = METRICS[key];
  const hib = m.higherIsBetter;
  const withV = list.filter((r) => r.r[key] != null).sort((a, b) => (hib ? b.r[key] - a.r[key] : a.r[key] - b.r[key]));
  const missing = list.length - withV.length;
  if (!withV.length) return `<div class="empty">No company reports this metric for FY ${state.year}.</div>`;
  const vals = withV.map((r) => r.r[key]).sort((a, b) => a - b);
  const med = median()[key];
  // Robust axis: extreme outliers are clipped at the edge (tooltip shows the true value).
  const q1 = quantile(vals, 0.25), q3 = quantile(vals, 0.75), iqr = q3 - q1 || Math.abs(q3) || 1;
  let lo = Math.max(vals[0], q1 - 3 * iqr), hi = Math.min(vals[vals.length - 1], q3 + 3 * iqr);
  for (const r of withV) if (mine(r)) { lo = Math.min(lo, r.r[key]); hi = Math.max(hi, r.r[key]); }
  if (med != null) { lo = Math.min(lo, med); hi = Math.max(hi, med); }
  lo = Math.min(0, lo); hi = Math.max(0, hi);
  if (hi === lo) hi = lo + 1;

  const W = 560, labelW = 170, valueW = 70, padR = 4, rowH = opts.rowH || 20, barH = opts.barH || 12, top = 18;
  const plotW = W - labelW - valueW - padR;
  const x = (v) => labelW + ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * plotW;
  const x0 = x(0);
  const H = top + withV.length * rowH + 6;
  const rk = ranks(key, list);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.label)} by company, FY ${state.year}">`;
  // zero baseline
  s += `<line x1="${x0}" x2="${x0}" y1="${top - 4}" y2="${H - 4}" stroke="${C.axis}" stroke-width="1"/>`;
  withV.forEach((r, i) => {
    const v = r.r[key], y = top + i * rowH;
    const xa = Math.min(x0, x(v)), w = Math.max(Math.abs(x(v) - x0), 2);
    const clipped = v > hi || v < lo;
    const fill = r.you ? C.orange : r.comp ? C.comp : C.peer;
    const maxLen = opts.rowH ? 22 : 26;
    const name = r.name.length > maxLen ? r.name.slice(0, maxLen - 1) + (opts.rowH ? "." : "…") : r.name;
    const rad = 4;
    // bar with rounded data end only (square at baseline)
    const right = v >= 0;
    const path = right
      ? `M${xa},${y + (rowH - barH) / 2} h${Math.max(w - rad, 0)} q${rad},0 ${rad},${rad} v${barH - 2 * rad} q0,${rad} -${rad},${rad} h-${Math.max(w - rad, 0)} z`
      : `M${xa + w},${y + (rowH - barH) / 2} h-${Math.max(w - rad, 0)} q-${rad},0 -${rad},${rad} v${barH - 2 * rad} q0,${rad} ${rad},${rad} h${Math.max(w - rad, 0)} z`;
    const tipText = `${r.name}${r.ticker ? " (" + r.ticker + ")" : ""}|${fmt(v, m.unit)} · rank ${rk.rank(v)} of ${rk.of}`;
    s += `<g class="row" data-tip="${esc(tipText)}">`;
    s += `<rect class="hit" x="0" y="${y}" width="${W}" height="${rowH}" fill="transparent"/>`;
    s += `<text x="${labelW - (opts.rowH ? 12 : 8)}" y="${y + rowH / 2 + 4}" text-anchor="end" ${txt(mine(r))}>${esc(name)}</text>`;
    s += `<path class="bar" d="${path}" fill="${fill}"/>`;
    if (clipped) s += `<text x="${right ? x(v) - 10 : x(v) + 4}" y="${y + rowH / 2 + 4}" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="bold" fill="#FFFFFF">&gt;</text>`;
    if (mine(r) || clipped) {
      const lx = right ? Math.max(x(v), x0) + 6 : Math.min(x(v), x0) - 6;
      s += `<text x="${lx}" y="${y + rowH / 2 + 4}" text-anchor="${right ? "start" : "end"}" ${txt(mine(r))}>${esc(fmt(v, m.unit))}</text>`;
    }
    s += `</g>`;
  });
  if (med != null) {
    const xm = x(med);
    s += `<line x1="${xm}" x2="${xm}" y1="${top - 6}" y2="${H - 4}" stroke="${C.navy}" stroke-width="2" stroke-dasharray="4 3"/>`;
    s += `<text x="${xm}" y="${top - 8}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="11" font-weight="bold" fill="${C.navy}">Median ${esc(fmt(med, m.unit))}</text>`;
  }
  s += `</svg>`;
  if (missing) s += `<p class="sub">${missing} ${missing === 1 ? "company doesn't" : "companies don't"} report this metric.</p>`;
  return s;
}
function renderCharts() {
  const keys = Object.keys(METRICS).filter((k) => METRICS[k].group === state.group);
  const list = rows();
  $("#charts").innerHTML = keys.map((k) => {
    const m = METRICS[k];
    const better = m.higherIsBetter ? "Higher is better" : "Lower is better";
    return `<figure class="chart"><h3>${esc(m.label)}</h3><p class="sub">FY ${state.year} · ${better}</p><p class="why"><strong>Why it matters:</strong> ${esc(m.why)}</p>${chartSvg(k, list)}</figure>`;
  }).join("");
}
function initTooltip() {
  const tip = $("#tip");
  document.addEventListener("mousemove", (e) => {
    const g = e.target.closest?.("[data-tip]");
    if (!g) { tip.hidden = true; return; }
    const [a, b] = g.dataset.tip.split("|");
    tip.innerHTML = `<b>${esc(a)}</b>${esc(b)}`;
    tip.hidden = false;
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(e.clientX + pad, innerWidth - w - 8) + "px";
    tip.style.top = Math.min(e.clientY + pad, innerHeight - h - 8) + "px";
  });
}

// ---------- PDF report ----------
async function downloadReport() {
  const btn = $("#pdfBtn");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Building report…";
  try {
    const { buildReport } = await import("./report.js");
    await buildReport({ state, rows: rows(), median: median(), lead: lead() || {}, chartSvg, fmt, naReason, ranks, CONFIG });
    activity("downloaded the PDF report", `FY ${state.year}, ${state.industry}`);
  } catch (e) {
    console.error(e);
    alertInline("#reportBar", "The report couldn't be created in this browser. Please try again.");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ---------- shell ----------
function render() {
  const n = state.peers.size, total = industryCompanies().length;
  $("#peerBtn").textContent = n === total ? `All ${total} companies` : `${n} of ${total} companies`;
  renderChips();
  renderTable();
  renderCharts();
}
function initTabs() {
  $$("#groupTabs [data-group]").forEach((b) => b.addEventListener("click", () => {
    $$("#groupTabs [data-group]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    state.group = b.dataset.group;
    state.sort = null;
    render();
  }));
}
async function openTool() {
  $("#gate").hidden = true;
  $("#tool").hidden = false;
  window.scrollTo(0, 0);
  if (!state.data) {
    const res = await fetch(CONFIG.dataUrl);
    state.data = await res.json();
    $("#asOf").textContent = `Last refreshed ${new Date(state.data.generated).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}.`;
    loadAdded();
    initFilters();
    initAdd();
    initTabs();
    initTooltip();
    $("#pdfBtn").addEventListener("click", downloadReport);
  }
  render();
}

for (const id of ["siteLink"]) $("#" + id).href = CONFIG.siteUrl;
$("#againEmail").textContent = CONFIG.contactEmail;
for (const id of ["contactLink", "ctaLink", "againLink"]) $("#" + id).href = CONFIG.contactUrl;
$("#yr").textContent = new Date().getFullYear();
initGate();
function inSession() { try { return sessionStorage.getItem(SESSION_KEY) === "1"; } catch { return false; } }
function showReturn() {
  const l = lead() || {};
  $("#gate").hidden = true;
  $("#tool").hidden = true;
  $("#again").hidden = false;
  $("#againName").textContent = l.name ? `, ${l.name.split(" ")[0]}` : "";
  activity("returned to the tool", "Shown the book-a-call screen");
}
$("#codeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = String(new FormData(e.target).get("code") || "").trim().toUpperCase();
  if (CONFIG.rerunCode && code === CONFIG.rerunCode.toUpperCase()) {
    try { sessionStorage.setItem(SESSION_KEY, "1"); } catch {}
    activity("re-opened the tool with an access code", "");
    $("#again").hidden = true;
    openTool();
  } else {
    $("#codeMsg").textContent = "That code didn't work. Please check it or book a discovery call.";
  }
});
// Owner link: ?owner=<key> marks this device as the owner's. Only the key's hash is in config.
// Reset link: ?reset=1 clears everything this tool saved in this browser (sign-up, session,
// added companies, owner mode) so it starts again from the sign-up form.
function checkResetLink() {
  const url = new URL(location.href);
  if (!url.searchParams.has("reset")) return;
  try {
    for (const k of [LEAD_KEY, ADDED_KEY, OWNER_KEY]) localStorage.removeItem(k);
    sessionStorage.removeItem(SESSION_KEY);
  } catch {}
  url.searchParams.delete("reset");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}
async function checkOwnerLink() {
  const url = new URL(location.href);
  const key = url.searchParams.get("owner");
  if (key == null) return;
  url.searchParams.delete("owner");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  if (key === "off") { try { localStorage.removeItem(OWNER_KEY); } catch {} return; }
  if (!CONFIG.ownerKeyHash || !crypto?.subtle) return;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex === CONFIG.ownerKeyHash) { try { localStorage.setItem(OWNER_KEY, "1"); } catch {} }
}
function showOwnerBadge() {
  const nav = $(".header-nav .nav-label");
  if (!nav) return;
  nav.innerHTML = 'Owner mode <a href="?owner=off" class="owner-exit">Exit</a>';
}
(async () => {
  checkResetLink();
  await checkOwnerLink().catch(() => {});
  if (isOwner()) { showOwnerBadge(); openTool(); }
  else if (lead() && inSession()) openTool();
  else if (lead()) showReturn();
})();
