// tokyo comps — UI. All money math lives in src/valuation.js.
import {
  METHODS, METRIC_FOR, isNum, stats, footballField, premium, headlineMethod,
  formatYenBig, formatPrice, formatMultiple, formatPct, niceTicks,
} from "./src/valuation.js";
import { STRINGS, t } from "./src/i18n.js";
import { describeFlags, nmFlagReason } from "./src/flags.js";
import { parseCode } from "./src/codes.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const state = {
  lang: store.get("tc-lang") || ((navigator.language || "").startsWith("ja") ? "ja" : "en"),
  universe: null, comps: null, sector: null, target: null,
  excluded: new Set(), sort: { key: "market_cap", dir: -1 },
};
let ffObserver = null;

// ---------- data helpers ----------
const company = (code) => state.comps?.companies?.[code] || null;
const sectorOf = (code) => Object.keys(state.universe.sectors).find((s) => code in state.universe.sectors[s].companies);
const sectorCodes = (s) => Object.keys(state.universe.sectors[s]?.companies || {});
const withData = (s) => sectorCodes(s).filter((c) => company(c));
function nameOf(code) {
  const c = company(code), u = state.universe.sectors[sectorOf(code)]?.companies?.[code] || {};
  return state.lang === "ja" ? (c?.name_ja || u.name_ja || c?.name_en || code) : (c?.name_en || u.name_en || code);
}
const activePeers = () => withData(state.sector).filter((c) => c !== state.target && !state.excluded.has(c)).map(company);
const L = (k, v) => t(state.lang, k, v);
const yen = (v) => formatYenBig(v, state.lang);
const px = (v) => formatPrice(v, state.lang);
const shortDate = (d) => (d ? String(d).slice(0, 10) : "—");

// ---------- boot ----------
async function boot() {
  wireChrome();
  try {
    const u = await fetch("data/universe.json", { cache: "no-cache" });
    if (!u.ok) throw new Error(`universe ${u.status}`);
    state.universe = await u.json();
  } catch (e) {
    console.warn(e);
    return renderMessage("error");
  }
  try {
    const r = await fetch("data/comps.json", { cache: "no-cache" });
    state.comps = r.ok ? await r.json() : null;
  } catch { state.comps = null; }
  const n = Object.keys(state.comps?.companies || {}).length;
  if (!n) return renderMessage("empty");
  pickFromHash() || pickDefault();
  render();
  addEventListener("hashchange", () => { if (pickFromHash()) render(); });
}

function pickFromHash() {
  let raw;
  try { raw = decodeURIComponent(location.hash.slice(1)); } catch { return false; }
  const code = parseCode(raw);
  if (!code || !company(code) || !sectorOf(code)) return false;
  if (code === state.target) return false;
  state.sector = sectorOf(code);
  state.target = code;
  state.excluded.clear();
  return true;
}
function pickDefault() {
  const s = Object.keys(state.universe.sectors).find((k) => withData(k).length) ;
  state.sector = s;
  state.target = withData(s)[0];
}
function setTarget(code) {
  state.target = code;
  state.excluded.delete(code);
  history.replaceState(null, "", `#${code}`);
  render();
}

// ---------- chrome (lang + theme) ----------
function wireChrome() {
  $("#lang").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-lang]");
    if (!b) return;
    state.lang = b.dataset.lang;
    store.set("tc-lang", state.lang);
    state.universe ? (state.comps && Object.keys(state.comps.companies || {}).length ? render() : renderMessage(state._msg || "empty")) : applyStatic();
  });
  $("#theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store.set("tc-theme", next);
    $('meta[name="theme-color"]').content = next === "dark" ? "#0f1115" : "#fbfaf7";
    if (state.target) drawFootballField();
  });
  applyStatic();
}
function applyStatic() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = L(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = L(el.dataset.i18nTitle); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", L(el.dataset.i18nAria)); });
  document.querySelectorAll("#lang button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === state.lang)));
  const g = state.comps?.generated_at;
  $("#asof").textContent = g ? `${L("data_as_of")} ${shortDate(g)}` : "";
}

function renderMessage(kind) {
  state._msg = kind;
  applyStatic();
  $("#app").innerHTML = `
    <div class="panel empty">
      <div class="glyph" aria-hidden="true">${kind === "error" ? "!" : "待"}</div>
      <h2>${esc(L(kind === "error" ? "error_title" : "empty_title"))}</h2>
      <p>${esc(L("empty_body"))}</p>
    </div>
    ${methodologyHTML(false)}`;
}

// ---------- main render ----------
function render() {
  applyStatic();
  const tgt = company(state.target);
  const ff = footballField(tgt, activePeers());
  $("#app").innerHTML = controlsHTML() + summaryHTML(tgt, ff) + notesHTML(tgt) + ffPanelHTML(ff) + tableHTML() + dataNotesHTML() + methodologyHTML(true) + aboutHTML();
  wireControls();
  wireTable();
  drawFootballField(ff);
}

function controlsHTML() {
  const sectors = Object.entries(state.universe.sectors).map(([k, s]) => {
    const has = withData(k).length > 0;
    return `<option value="${esc(k)}" ${k === state.sector ? "selected" : ""} ${has ? "" : "disabled"}>${esc(state.lang === "ja" ? s.name_ja : s.name_en)}${has ? "" : ` (${esc(L("no_data_chip"))})`}</option>`;
  }).join("");
  const targets = withData(state.sector).map((c) => `<option value="${esc(c)}" ${c === state.target ? "selected" : ""}>${esc(nameOf(c))} (${esc(c)})</option>`).join("");
  const chips = sectorCodes(state.sector).filter((c) => c !== state.target).map((c) => {
    const has = !!company(c);
    const on = has && !state.excluded.has(c);
    return `<button type="button" class="chip" data-peer="${esc(c)}" aria-pressed="${on}" ${has ? "" : `disabled title="${esc(L("no_data_chip"))}"`}>${esc(nameOf(c))}</button>`;
  }).join("");
  return `
  <div class="panel controls">
    <div class="field"><label for="sel-sector">${esc(L("sector"))}</label><select id="sel-sector">${sectors}</select></div>
    <div class="field"><label for="sel-target">${esc(L("target"))}</label><select id="sel-target">${targets}</select></div>
    <div class="field peers"><span class="lbl" id="peers-lbl">${esc(L("peers"))}</span>
      <div class="chips" role="group" aria-labelledby="peers-lbl">${chips}</div>
      <p class="hint">${esc(L(window.matchMedia && matchMedia("(hover: none) and (pointer: coarse)").matches ? "peers_hint_touch" : "peers_hint"))}</p></div>
  </div>`;
}

function wireControls() {
  $("#sel-sector").addEventListener("change", (e) => {
    state.sector = e.target.value;
    state.excluded.clear();
    setTarget(withData(state.sector)[0]);
  });
  $("#sel-target").addEventListener("change", (e) => setTarget(e.target.value));
  document.querySelectorAll(".chip[data-peer]").forEach((b) => b.addEventListener("click", () => {
    const c = b.dataset.peer;
    state.excluded.has(c) ? state.excluded.delete(c) : state.excluded.add(c);
    const focusCode = c;
    render();
    $(`.chip[data-peer="${CSS.escape(focusCode)}"]`)?.focus();
  }));
}

function summaryHTML(tgt, ff) {
  const m = tgt.market || {};
  const pick = headlineMethod(ff, m.price, state.sector);
  let verdict = `<span class="muted">${esc(L("no_summary"))}</span>`;
  let implied = "—";
  if (pick) {
    implied = px(pick.mid);
    const p = premium(m.price, pick.mid);
    const method = L(pick.method);
    if (isNum(p) && Math.abs(p) < 0.005) verdict = `<span>${esc(L("in_line", { method }))}</span>`;
    else if (isNum(p)) {
      const dir = p > 0 ? "premium" : "discount";
      const pct = formatPct(Math.abs(p)).replace("+", "");
      verdict = `<span class="big">${esc(formatPct(p))}</span><span>${esc(L("trades_at", { pct, dir: L(dir), method }))}</span>`;
    }
  }
  const fy = tgt.fiscal_year_end ? `FY ${shortDate(tgt.fiscal_year_end)}` : "";
  return `
  <div class="panel summary">
    <div><p class="sum-name">${esc(nameOf(state.target))}</p>
      <p class="sum-meta"><span class="mono">${esc(state.target)}</span> · ${esc(state.lang === "ja" ? state.universe.sectors[state.sector].name_ja : state.universe.sectors[state.sector].name_en)} · ${esc(tgt.accounting || "")} ${esc(fy)}</p></div>
    <div><p class="kpi-l">${esc(L("share_price"))}</p><p class="kpi-v">${esc(px(m.price))}</p><p class="sum-meta">${esc(L("prices_as_of"))} ${esc(shortDate(m.price_date))}</p></div>
    <div><p class="kpi-l">${esc(L("market_cap"))}</p><p class="kpi-v">${esc(yen(m.market_cap))}</p><p class="sum-meta">${esc(L("ev"))} <span class="mono">${esc(yen(m.enterprise_value))}</span></p></div>
    <div><p class="kpi-l">${esc(L("implied_median"))}</p><p class="kpi-v">${esc(implied)}</p><p class="sum-meta">${pick ? esc(L(pick.method)) : ""}</p></div>
    <div class="verdict">${verdict}</div>
  </div>`;
}

function ffPanelHTML(ff) {
  const skipped = ff.filter((r) => !r.ok).map((r) => `<li>${esc(L(r.method))}: ${esc(L("reason_" + r.reason))}</li>`).join("");
  return `
  <div class="panel">
    <h2>${esc(L("ff_title"))}</h2>
    <p class="lede">${esc(L("ff_sub"))}</p>
    <div class="ff" id="ff"></div>
    <div class="legend">
      <span><i style="background:var(--bar)"></i>25th–75th</span>
      <span><i style="background:var(--bar-soft)"></i>min–max</span>
      <span><i style="background:var(--range)"></i>${esc(L("ff_52w"))}</span>
      <span><i style="background:none;border-top:2px dashed var(--accent);height:0"></i>${esc(L("ff_current"))}</span>
    </div>
    ${skipped ? `<p class="hint" style="margin-top:12px">${esc(L("ff_skipped"))}</p><ul class="skipped">${skipped}</ul>` : ""}
  </div>`;
}

// ---------- football field (hand-made SVG) ----------
function drawFootballField(ffIn) {
  const host = $("#ff");
  if (!host) return;
  const ff = ffIn || footballField(company(state.target), activePeers());
  const draw = () => paintFF(host, ff);
  ffObserver?.disconnect();
  ffObserver = new ResizeObserver(draw);
  ffObserver.observe(host);
  draw();
}

function paintFF(host, ff) {
  const W = Math.max(280, host.clientWidth);
  const tgt = company(state.target);
  const m = tgt.market || {};
  const rows = ff.filter((r) => r.ok).map((r) => ({
    key: r.method, label: L(r.method),
    sub: `${formatMultiple(r.stats.p25)} – ${formatMultiple(r.stats.p75)} · ${L("ff_median")} ${formatMultiple(r.stats.median)}`,
    lo: r.low, hi: r.high, mid: r.mid, loAll: r.lowAll, hiAll: r.highAll, r,
  }));
  if (isNum(m.low_52w) && isNum(m.high_52w)) rows.push({ key: "52w", label: L("ff_52w"), sub: "", lo: m.low_52w, hi: m.high_52w });
  if (!rows.length) { host.innerHTML = `<p class="muted">${esc(L("no_summary"))}</p>`; return; }

  const vals = rows.flatMap((r) => [r.lo, r.hi, r.loAll, r.hiAll]).concat([m.price]).filter(isNum);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.06 || hi * 0.1;
  lo = Math.max(0, lo - pad); hi += pad;
  const narrow = W < 560;
  const top = 26, rowH = narrow ? 62 : 46, axisH = 26;
  const H = top + rows.length * rowH + axisH;
  const L0 = 2, R0 = W - 2;
  const x = (v) => L0 + ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * (R0 - L0);
  const ticks = niceTicks(lo, hi, narrow ? 3 : 6);

  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(L("ff_title"))}">`;
  for (const tv of ticks) {
    const tx = x(tv);
    s += `<line class="grid" x1="${tx}" x2="${tx}" y1="${top - 4}" y2="${H - axisH + 2}"/>`;
    const ta = tx > W - 40 ? "end" : tx < 40 ? "start" : "middle";
    s += `<text class="tick" x="${tx}" y="${H - 8}" text-anchor="${ta}">${esc(px(tv))}</text>`;
  }
  if (isNum(m.price)) {
    const cx = x(m.price);
    const label = `${L("ff_current")} ${px(m.price)}`;
    const anchor = cx < W * 0.2 ? "start" : cx > W * 0.8 ? "end" : "middle";
    s += `<line class="cur" x1="${cx}" x2="${cx}" y1="${top - 6}" y2="${H - axisH + 2}"/>`;
    s += `<text class="cur-lbl" x="${anchor === "start" ? cx + 4 : anchor === "end" ? cx - 4 : cx}" y="${top - 10}" text-anchor="${anchor}">${esc(label)}</text>`;
  }
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    const by = y + 22, bh = 14;
    const range = `${px(r.lo)} – ${px(r.hi)}`;
    s += `<g class="row" tabindex="0" data-i="${i}" aria-label="${esc(`${r.label}: ${range}`)}">`;
    s += `<rect class="hit" x="0" y="${y}" width="${W}" height="${rowH - 6}" rx="4"/>`;
    const inlineSub = !narrow && r.sub ? `<tspan class="sublbl" dx="10">${esc(r.sub)}</tspan>` : "";
    s += `<text class="lbl" x="${L0}" y="${y + 14}">${esc(r.label)}${inlineSub}</text>`;
    const vw = range.length * 7.3 + 8; // mono 12px ≈ 7.2px per glyph
    s += `<rect class="val-bg" x="${R0 - vw + 2}" y="${y + 1}" width="${vw}" height="18" rx="3"/>`;
    s += `<text class="val" x="${R0}" y="${y + 14}" text-anchor="end">${esc(range)}</text>`;
    if (r.key === "52w") {
      s += `<rect class="range" x="${x(r.lo)}" y="${by}" width="${Math.max(2, x(r.hi) - x(r.lo))}" height="${bh}" rx="2"/>`;
    } else {
      if (isNum(r.loAll) && isNum(r.hiAll)) {
        const a = x(Math.max(0, r.loAll)), b = x(r.hiAll);
        s += `<rect class="bar-wide" x="${a}" y="${by + 4}" width="${Math.max(1, b - a)}" height="${bh - 8}" rx="2"/>`;
      }
      s += `<rect class="bar" x="${x(r.lo)}" y="${by}" width="${Math.max(2, x(r.hi) - x(r.lo))}" height="${bh}" rx="2"/>`;
      s += `<line class="med" x1="${x(r.mid)}" x2="${x(r.mid)}" y1="${by - 1}" y2="${by + bh + 1}"/>`;
      if (narrow) s += `<text class="sublbl" x="${L0}" y="${by + bh + 15}">${esc(r.sub)}</text>`;
    }
    s += `</g>`;
  });
  s += `</svg>`;
  host.innerHTML = s;

  host.querySelectorAll(".row").forEach((g) => {
    const r = rows[+g.dataset.i];
    const html = () => r.key === "52w"
      ? `<b>${esc(r.label)}</b><br><span class="mono">${esc(px(r.lo))} – ${esc(px(r.hi))}</span>`
      : `<b>${esc(r.label)}</b><br>${esc(L("ff_peer_range"))}: <span class="mono">${esc(formatMultiple(r.r.stats.min))} · ${esc(formatMultiple(r.r.stats.p25))} · ${esc(formatMultiple(r.r.stats.median))} · ${esc(formatMultiple(r.r.stats.p75))} · ${esc(formatMultiple(r.r.stats.max))}</span><br>` +
        `${esc(L("ff_implied"))}: <span class="mono">${esc(px(r.lo))} · ${esc(px(r.mid))} · ${esc(px(r.hi))}</span><br><span style="opacity:.7">25th · median · 75th (n=${r.r.stats.n})</span>`;
    g.addEventListener("mousemove", (e) => showTip(html(), e.clientX, e.clientY));
    g.addEventListener("mouseleave", hideTip);
    g.addEventListener("focus", () => { const b = g.getBoundingClientRect(); showTip(html(), b.left + b.width / 2, b.top); });
    g.addEventListener("blur", hideTip);
  });
}

function showTip(html, cx, cy) {
  const tip = $("#tip");
  tip.innerHTML = html;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = cx + 14, top = cy - h - 10;
  if (left + w > innerWidth - 8) left = cx - w - 14;
  if (left < 8) left = 8;
  if (top < 8) top = cy + 18;
  tip.style.left = `${left}px`; tip.style.top = `${top}px`;
}
const hideTip = () => { $("#tip").hidden = true; };

// ---------- comps table ----------
const COLS = [
  { key: "fiscal_year_end", label: "col_fy", get: (c) => c.fiscal_year_end, fmt: (v) => shortDate(v), text: true },
  { key: "market_cap", label: "col_mcap", get: (c) => c.market?.market_cap, fmt: yen },
  { key: "enterprise_value", label: "col_ev", get: (c) => c.market?.enterprise_value, fmt: yen },
  { key: "revenue", label: "col_revenue", get: (c) => c.financials?.revenue, fmt: yen },
  { key: "ebitda", label: "col_ebitda", get: (c) => c.financials?.ebitda, fmt: yen },
  { key: "net_income", label: "col_ni", get: (c) => c.financials?.net_income, fmt: yen },
  ...METHODS.map((mm) => ({ key: mm, label: mm, get: (c) => c.multiples?.[mm], fmt: formatMultiple, multiple: true })),
];

function nmReason(c, key) {
  const f = c.financials || {};
  const metric = f[METRIC_FOR[key]];
  const byFlag = nmFlagReason(c.flags, key, state.lang);
  if (byFlag) return byFlag;
  if (isNum(metric) && metric <= 0) {
    return state.lang === "ja"
      ? "当該企業の数値がゼロまたはマイナスのため算出不能（例：赤字）。"
      : "Not meaningful: the company's figure is zero or negative (e.g. a loss).";
  }
  return L("nm_default");
}

// ---------- notes ----------
const CARE = { autos: "care_autos", trading: "care_trading" };

function notesHTML(tgt) {
  const care = CARE[state.sector] ? `<p class="care"><b>${esc(L("care_title"))}.</b> ${esc(L(CARE[state.sector]))}</p>` : "";
  const { notes } = describeFlags(tgt.flags, state.lang);
  const list = notes.length
    ? `<div class="tnotes"><p class="kpi-l">${esc(L("target_notes"))} · ${esc(nameOf(state.target))}</p><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>`
    : "";
  if (!care && !list) return "";
  return `<div class="panel notes">${care}${list}</div>`;
}

function dataNotesHTML() {
  const items = withData(state.sector).map((code) => {
    const c = company(code);
    const { notes, tech } = describeFlags(c.flags, state.lang);
    const all = [...notes, ...tech];
    const count = all.length === 0 ? L("notes_none") : all.length === 1 ? L("notes_one") : L("notes_count", { n: all.length });
    const body = all.length ? `<ul>${all.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
    const open = code === state.target && notes.length ? " open" : "";
    return `<details class="dn"${open}><summary><span class="co">${esc(nameOf(code))}</span><span class="code">${esc(code)}</span><span class="dn-count">${esc(count)}</span></summary>${body}</details>`;
  }).join("");
  return `
  <div class="panel">
    <h2>${esc(L("data_notes"))}</h2>
    <p class="lede">${esc(L("data_notes_hint"))}</p>
    ${items}
  </div>`;
}

function aboutHTML() {
  const g = state.comps?.generated_at;
  const note = state.comps?.source_note || "";
  const provider = (note.split(/Prices?:\s*/i)[1] || "").trim() || "—";
  return `
  <div class="panel about">
    <h2>${esc(L("about_title"))}</h2>
    <p>${esc(L("about_generated", { date: shortDate(g) }))}</p>
    <p>${esc(L("about_filings"))}</p>
    <p>${esc(L("about_prices", { provider }))}</p>
    <p class="links">${esc(L("about_links"))}: <a href="https://github.com/knowyouareloved/tokyo-comps" rel="noopener">github.com/knowyouareloved/tokyo-comps</a> · ${esc(L("about_site"))}: <a href="https://hiroyukisen.com">hiroyukisen.com</a></p>
    <p class="muted">${esc(L("footer_disclaimer"))}</p>
  </div>`;
}

function cell(c, col) {
  const v = col.get(c);
  if (col.multiple && !isNum(v)) return `<td class="num"><span class="nm" tabindex="0" data-tip="${esc(nmReason(c, col.key))}">n/m</span></td>`;
  return `<td class="${col.text ? "" : "num"}">${esc(col.fmt(v))}</td>`;
}

function tableHTML() {
  const codes = withData(state.sector);
  const peers = codes.filter((c) => c !== state.target);
  const { key, dir } = state.sort;
  const col = COLS.find((cc) => cc.key === key);
  peers.sort((a, b) => {
    const va = col.get(company(a)), vb = col.get(company(b));
    const na = va === null || va === undefined || (col.multiple && !isNum(va)), nb = vb === null || vb === undefined || (col.multiple && !isNum(vb));
    if (na && nb) return 0; if (na) return 1; if (nb) return -1;
    return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
  });
  const head = `<tr><th scope="col">${esc(L("col_company"))}</th>${COLS.map((cc) => {
    const sort = cc.key === key ? (dir > 0 ? "ascending" : "descending") : "none";
    return `<th scope="col" aria-sort="${sort}"><button type="button" data-sort="${esc(cc.key)}" aria-label="${esc(L("sort_by", { col: L(cc.label) }))}">${esc(L(cc.label))}</button></th>`;
  }).join("")}</tr>`;
  const row = (code, cls) => {
    const c = company(code);
    const tag = cls === "target" ? `<span class="tag">${esc(L("target_tag"))}</span>` : cls === "off" ? `<span class="tag" style="color:var(--faint)">${esc(L("excluded"))}</span>` : "";
    return `<tr class="${cls}"><th scope="row" style="font-weight:400;text-align:left"><span class="co">${esc(nameOf(code))}</span><span class="code">${esc(code)}</span>${tag}</th>${COLS.map((cc) => cell(c, cc)).join("")}</tr>`;
  };
  const body = [row(state.target, "target"), ...peers.map((p) => row(p, state.excluded.has(p) ? "off" : ""))].join("");
  const act = activePeers();
  const statRows = [["stat_min", "min"], ["stat_p25", "p25"], ["stat_median", "median"], ["stat_p75", "p75"], ["stat_max", "max"]].map(([lbl, k], i) =>
    `<tr class="stat${i === 0 ? " first" : ""}"><th scope="row" style="text-align:left">${esc(L(lbl))}</th>${COLS.map((cc) => {
      if (!cc.multiple) return `<td></td>`;
      const s = stats(act.map((p) => p.multiples?.[cc.key]));
      return `<td class="num">${esc(formatMultiple(s[k]))}</td>`;
    }).join("")}</tr>`).join("");
  return `
  <div class="panel">
    <h2>${esc(L("table_title"))}</h2>
    <p class="lede">${esc(L("stats_note"))}</p>
    <p class="swipe-hint" aria-hidden="true">${esc(L("swipe_hint"))}</p>
    <div class="scroll" tabindex="0" aria-label="${esc(L("table_title"))}">
      <table><thead>${head}</thead><tbody>${body}${statRows}</tbody></table>
    </div>
  </div>`;
}

function wireTable() {
  document.querySelectorAll("th button[data-sort]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.sort;
    state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: COLS.find((c) => c.key === k).text ? 1 : -1 };
    render();
    $(`th button[data-sort="${CSS.escape(k)}"]`)?.focus();
  }));
  document.querySelectorAll(".nm[data-tip]").forEach((el) => {
    const show = (cx, cy) => showTip(esc(el.dataset.tip), cx, cy);
    el.addEventListener("mousemove", (e) => show(e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
    el.addEventListener("focus", () => { const b = el.getBoundingClientRect(); show(b.left, b.top); });
    el.addEventListener("blur", hideTip);
  });
}

// ---------- methodology + sources ----------
function methodologyHTML(withSources) {
  const body = L("method_body").map((p) => `<p>${p}</p>`).join(""); // trusted static strings
  const limits = L("limits_body").map((p) => `<li>${esc(p)}</li>`).join("");
  let sources = "";
  if (withSources) {
    const items = withData(state.sector).map((code) => {
      const c = company(code);
      return `<li><span class="src-name">${esc(nameOf(code))}</span><span class="mono">${esc(c.doc_id || "—")} · ${esc(L("filed"))} ${esc(shortDate(c.filing_date))} · ${esc(c.accounting || "")}</span></li>`;
    }).join("");
    sources = `
    <div class="panel prose">
      <h2>${esc(L("sources_title"))}</h2>
      <p class="muted" style="font-size:13px">${esc(L("sources_note"))}</p>
      <ul class="src-list">${items}</ul>
      <p style="font-size:12.5px;margin:12px 0 0"><a href="https://disclosure2.edinet-fsa.go.jp/" rel="noopener">${esc(L("open_edinet"))} ↗</a> · ${esc(state.comps?.source_note || "出典：EDINET（金融庁）")}</p>
    </div>`;
  }
  return `
  <div class="two${withSources ? "" : " one"}">
    <div class="panel prose">
      <h2>${esc(L("method_title"))}</h2>
      ${body}
      <h3>${esc(L("limits_title"))}</h3>
      <ul>${limits}</ul>
    </div>
    ${sources}
  </div>`;
}

boot();
