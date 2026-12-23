/* Pharma Spatial — static front end. Data: web/data/*.json from pipeline/export_web.py */
(() => {
"use strict";

const D = "data/";
const NON_CONUS_SKIP = new Set(["78", "66", "60", "69"]);   // territories: not drawn (no ACS/PLACES coverage)
const isPR = id => id.slice(0, 2) === "72";                    // Puerto Rico: drawn as an inset
const PREV_BY_CLASS = {           // PLACES measure shown as "disease prevalence" for each class
  T2_BIOLOGIC: ["asthma", "Current asthma, adults %"],
  DOAC: ["chd", "Coronary heart disease, adults % (AF not in PLACES)"],
  SGLT2: ["diabetes", "Diagnosed diabetes, adults %"],
  GLP1: ["diabetes", "Diagnosed diabetes, adults %"],
  BASAL_INSULIN: ["diabetes", "Diagnosed diabetes, adults %"],
};

const POS = {                     // marketing position (mart.marketing_gap)
  whitespace: { label: "Whitespace", css: "--ws", help: "low promotion, low share" },
  contested:  { label: "Contested", css: "--ct", help: "heavy promotion, low share" },
  stronghold: { label: "Stronghold", css: "--sh", help: "heavy promotion, high share" },
  efficient:  { label: "Wins without promotion", css: "--ef", help: "low promotion, high share" },
  par:        { label: "Promotion near par", css: "--par", help: "promotion within 0.8–1.25× of the market rate" },
};
const posColor = k => getComputedStyle(document.documentElement).getPropertyValue(POS[k].css).trim();
const LOW_PROMO = 1e5;            // national promotion below this: positions reflect share only

const fmt = {
  int: d3.format(",.0f"),
  usd: v => v == null ? "–" : v >= 1e9 ? "$" + d3.format(".2f")(v / 1e9) + "B"
          : v >= 1e6 ? "$" + d3.format(".1f")(v / 1e6) + "M"
          : v >= 1e3 ? "$" + d3.format(".0f")(v / 1e3) + "K" : "$" + d3.format(",.0f")(v),
  x: v => v == null ? "–" : d3.format(".2f")(v) + "×",
  pct: v => v == null ? "–" : d3.format(".1%")(v),
  num: v => v == null ? "–" : d3.format(",.1f")(v),
  big: v => v == null ? "–" : v >= 1e6 ? d3.format(".2s")(v).replace("G", "B") : d3.format(",.0f")(v),
};
const nz = v => v == null ? "–" : v;
const pctTick = v => { const p = v * 100; return (p >= 1 ? d3.format(".0f")(p) : String(+p.toPrecision(1))) + "%"; };
function countyName(fips) {
  const g = S.geo && S.geo.features.find(x => x.id === fips);
  if (g) return `${g.properties.name}, ${g.properties.state}`;
  const i = S.baseIdx.get(fips);
  return i == null ? fips : S.base.name[i].replace(/ Municipio, Puerto Rico$/, ", PR");
}

const S = { meta: null, base: null, baseIdx: new Map(), geo: null, states: null,
            prod: new Map(), cur: null, metric: "per1k65", sel: null, hover: null };

// ---------------------------------------------------------------- metrics
const METRICS = {
  per1k65: { label: "Fills per 1,000 aged 65+", kind: "seq", get: (p, i) => p.per1k65[i], fmt: fmt.num,
             help: "Part D 30-day-equivalent fills per 1,000 residents aged 65+." },
  pay:     { label: "Promotion $ (Open Payments)", kind: "log", get: (p, i) => p.pay[i], fmt: fmt.usd,
             help: "General payments to HCPs in the county that name this product (meals, speaker fees, travel, consulting)." },
  tvs:     { label: "Promotion vs sales (smoothed)", kind: "div", get: (p, i) => p.tvs[i], fmt: fmt.x, gated: true,
             help: "County share of national payments ÷ share of national fills, smoothed toward 1. Red: promoted more than sales predict. Blue: less." },
  tvb:     { label: "Promotion vs disease burden", kind: "div", get: (p, i) => p.tvb[i], fmt: fmt.x, gated: true,
             help: "County share of national payments ÷ share of national disease burden (PLACES prevalence × population, or 65+ population)." },
  share:   { label: "Share of class", kind: "seq01", get: (p, i) => p.share[i], fmt: fmt.pct,
             help: "This product's share of 30-day fills within its competitive class, in the county." },
  pos:     { label: "Marketing gap: position", kind: "cat", gap: true, get: (g, i) => g.pos[i] === "small" ? null : g.pos[i],
             fmt: v => v == null ? "–" : POS[v].label,
             help: "Promotion vs market size crossed with share vs national share (see the Gaps tab). Grey: under 500 class fills or no class sales." },
  pidx:    { label: "Marketing gap: promotion vs market size", kind: "div", gap: true, get: (g, i) => g.pidx[i], fmt: fmt.x,
             help: "Product payments per class fill (all brands) in the county ÷ its national rate, smoothed toward 1 with a 500-fill prior. Blue: under-promoted for the market." },
  use:     { label: "Undertreated? Class use vs disease burden", kind: "div", gap: true, get: (g, i) => g.use[i], fmt: fmt.x,
             help: "Class fills (all brands) per person with the disease (or per person 65+), ÷ the national rate. Blue: less use than the burden suggests." },
  prev:    { label: "Disease prevalence (CDC PLACES)", kind: "seq", base: true, fmt: v => v == null ? "–" : v.toFixed(1) + "%",
             help: "" },
  svi:     { label: "Social Vulnerability Index", kind: "seq01", base: true, fmt: v => v == null ? "–" : v.toFixed(2),
             help: "CDC/ATSDR SVI 2022 overall percentile (0 = least, 1 = most vulnerable)." },
};

// ---------------------------------------------------------------- load
Promise.all([
  d3.json(D + "meta.json"), d3.json(D + "county_base.json"),
  d3.json(D + "counties.geojson"), d3.json(D + "states.geojson"),
  d3.json(D + "indications.json"), d3.json(D + "companies.json"),
  d3.json(D + "models.json").catch(() => null),
  d3.json(D + "gp.json").catch(() => null),
  d3.json(D + "years.json").catch(() => null),
]).then(async ([meta, base, geo, states, ind, cos, models, gp, years]) => {
  S.meta = meta; S.base = base;
  base.fips.forEach((f, i) => S.baseIdx.set(f, i));
  geo.features = geo.features.filter(f => !NON_CONUS_SKIP.has(f.id.slice(0, 2)));
  states.features = states.features.filter(f => !NON_CONUS_SKIP.has(f.id));
  S.geo = geo; S.states = states;
  d3.select("#year").text(meta.year);
  initTabs(); initControls(); initMap(); renderAbout(); renderCompanies(cos); renderIndications(ind);
  if (models) S.models = { ...models, gp }; else d3.select('[data-tab="models"]').remove();
  if (!gp) d3.select("#gp-card").remove();
  S.years = years || { years: [meta.year], totals: {} };
  S.year = meta.year;
  if (S.years.years.length > 1) d3.select("#year").text(`${d3.min(S.years.years)}–${d3.max(S.years.years)}`);
  d3.selectAll(".year-sel").selectAll("option").data(S.years.years.slice().reverse()).join("option")
    .attr("value", d => d).text(d => d);
  d3.selectAll(".year-sel").property("value", S.year).on("change", e => setYear(+e.target.value));
  await loadGapSummary();
  if (!S.gapSum) d3.select('[data-tab="gaps"]').remove();
  selectProduct(meta.products.find(p => p.id === "DUPIXENT") ? "DUPIXENT" : meta.products[0].id);
  renderFindings();
}).catch(err => {
  d3.select("main").insert("p", ":first-child").attr("class", "card")
    .text("Could not load data/ — run `python -m pipeline.export_web` and serve web/ over HTTP. (" + err + ")");
});

function initTabs() {
  d3.selectAll(".tabs button").on("click", function () {
    const t = this.dataset.tab;
    d3.selectAll(".tabs button").attr("aria-selected", function () { return this.dataset.tab === t; });
    d3.selectAll(".tab").classed("on", function () { return this.id === "tab-" + t; });
    if (t === "models" && S.models) renderModels(S.models);   // needs a visible container to measure
  });
  let rz;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => { if (S.models && d3.select("#tab-models").classed("on")) renderModels(S.models); }, 150);
  });
}

function initControls() {
  const sel = d3.select("#product");
  const byClass = d3.group(S.meta.products, p => p.class_name);
  for (const [cls, ps] of byClass) {
    const g = sel.append("optgroup").attr("label", cls);
    for (const p of ps) g.append("option").attr("value", p.id).text(`${p.brand} (${p.generic}) — ${p.company}`);
  }
  sel.on("change", e => selectProduct(e.target.value));
  d3.select("#gap-product").html(sel.html()).on("change", e => selectProduct(e.target.value));
  d3.select("#gap-tomap").on("click", () => showOnMap(null));
  d3.select("#metric").selectAll("option").data(Object.entries(METRICS)).join("option")
    .attr("value", d => d[0]).text(d => d[1].label);
  d3.select("#metric").property("value", S.metric).on("change", e => { S.metric = e.target.value; paint(); });
  d3.select("#evidence").on("change", paint);
}

async function loadGapSummary() {
  S.gapSum = await d3.json(`${D}y${S.year}/gap_summary.json`).catch(() => null);
}

async function setYear(y) {
  S.year = y;
  d3.selectAll(".year-sel").property("value", y);
  await loadGapSummary();
  if (S.cur) await selectProduct(S.cur.id);
}

const EMPTY = { fips: [], fills: [], cost: [], pay: [], n_pay: [], n_hcp: [], per1k65: [], tvs: [], tvb: [], share: [], ok: [] };
async function selectProduct(id) {
  d3.selectAll("#product, #gap-product").property("value", id);
  const key = `${S.year}:${id}`;
  S.want = key;
  if (!S.prod.has(key)) {
    const [p, g] = await Promise.all([
      d3.json(`${D}y${S.year}/product/${id}.json`).catch(() => ({ ...EMPTY, id })),
      d3.json(`${D}y${S.year}/gap/${id}.json`).catch(() => null)]);
    p.idx = new Map(p.fips.map((f, i) => [f, i]));
    if (g) g.idx = new Map(g.fips.map((f, i) => [f, i]));
    p.gap = g;
    S.prod.set(key, p);
  }
  if (S.want !== key) return;             // a newer product/year choice finished loading first
  const base = S.meta.products.find(p => p.id === id);
  const tot = (S.years.totals[S.year] || {})[id] || { fills_30d: 0, gross_cost: 0, pay_usd: 0, n_counties: 0 };
  S.cur = { ...base, ...tot, data: S.prod.get(key) };
  S.cur.gap = S.cur.data.gap;
  renderKpis(); paint(); renderScatter(); renderTop(); renderDetail(); renderGaps();
}

// ---------------------------------------------------------------- values
function value(fips, key = S.metric) {
  const m = METRICS[key];
  if (m.base) {
    const i = S.baseIdx.get(fips);
    if (i == null) return null;
    if (key === "svi") return S.base.svi[i];
    const [col] = PREV_BY_CLASS[S.cur.class] || ["diabetes"];
    return S.base[col][i];
  }
  if (m.gap) {
    const g = S.cur.gap, j = g ? g.idx.get(fips) : null;
    return j == null ? null : m.get(g, j);
  }
  const p = S.cur.data, i = p.idx.get(fips);
  if (i == null) return null;
  if (m.gated && d3.select("#evidence").property("checked") && !p.ok[i]) return null;
  return m.get(p, i);
}

function scaleFor(key) {
  const m = METRICS[key];
  if (m.kind === "cat") return { s: k => posColor(k), kind: "cat" };
  const vals = S.geo.features.map(f => value(f.id, key)).filter(v => v != null && isFinite(v));
  if (m.kind === "div") {
    return { s: d3.scaleDivergingLog(t => d3.interpolateRdBu(1 - t)).domain([1 / 4, 1, 4]).clamp(true), kind: "div" };
  }
  if (m.kind === "log") {
    const pos = vals.filter(v => v > 0);
    const hi = d3.quantile(pos.sort(d3.ascending), 0.98) || 1;
    return { s: d3.scaleSequentialLog(d3.interpolateViridis).domain([Math.max(1, d3.min(pos) || 1), hi]).clamp(true), kind: "log" };
  }
  if (m.kind === "seq01") return { s: d3.scaleSequential(d3.interpolateViridis).domain([0, 1]), kind: "seq" };
  vals.sort(d3.ascending);
  return { s: d3.scaleSequential(d3.interpolateViridis)
             .domain([d3.quantile(vals, 0.02) ?? 0, d3.quantile(vals, 0.98) ?? 1]).clamp(true), kind: "seq" };
}

// ---------------------------------------------------------------- map
let path, mapG;
function initMap() {
  const W = 975, H = 610;
  const svg = d3.select("#map").attr("viewBox", [0, 0, W, H]);
  const fc = feats => ({ type: "FeatureCollection", features: feats });
  const main = d3.geoPath(d3.geoAlbersUsa().fitSize([W, H], fc(S.geo.features.filter(f => !isPR(f.id)))));
  const prBox = [[618, 548], [768, 592]];          // open water in the Gulf, below LA/MS
  const pr = d3.geoPath(d3.geoMercator().fitExtent(prBox, fc(S.geo.features.filter(f => isPR(f.id)))));
  path = f => (isPR(f.id) ? pr : main)(f);
  mapG = svg.append("g");
  mapG.selectAll("path.c").data(S.geo.features, d => d.id).join("path")
    .attr("class", "c").attr("d", path)
    .on("mousemove", (e, d) => showTip(e, d))
    .on("mouseleave", hideTip)
    .on("click", (e, d) => select(d.id));
  svg.append("g").selectAll("path.st").data(S.states.features).join("path").attr("class", "st").attr("d", path);
  const inset = svg.append("g");
  inset.append("rect").attr("class", "inset").attr("x", prBox[0][0] - 8).attr("y", prBox[0][1] - 20)
    .attr("width", prBox[1][0] - prBox[0][0] + 16).attr("height", prBox[1][1] - prBox[0][1] + 28).attr("rx", 4);
  inset.append("text").attr("class", "inset-lbl").attr("x", prBox[0][0] - 2).attr("y", prBox[0][1] - 7).text("Puerto Rico");
  svg.call(d3.zoom().scaleExtent([1, 8]).translateExtent([[0, 0], [W, H]])
    .on("zoom", e => svg.selectAll("g").attr("transform", e.transform)));
}

function paint() {
  if (!S.cur) return;
  const m = METRICS[S.metric], { s, kind } = scaleFor(S.metric);
  const nodata = getComputedStyle(document.documentElement).getPropertyValue("--nodata").trim();
  mapG.selectAll("path.c").attr("fill", d => {
    const v = value(d.id);
    if (kind === "cat") return v == null ? nodata : s(v);
    if (v == null || !isFinite(v)) return nodata;
    if (kind === "log" && v <= 0) return nodata;
    return s(v);
  });
  let help = m.help;
  if (S.metric === "prev") help = "County crude prevalence: " + (PREV_BY_CLASS[S.cur.class] || ["", "diabetes"])[1] + ".";
  if (m.gap && S.cur.pay_usd < LOW_PROMO) help += ` ${S.cur.brand} gets under $100K of promotion a year, so this mostly reflects share.`;
  if (m.gated && d3.select("#evidence").property("checked")) help += " Grey: fewer than 10 payments or 120 fills (too thin to read).";
  d3.select("#metric-help").text(help);
  legend(s, kind, m);
}

function legend(s, kind, m) {
  const W = 320, H = 44, box = d3.select("#legend").html("");
  box.append("div").text(m.label);
  if (kind === "cat") {
    box.append("div").selectAll("span").data(Object.keys(POS)).join("span").attr("class", "sw")
      .html(k => `<i style="background:${posColor(k)}"></i>${POS[k].label}`);
    return;
  }
  const svg = box.append("svg").attr("viewBox", [0, 0, W, H]).attr("width", W);
  const id = "lg" + Math.random().toString(36).slice(2);
  const grad = svg.append("defs").append("linearGradient").attr("id", id);
  const [a, b] = [s.domain()[0], s.domain()[s.domain().length - 1]];
  const x = (kind === "div" || kind === "log" ? d3.scaleLog() : d3.scaleLinear()).domain([a, b]).range([20, W - 20]);
  d3.range(0, 1.0001, 0.05).forEach(t => grad.append("stop").attr("offset", t).attr("stop-color", s(x.invert(20 + t * (W - 40)))));
  svg.append("rect").attr("x", 20).attr("y", 4).attr("width", W - 40).attr("height", 12).attr("rx", 2).attr("fill", `url(#${id})`);
  const ticks = kind === "div" ? [0.25, 0.5, 1, 2, 4] : x.ticks(kind === "log" ? 4 : 5);
  svg.append("g").attr("transform", "translate(0,20)").selectAll("text").data(ticks).join("text")
    .attr("x", x).attr("y", 12).attr("text-anchor", "middle")
    .text(t => kind === "div" ? t + "×" : m.fmt(t));
}

function showTip(e, d) {
  const box = d3.select(".map-box").node().getBoundingClientRect();
  const v = value(d.id);
  d3.select("#tip").attr("hidden", null)
    .style("left", Math.min(e.clientX - box.left + 12, box.width - 250) + "px")
    .style("top", (e.clientY - box.top + 12) + "px")
    .html(`<b>${d.properties.name}, ${d.properties.state}</b>${METRICS[S.metric].label}: ${METRICS[S.metric].fmt(v)}`);
  highlightDot(d.id);
}
function hideTip() { d3.select("#tip").attr("hidden", true); highlightDot(S.sel); }

function select(fips) {
  S.sel = fips;
  mapG.selectAll("path.c").classed("sel", d => d.id === fips);
  highlightDot(fips); renderDetail();
}

// ---------------------------------------------------------------- panels
function renderKpis() {
  const p = S.cur;
  const items = [
    ["30-day fills", fmt.big(p.fills_30d)], ["Gross cost (pre-rebate)", fmt.usd(p.gross_cost)],
    ["Promotion $", fmt.usd(p.pay_usd)],
    ["Promotion per fill", p.fills_30d ? "$" + (p.pay_usd / p.fills_30d).toFixed(2) : "–"],
    ["Counties with activity", fmt.int(p.n_counties || 0)],
  ];
  d3.select("#kpis").selectAll(".kpi").data(items).join("div").attr("class", "kpi")
    .html(d => `<div class="v">${d[1]}</div><div class="k">${d[0]}</div>`);
}

function renderDetail() {
  const el = d3.select("#detail");
  if (!S.sel) { el.html('<p class="muted">Click a county for details.</p>'); return; }
  const f = S.geo.features.find(g => g.id === S.sel);
  const p = S.cur.data, i = p.idx.get(S.sel), bi = S.baseIdx.get(S.sel);
  const b = k => bi == null ? null : S.base[k][bi];
  const r = k => i == null ? null : p[k][i];
  const [prevCol, prevLbl] = PREV_BY_CLASS[S.cur.class] || ["diabetes", "Diabetes %"];
  el.html(`<h3>${countyName(S.sel)}</h3>
    <div class="muted">FIPS ${S.sel} · ${S.cur.brand}</div>
    <dl>
      <dt>30-day fills</dt><dd>${r("fills") == null ? "–" : fmt.int(r("fills"))}</dd>
      <dt>Fills / 1k 65+</dt><dd>${fmt.num(r("per1k65"))}</dd>
      <dt>Gross cost</dt><dd>${fmt.usd(r("cost"))}</dd>
      <dt>Prescribers</dt><dd>${nz(r("n_hcp"))}</dd>
      <dt>Promotion $</dt><dd>${fmt.usd(r("pay"))}</dd>
      <dt>Payments</dt><dd>${r("n_pay") == null ? "–" : fmt.int(r("n_pay"))}</dd>
      <dt>Promo vs sales</dt><dd>${fmt.x(r("tvs"))}${i != null && !p.ok[i] ? " *" : ""}</dd>
      <dt>Promo vs burden</dt><dd>${fmt.x(r("tvb"))}</dd>
      <dt>Share of class</dt><dd>${fmt.pct(r("share"))}</dd>
      ${gapRows(S.sel)}
    </dl>
    <dl>
      <dt>Population</dt><dd>${b("pop") == null ? "–" : fmt.int(b("pop"))}</dd>
      <dt>Aged 65+</dt><dd>${b("pop65") == null ? "–" : fmt.int(b("pop65"))}</dd>
      <dt>Median income</dt><dd>${b("income") == null ? "–" : "$" + fmt.int(b("income"))}</dd>
      <dt>SVI</dt><dd>${b("svi") == null ? "–" : b("svi").toFixed(2)}</dd>
      <dt>${prevLbl.split(",")[0]}</dt><dd>${b(prevCol) == null ? "–" : b(prevCol).toFixed(1) + "%"}</dd>
    </dl>
    ${i != null && !p.ok[i] ? '<p class="muted">* thin cell: fewer than 10 payments or 120 fills.</p>' : ""}`);
}

function gapRows(fips) {
  const g = S.cur.gap, j = g ? g.idx.get(fips) : null;
  if (j == null) return "";
  const pos = g.pos[j];
  return `<dt>Gap position</dt><dd>${pos === "small" ? "small market" : POS[pos].label}</dd>
      <dt>Promo vs market</dt><dd>${fmt.x(g.pidx[j])}</dd>
      <dt>Share vs national</dt><dd>${fmt.x(g.sidx[j])}</dd>
      <dt>Class use vs burden</dt><dd>${fmt.x(g.use[j])}</dd>`;
}

// ---------------------------------------------------------------- findings
function go(tab, { product, anchor } = {}) {
  d3.select(`.tabs button[data-tab="${tab}"]`).dispatch("click");
  if (product) selectProduct(product);
  const el = document.getElementById(anchor || "tab-" + tab);
  if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}

async function renderFindings() {
  const f = d3.select("#tab-findings");
  f.selectAll("a[data-go]").on("click", function (e) {
    e.preventDefault();
    go(this.dataset.go, { product: this.dataset.product, anchor: this.dataset.anchor });
  });
  f.selectAll("p").each(function () {          // fill {N} and the GP numbers from the data files
    let h = this.innerHTML;
    if (!h.includes("{")) return;
    h = h.replace("{N}", S.meta.products.length);
    const G = S.models && S.models.gp && S.models.gp.classes.filter(c => c.class !== "T2_BIOLOGIC");
    if (G && G.length) {
      const r10 = v => d3.format(",")(Math.round(v / 10) * 10);
      const rng = k => `${r10(d3.min(G, c => c.range_km[k]))}–${r10(d3.max(G, c => c.range_km[k]))} km`;
      const sg = G.find(c => c.class === "SGLT2") || G[0];
      h = h.replace("{GP_LOCAL}", "about " + rng("local"))
           .replace("{GP_REGION}", "at a regional scale of " + rng("regional"))
           .replace("{GP_CV}", `(R² ${sg.cv.linear.r2.toFixed(2)} → ${sg.cv.gp_both.r2.toFixed(2)} for ${sg.class === "SGLT2" ? "SGLT2 drugs" : sg.class})`);
    } else {
      h = h.replace("{GP_LOCAL}", "a local scale").replace("{GP_REGION}", "a regional one").replace("{GP_CV}", "");
    }
    this.innerHTML = h;
  });
  // launch small multiples: promotion $ (bars) and class share (line), each year
  const ids = ["MOUNJARO", "TRULICITY", "OZEMPIC", "RYBELSUS"].filter(id => S.meta.products.some(p => p.id === id));
  const yrs = S.years.years;
  const sums = await Promise.all(yrs.map(y => d3.json(`${D}y${y}/gap_summary.json`).catch(() => [])));
  const share = new Map();
  yrs.forEach((y, i) => (sums[i] || []).forEach(r => share.set(`${y}:${r.id}`, r.nat_share)));
  const box = d3.select("#f-launch").html("");
  if (yrs.length < 2) { box.remove(); return; }
  const W = 200, H = 176, m = { r: 8, l: 8 };
  const x = d3.scaleBand().domain(yrs).range([m.l, W - m.r]).padding(0.35);
  const cx = y => x(y) + x.bandwidth() / 2;
  const maxShare = d3.max(ids.flatMap(id => yrs.map(y => share.get(`${y}:${id}`) || 0))) || 1;
  const maxPay = d3.max(yrs.flatMap(y => ids.map(i => ((S.years.totals[y] || {})[i] || {}).pay_usd || 0))) || 1;
  const ys = d3.scaleLinear().domain([0, maxShare]).range([80, 50]);      // top panel: class share
  const yb = d3.scaleLinear().domain([0, maxPay]).range([156, 116]);      // bottom panel: promotion $
  for (const id of ids) {
    const brand = S.meta.products.find(p => p.id === id).brand;
    const pay = yrs.map(y => ((S.years.totals[y] || {})[id] || {}).pay_usd || 0);
    const sh = yrs.map(y => share.get(`${y}:${id}`) || 0);
    const svg = box.append("svg").attr("class", "mini").attr("viewBox", [0, 0, W, H]);
    svg.append("text").attr("class", "t").attr("x", m.l).attr("y", 14).text(brand);
    svg.append("text").attr("x", m.l).attr("y", 30).text("share of class");
    svg.append("path").attr("class", "ln").attr("d", d3.line()(yrs.map((y, i) => [cx(y), ys(sh[i])])));
    svg.selectAll("circle").data(yrs).join("circle").attr("class", "dot").attr("r", 3)
      .attr("cx", cx).attr("cy", (y, i) => ys(sh[i]));
    svg.selectAll("text.s").data(yrs).join("text").attr("class", "s").attr("text-anchor", "middle")
      .attr("x", cx).attr("y", (y, i) => ys(sh[i]) - 6).style("fill", "var(--accent)").text((y, i) => d3.format(".0%")(sh[i]));
    svg.append("text").attr("x", m.l).attr("y", 98).text("promotion");
    svg.selectAll("rect").data(yrs).join("rect").attr("class", "bar")
      .attr("x", x).attr("width", x.bandwidth()).attr("y", (y, i) => yb(pay[i])).attr("height", (y, i) => 156 - yb(pay[i]));
    svg.selectAll("text.p").data(yrs).join("text").attr("class", "p").attr("text-anchor", "middle")
      .attr("x", cx).attr("y", (y, i) => yb(pay[i]) - 3).text((y, i) => fmt.usd(pay[i]));
    svg.selectAll("text.y").data(yrs).join("text").attr("class", "y").attr("text-anchor", "middle")
      .attr("x", cx).attr("y", H - 4).text(y => y);
  }
}

// ---------------------------------------------------------------- gaps
function showOnMap(fips) {
  S.metric = "pos";
  d3.select("#metric").property("value", "pos");
  d3.select('.tabs button[data-tab="map"]').dispatch("click");
  paint();
  if (fips) select(fips);
  document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderGapSummary() {
  const t = d3.select("#gap-sum").html("");
  const brand = id => (S.meta.products.find(p => p.id === id) || {}).brand || id;
  t.append("thead").append("tr").selectAll("th")
    .data(["Product", "National share", "Promotion $", "Class market by county type", "Whitespace", "Promotion to reach par"])
    .join("th").attr("class", (d, i) => i === 1 || i === 2 ? "hide-sm" : null).text(d => d);
  const rows = t.append("tbody").selectAll("tr").data(S.gapSum).join("tr").attr("class", "click")
    .classed("cur", d => S.cur && d.id === S.cur.id)
    .on("click", (e, d) => selectProduct(d.id));
  rows.html(d => {
    const segs = Object.keys(POS).map(k => `<span style="width:${100 * (d.pos[k] || 0)}%;background:${posColor(k)}"
      title="${POS[k].label}: ${fmt.pct(d.pos[k] || 0)} of class fills"></span>`).join("");
    const low = d.pay < LOW_PROMO;
    return `<td>${brand(d.id)}${low ? ' <small class="muted">barely promoted</small>' : ""}</td>
      <td class="hide-sm">${fmt.pct(d.nat_share)}</td><td class="hide-sm">${fmt.usd(d.pay)}</td>
      <td><div class="stack">${segs}</div></td>
      <td>${fmt.pct(d.pos.whitespace || 0)}</td><td>${low ? "–" : fmt.usd(d.gap_ws)}</td>`;
  });
}

function renderGaps() {
  if (!S.gapSum) return;
  renderGapSummary();
  const g = S.cur.gap;
  const svg = d3.select("#gap-scatter").html(""), t = d3.select("#gap-top").html("");
  if (!g) { svg.attr("viewBox", [0, 0, 560, 60]).append("text").attr("x", 10).attr("y", 30).attr("class", "lbl")
              .text("No gap data for this product (no payments or fills)."); return; }
  const pts = g.fips.map((f, i) => ({ f, x: g.pidx[i], y: g.sidx[i], c: g.cfill[i], pos: g.pos[i] }))
    .filter(d => d.pos !== "small" && d.x > 0 && d.y > 0);
  const W = 560, H = 380, m = { t: 10, r: 14, b: 40, l: 52 };
  svg.attr("viewBox", [0, 0, W, H]);
  const ext = vs => { vs = vs.slice().sort(d3.ascending);       // 1st-99th percentile, always spanning 1
    return [Math.min(d3.quantile(vs, 0.01), 0.8) / 1.1, Math.max(d3.quantile(vs, 0.99), 1.25) * 1.1]; };
  const x = d3.scaleLog().domain(ext(pts.map(d => d.x))).range([m.l, W - m.r]).clamp(true);
  const y = d3.scaleLog().domain(ext(pts.map(d => d.y))).range([H - m.b, m.t]).clamp(true);
  const r = d3.scaleSqrt().domain([0, d3.max(pts, d => d.c) || 1]).range([1, 12]);
  const tf = v => d3.format("~r")(+v.toPrecision(1)) + "×";
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(5, tf));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5, tf));
  svg.append("text").attr("class", "lbl").attr("x", W - m.r).attr("y", H - 6).attr("text-anchor", "end").text("promotion vs market size →");
  svg.append("text").attr("class", "lbl").attr("x", m.l + 6).attr("y", m.t + 10).text("↑ share vs national");
  svg.append("line").attr("class", "diag").attr("x1", x(1)).attr("x2", x(1)).attr("y1", m.t).attr("y2", H - m.b);
  svg.append("line").attr("class", "diag").attr("y1", y(1)).attr("y2", y(1)).attr("x1", m.l).attr("x2", W - m.r);
  svg.append("g").selectAll("circle").data(pts.sort((a, b) => b.c - a.c)).join("circle")
    .attr("class", "gap-dot").attr("cx", d => x(d.x)).attr("cy", d => y(d.y)).attr("r", d => r(d.c))
    .attr("fill", d => posColor(d.pos)).style("cursor", "pointer")
    .on("click", (e, d) => showOnMap(d.f))
    .append("title").text(d => `${countyName(d.f)} · ${POS[d.pos].label}\npromotion ${fmt.x(d.x)} · share ${fmt.x(d.y)} · class fills ${fmt.int(d.c)}`);

  const rows = g.fips.map((f, i) => ({ f, c: g.cfill[i], s: g.share[i], si: g.sidx[i], pay: g.pay[i], gap: g.gap[i], pos: g.pos[i] }))
    .filter(d => d.pos === "whitespace").sort((a, b) => S.cur.pay_usd < LOW_PROMO ? b.c - a.c : b.gap - a.gap).slice(0, 12);
  t.append("thead").append("tr").selectAll("th").data(["County", "Class fills", "Share", "vs national", "Promotion $", "To par"])
    .join("th").text(d => d);
  t.append("tbody").selectAll("tr").data(rows).join("tr").attr("class", "click").on("click", (e, d) => showOnMap(d.f))
    .html(d => `<td>${countyName(d.f)}</td><td>${fmt.big(d.c)}</td><td>${fmt.pct(d.s)}</td><td>${fmt.x(d.si)}</td>
                <td>${fmt.usd(d.pay)}</td><td>${S.cur.pay_usd < LOW_PROMO ? "–" : fmt.usd(d.gap)}</td>`);
  if (!rows.length) t.append("caption").attr("class", "muted").text("No whitespace counties.");
}

// ---------------------------------------------------------------- scatter
let scat;
function renderScatter() {
  const W = 560, H = 380, m = { t: 10, r: 14, b: 40, l: 58 };
  const p = S.cur.data;
  const totPay = d3.sum(p.pay), totFill = d3.sum(p.fills);
  const pts = p.fips.map((f, i) => ({ f, x: p.fills[i] / totFill, y: p.pay[i] / totPay, ok: p.ok[i] }))
    .filter(d => d.x > 0 && d.y > 0);
  const svg = d3.select("#scatter").attr("viewBox", [0, 0, W, H]).html("");
  if (!pts.length) { svg.append("text").attr("x", 20).attr("y", 30).attr("class", "lbl").text("No counties with both fills and payments."); return; }
  const ext = d3.extent(pts.flatMap(d => [d.x, d.y]));
  const x = d3.scaleLog().domain(ext).range([m.l, W - m.r]).nice();
  const y = d3.scaleLog().domain(ext).range([H - m.b, m.t]).nice();
  const pf = pctTick;
  const decades = sc => sc.ticks().filter(t => Math.abs(Math.log10(t) - Math.round(Math.log10(t))) < 1e-9);
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(decades(x)).tickFormat(pf));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(decades(y)).tickFormat(pf));
  svg.append("text").attr("class", "lbl").attr("x", W - m.r).attr("y", H - 6).attr("text-anchor", "end").text("share of national fills →");
  svg.append("text").attr("class", "lbl").attr("x", m.l + 6).attr("y", m.t + 10).text("↑ share of payments");
  const [lo, hi] = x.domain();
  svg.append("line").attr("class", "diag").attr("x1", x(lo)).attr("y1", y(lo)).attr("x2", x(hi)).attr("y2", y(hi));
  scat = svg.append("g").selectAll("circle").data(pts, d => d.f).join("circle")
    .attr("class", "dot").attr("cx", d => x(d.x)).attr("cy", d => y(d.y)).attr("r", d => d.ok ? 3 : 2)
    .style("cursor", "pointer").on("click", (e, d) => select(d.f))
    .on("mouseenter", function (e, d) {
      d3.select(this).classed("hl", true);
      d3.select(this).append("title").text(`${countyName(d.f)}\nfills ${d3.format(".3~%")(d.x)} · payments ${d3.format(".3~%")(d.y)}`);
    })
    .on("mouseleave", function () { d3.select(this).classed("hl", d => d.f === S.sel).select("title").remove(); });
  highlightDot(S.sel);
}
function highlightDot(fips) {
  if (!scat) return;
  scat.classed("hl", d => d.f === fips || d.f === S.sel);
  scat.filter(d => d.f === fips || d.f === S.sel).raise();
}

function renderTop() {
  const p = S.cur.data;
  const rows = p.fips.map((f, i) => ({ f, tvs: p.tvs[i], pay: p.pay[i], fills: p.fills[i], ok: p.ok[i] }))
    .filter(d => d.ok && d.tvs != null).sort((a, b) => b.tvs - a.tvs).slice(0, 12);
  const t = d3.select("#top").html("");
  t.append("thead").append("tr").selectAll("th").data(["County", "Promo vs sales", "Promotion $", "Fills"]).join("th").text(d => d);
  t.append("tbody").selectAll("tr").data(rows).join("tr").attr("class", "click").on("click", (e, d) => select(d.f))
    .html(d => `<td>${countyName(d.f)}</td><td>${fmt.x(d.tvs)}</td><td>${fmt.usd(d.pay)}</td><td>${fmt.int(d.fills)}</td>`);
  if (!rows.length) t.append("caption").attr("class", "muted").text("No county has enough evidence for this product.");
}

// ---------------------------------------------------------------- companies
function renderCompanies(cos) {
  const W = 1000, H = 520, m = { t: 14, r: 20, b: 44, l: 64 };
  const pts = cos.filter(d => d.gross_cost > 0 && d.promo_drug > 0);
  const x = d3.scaleLog().domain(d3.extent(pts, d => d.gross_cost)).nice().range([m.l, W - m.r]);
  const y = d3.scaleLog().domain(d3.extent(pts, d => d.promo_drug)).nice().range([H - m.b, m.t]);
  const r = d3.scaleSqrt().domain([0, d3.max(pts, d => d.n_hcps)]).range([2, 18]);
  const svg = d3.select("#co-scatter").attr("viewBox", [0, 0, W, H]);
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(6, fmt.usd));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6, fmt.usd));
  svg.append("text").attr("class", "lbl").attr("x", W - m.r).attr("y", H - 8).attr("text-anchor", "end").text("Medicare Part D + B gross cost →");
  svg.append("text").attr("class", "lbl").attr("x", m.l + 4).attr("y", m.t + 4).text("↑ drug-attributed promotion $");
  const g = svg.append("g").selectAll("g").data(pts).join("g").attr("transform", d => `translate(${x(d.gross_cost)},${y(d.promo_drug)})`);
  g.append("circle").attr("class", "dot").attr("r", d => r(d.n_hcps))
    .append("title").text(d => `${d.parent}\nsales ${fmt.usd(d.gross_cost)} · drug promo ${fmt.usd(d.promo_drug)} · HCPs paid ${fmt.int(d.n_hcps)}`);
  const top = new Set([...pts].sort((a, b) => b.gross_cost - a.gross_cost).slice(0, 8).map(d => d.parent)
    .concat([...pts].sort((a, b) => b.promo_drug - a.promo_drug).slice(0, 5).map(d => d.parent)));
  g.filter(d => top.has(d.parent)).append("text").attr("class", "lbl").attr("x", d => r(d.n_hcps) + 3).attr("y", 4).text(d => d.parent);

  const cols = [["parent", "Parent company", String], ["gross_cost", "Part D+B gross", fmt.usd],
    ["promo_drug", "Drug promotion", fmt.usd], ["promo_all", "All payments", fmt.usd],
    ["per", "Promo per $1k sales", v => v == null ? "–" : "$" + v.toFixed(2)],
    ["n_hcps", "HCPs paid", v => v == null ? "–" : fmt.int(v)], ["n_entities", "Paying entities", v => nz(v)]];
  const rows = cos.map(d => ({ ...d, per: d.gross_cost > 0 && d.promo_drug != null ? d.promo_drug / d.gross_cost * 1000 : null }));
  let key = "gross_cost", dir = -1, all = false;
  const t = d3.select("#co-table");
  const more = d3.select(t.node().parentNode).append("button").attr("class", "more")
    .on("click", () => { all = !all; draw(); });
  const draw = () => {
    rows.sort((a, b) => dir * (((a[key] ?? -Infinity) > (b[key] ?? -Infinity)) - ((a[key] ?? -Infinity) < (b[key] ?? -Infinity))));
    t.html("");
    t.append("thead").append("tr").selectAll("th").data(cols).join("th")
      .text(c => c[1] + (c[0] === key ? (dir < 0 ? " ↓" : " ↑") : ""))
      .on("click", (e, c) => { dir = c[0] === key ? -dir : -1; key = c[0]; draw(); });
    t.append("tbody").selectAll("tr").data(all ? rows : rows.slice(0, 40)).join("tr")
      .html(d => cols.map(c => `<td>${c[2](d[c[0]])}</td>`).join(""));
    more.text(all ? "Show top 40" : `Show all ${rows.length}`);
  };
  draw();
}

// ---------------------------------------------------------------- indications
function renderIndications(ind) {
  const pal = d3.scaleOrdinal([...d3.schemeTableau10, "#17becf", "#8c564b", "#bcbd22"]);
  const draw = () => {
    const k = d3.select("#ind-measure").property("value");
    const byP = d3.group(ind, d => d.product);
    const box = d3.select("#ind-chart").html("");
    const inds = [...new Set(ind.map(d => d.indication))];
    box.append("div").attr("class", "ind-legend").selectAll("span").data(inds).join("span")
      .html(d => `<i style="background:${pal(d)}"></i>${d.replace(/_/g, " ")}`);
    const fmtK = k === "fills_30d" ? fmt.big : fmt.usd;
    for (const p of S.meta.products) {
      const rows = (byP.get(p.id) || []).filter(d => d[k] > 0);
      const tot = d3.sum(rows, d => d[k]);
      const row = box.append("div").attr("class", "ind-row");
      row.append("div").text(p.brand);
      const bar = row.append("div").attr("class", "ind-bar");
      bar.selectAll("span").data(rows).join("span")
        .style("width", d => (100 * d[k] / (tot || 1)) + "%").style("background", d => pal(d.indication))
        .attr("title", d => `${d.indication.replace(/_/g, " ")}: ${fmtK(d[k])} (${fmt.pct(d[k] / tot)})`);
      row.append("div").attr("class", "ind-total").text(tot ? fmtK(tot) : "–");
    }
  };
  d3.select("#ind-measure").on("change", draw);
  // products list comes from meta; wait until it's set
  const wait = () => S.meta ? draw() : setTimeout(wait, 50);
  wait();
}

// ---------------------------------------------------------------- models
function coefPlot(sel, rows, { label, est, lo, hi, unit }) {
  const W = Math.max(300, d3.select(sel).node().parentNode.getBoundingClientRect().width - 32);
  const rowH = 36, m = { t: 12, r: 64, b: 34, l: 96 }, H = m.t + m.b + rowH * rows.length;
  const svg = d3.select(sel).attr("viewBox", [0, 0, W, H]).attr("width", W).attr("height", H).html("");
  const ext = d3.extent([0, ...rows.flatMap(r => [r[lo], r[hi]])]);
  const x = d3.scaleLinear().domain(ext).nice().range([m.l, W - m.r]);
  const y = d3.scaleBand().domain(rows.map(r => r[label])).range([m.t, H - m.b]).padding(0.4);
  svg.append("g").attr("class", "axis grid").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(W < 500 ? 4 : 7).tickSize(-(H - m.t - m.b)).tickFormat(v => (v > 0 ? "+" : "") + v + unit));
  svg.append("line").attr("class", "diag").attr("x1", x(0)).attr("x2", x(0)).attr("y1", m.t).attr("y2", H - m.b);
  const g = svg.append("g").selectAll("g").data(rows).join("g")
    .attr("transform", r => `translate(0,${y(r[label]) + y.bandwidth() / 2})`);
  g.append("text").attr("class", "lbl").attr("x", m.l - 10).attr("y", 4).attr("text-anchor", "end").text(r => r[label]);
  g.append("line").attr("x1", r => x(r[lo])).attr("x2", r => x(r[hi])).attr("stroke", "var(--accent)").attr("stroke-width", 3).attr("stroke-linecap", "round");
  g.append("circle").attr("cx", r => x(r[est])).attr("r", 6).attr("fill", "var(--accent)").attr("stroke", "var(--panel)").attr("stroke-width", 2);
  g.append("text").attr("class", "lbl").attr("x", r => x(r[hi]) + 8).attr("y", 4)
    .text(r => (r[est] > 0 ? "+" : "") + r[est].toFixed(unit === " pp" ? 1 : 2) + unit);
}

function renderModels(M) {
  const brand = id => (S.meta.products.find(p => p.id === id) || { brand: id }).brand;
  coefPlot("#m1", M.m1.map(r => ({ ...r, name: brand(r.product) })),
    { label: "name", est: "paid_pp", lo: "paid_lo", hi: "paid_hi", unit: " pp" });
  const top = [...M.m1].sort((a, b) => b.paid_pp - a.paid_pp)[0];
  d3.select("#m1-note").text(
    `Largest gap: ${brand(top.product)}, +${top.paid_pp.toFixed(1)} points of class share among paid prescribers. ` +
    `Payments naming a rival go with a lower share for every product (e.g. ` +
    M.m1.map(r => `${brand(r.product)} ${r.rival_pp_per_log.toFixed(1)}`).join(", ") + " pp per log $).");
  const cls = c => (S.meta.products.find(p => p.class === c) || { class_name: c }).class_name;
  const short = { DOAC: "DOACs", SGLT2: "SGLT2", GLP1: "GLP-1", T2_BIOLOGIC: "T2 biologics", BASAL_INSULIN: "Basal insulin" };
  coefPlot("#m2", M.m2.map(r => ({ ...r, name: short[r.class] || r.class })),
    { label: "name", est: "beta", lo: "lo", hi: "hi", unit: "" });
  const t = d3.select("#m3").html("");
  t.append("thead").append("tr").selectAll("th")
    .data(["Class", "Burden (z)", "SVI (z)", "Sales elasticity", "Spatial ρ"]).join("th").text(d => d);
  const cell = (b, se) => {
    const sig = Math.abs(b / se) > 1.96;
    const v = Math.abs(b) < 0.005 ? "0.00" : (b > 0 ? "+" : "") + b.toFixed(2);
    return `<td${sig ? "" : ' class="muted"'}>${v}${sig ? "" : " ns"}</td>`;
  };
  t.append("tbody").selectAll("tr").data(M.m3).join("tr").html(r =>
    `<td>${cls(r.class)}</td>${cell(r.coef.prev_z.lag, r.coef.prev_z.lag_se)}${cell(r.coef.svi_z.lag, r.coef.svi_z.lag_se)}` +
    `${cell(r.coef.log_fills_pc.lag, r.coef.log_fills_pc.lag_se)}${cell(r.rho, r.rho_se)}`);
  d3.select("#m3-note").text("Coefficients on log promotion per 1,000 aged 65+. ns = not significant at 5%. " +
    "Burden: diabetes (SGLT2, GLP-1), coronary heart disease (DOAC, AF is not in PLACES), asthma (T2 biologics).");
  if (M.m5 && M.m5.length) {
    coefPlot("#m5", M.m5.map(r => ({ name: brand(r.product), est: r.started.est, lo: r.started.lo, hi: r.started.hi })),
      { label: "name", est: "est", lo: "lo", hi: "hi", unit: " pp" });
    d3.select("#m5-note").text("Prescribers who stopped being paid: " +
      M.m5.map(r => `${brand(r.product)} ${(r.stopped.est > 0 ? "+" : "") + r.stopped.est.toFixed(1)}`).join(", ") +
      " pp. Not proof of causation: companies may start paying prescribers whose use is already rising.");
  } else d3.select("#m5-card").remove();
  if (M.m6 && M.m6.length) renderM6(M.m6, brand); else d3.select("#m6-card").remove();
  if (M.m7 && M.m7.length) renderM7(M.m7, brand); else d3.select("#m7-card").remove();
  if (M.gp) renderGP(M.gp);
}

const sgn = (v, d = 1) => (v > 0 ? "+" : "") + v.toFixed(d);
const ciCell = (c, d = 1) => {
  if (!c) return '<td class="muted" title="too few prescribers to estimate">–</td>';
  const sig = c.lo > 0 || c.hi < 0;
  return `<td class="${sig ? "sig" : "muted"}" title="95% CI ${sgn(c.lo, d)} to ${sgn(c.hi, d)}">${sgn(c.est, d)}${sig ? "" : '<small class="ns"> ns</small>'}</td>`;
};

function renderM6(R, brand) {
  const t = d3.select("#m6").html("");
  t.append("thead").append("tr").selectAll("th")
    .data(["Product", "Meals only", "Other", "Speaker", "New meals"]).join("th").text(d => d);
  t.append("tbody").selectAll("tr").data(R).join("tr").html(r =>
    `<td>${brand(r.product)}</td>${ciCell(r.cross.meals_only)}${ciCell(r.cross.other_nonmeal)}${ciCell(r.cross.speaker)}` +
    (r.start && r.start.meals_only ? ciCell(r.start.meals_only, 2) : "<td>–</td>"));
  const nsp = R.map(r => r.upgrade ? r.upgrade.n.became_speaker : null).filter(v => v != null);
  d3.select("#m6-note").text(
    "Speaker fees go with the biggest gaps (" + R.filter(r => r.cross.speaker).map(r => `${brand(r.product)} ${sgn(r.cross.speaker.est)}`).join(", ") +
    " pp), but they go to a small, stable group of top prescribers: " +
    (nsp.length ? `only ${d3.min(nsp)}–${d3.max(nsp)} meals-only prescribers per product moved up to speaker fees in a year, ` : "") +
    "too few to tell selection from effect. New meals (prescribers who started getting meals this year) go with changes of " +
    "about a point or less, except " + brand(d3.greatest(R, r => r.start && r.start.meals_only ? Math.abs(r.start.meals_only.est) : -1).product) + ". Grey / ns = 95% CI includes 0.");
}

function renderM7(R, brand) {
  const box = d3.select("#m7").html("");
  const [y0, y1, y2] = R[0].years;
  const series = r => [
    { cls: "c1", label: `first paid ${y2}`, pts: [
      { e: -2, ...r[`c${y2}_pre2`] }, { e: -1, est: 0, lo: 0, hi: 0, ref: true }, { e: 0, ...r[`c${y2}_e0`] }] },
    { cls: "c2", label: `first paid ${y1}`, pts: [
      { e: -1, est: 0, lo: 0, hi: 0, ref: true }, { e: 0, ...r[`c${y1}_e0`] }, { e: 1, ...r[`c${y1}_e1`] }] },
  ];
  const all = R.flatMap(r => series(r).flatMap(s => s.pts.flatMap(p => [p.lo, p.hi])));
  const yd = d3.extent([0, ...all]);
  R.forEach(r => {
    const W = 260, H = 190, m = { t: 22, r: 10, b: 34, l: 40 };
    const svg = box.append("svg").attr("class", "es").attr("viewBox", [0, 0, W, H]);
    const x = d3.scalePoint().domain([-2, -1, 0, 1]).range([m.l + 10, W - m.r - 10]);
    const y = d3.scaleLinear().domain(yd).nice().range([H - m.b, m.t]);
    svg.append("text").attr("x", m.l).attr("y", 14).attr("font-size", 12).attr("font-weight", 600).attr("fill", "currentColor").text(brand(r.product));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickFormat(e => ({ "-2": "−2", "-1": "−1", "0": "paid", "1": "+1" })[e]));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v => sgn(v, 0)));
    svg.append("line").attr("class", "diag").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
    series(r).forEach((s, j) => {
      const dx = j ? 4 : -4, g = svg.append("g").attr("class", s.cls);
      g.append("path").attr("class", `ln ${s.cls}`).attr("d", d3.line().x(p => x(p.e) + dx).y(p => y(p.est))(s.pts));
      g.selectAll("line.ci").data(s.pts.filter(p => !p.ref)).join("line").attr("class", `ci ${s.cls}`)
        .attr("x1", p => x(p.e) + dx).attr("x2", p => x(p.e) + dx).attr("y1", p => y(p.lo)).attr("y2", p => y(p.hi));
      g.selectAll("circle").data(s.pts).join("circle").attr("class", p => p.ref ? `ref ${s.cls}` : s.cls)
        .attr("cx", p => x(p.e) + dx).attr("cy", p => y(p.est)).attr("r", 4)
        .append("title").text(p => p.ref ? `${s.label}: reference year` : `${s.label}: ${sgn(p.est, 2)} pp [${sgn(p.lo, 2)}, ${sgn(p.hi, 2)}]`);
    });
    svg.append("text").attr("class", "k").attr("x", W - m.r).attr("y", 14).attr("text-anchor", "end")
      .text(`n = ${fmt.int(r.n_npi)}`);
  });
  const key = box.append("p").attr("class", "help").style("grid-column", "1 / -1");
  key.html(`<span style="color:var(--accent)">●</span> first paid ${y2} &nbsp; <span style="color:#d1495b">●</span> first paid ${y1} · ` +
    `x-axis: years relative to first payment; y-axis: product share of class fills (pp) vs never-paid peers.`);
  const pre = R.map(r => r[`c${y2}_pre2`]);
  const flat = pre.filter(c => c.lo <= 0 && c.hi >= 0).length;
  d3.select("#m7-note").text(`Pre-trend check: for ${flat} of ${R.length} products the ${y2} group's share in ${y0} ` +
    `was not significantly different from the year before payment (95% CI includes 0).`);
}

// ---------------------------------------------------------------- M4: Gaussian process
const GP_SHORT = { DOAC: "DOACs (blood thinners)", SGLT2: "SGLT2 (diabetes/heart)", GLP1: "GLP-1 (diabetes)", T2_BIOLOGIC: "T2 biologics (asthma/eczema)" };
const GP_COV = { log_fills_pc: "Sales (fills per 1k 65+)", prev: "Disease prevalence (%)", svi: "SVI",
                 log_income: "Median income", log_pop: "Population" };
const GP_CV = [["linear", "Linear (covariates)"], ["gp_cov", "GP covariates"], ["gp_space", "GP location"],
               ["gp_both", "GP location + covariates"]];
const pctEff = v => { const p = (Math.exp(v) - 1) * 100; return (p > 0 ? "+" : "") + d3.format(".0f")(p) + "%"; };

function renderGP(G) {
  const sel = d3.select("#gp-class");
  if (!sel.selectAll("option").size()) {
    sel.selectAll("option").data(G.classes).join("option").attr("value", d => d.class).text(d => GP_SHORT[d.class] || d.class);
    sel.on("change", () => renderGP(G));
    d3.select("#gp-layer").on("change", () => renderGP(G));
  }
  const r = G.classes.find(d => d.class === sel.property("value")) || G.classes[0];
  const sh = r.shares, rg = r.range_km;
  d3.select("#gp-kpis").html("").selectAll("div").data([
    ["Counties", fmt.int(r.n)],
    ["Local range", d3.format(",.0f")(rg.local) + " km"],
    ["Regional range", d3.format(",.0f")(rg.regional) + " km"],
    ["Variance: location", d3.format(".0%")(sh.space)],
    ["Variance: covariates", d3.format(".0%")(sh.covariates)],
    ["Unexplained", d3.format(".0%")(sh.residual)],
  ]).join("div").attr("class", "kpi").html(d => `<div class="k">${d[0]}</div><div class="v">${d[1]}</div>`);
  gpMap(r);
  gpCV(r);
  gpCurves(r);
}

function gpMap(r) {
  const layer = d3.select("#gp-layer").property("value");
  const vals = r[layer];
  const W = Math.max(300, d3.select("#gp-map").node().parentNode.getBoundingClientRect().width), H = W * 0.62;
  const feats = S.geo.features.filter(f => !["02", "15", "72"].includes(f.id.slice(0, 2)));
  const path = d3.geoPath(d3.geoAlbersUsa().fitSize([W, H], { type: "FeatureCollection", features: feats }));
  const v = Object.values(vals).map(Math.abs).sort(d3.ascending);
  const lim = d3.quantile(v, 0.98) || 1;
  const col = d3.scaleDiverging(t => d3.interpolateRdBu(1 - t)).domain([-lim, 0, lim]).clamp(true);
  const svg = d3.select("#gp-map").attr("viewBox", [0, 0, W, H]).attr("width", W).attr("height", H).html("");
  svg.append("g").selectAll("path").data(feats).join("path").attr("d", path)
    .attr("fill", f => vals[f.id] == null ? "var(--nodata)" : col(vals[f.id]))
    .append("title").text(f => `${countyName(f.id)}\n` + (vals[f.id] == null ? "no data" : pctEff(vals[f.id]) + " promotion vs. average"));
  svg.append("g").selectAll("path").data(S.states.features.filter(f => !["02", "15", "72"].includes(f.id)))
    .join("path").attr("class", "st").attr("d", path);
  const lg = d3.select("#gp-legend").html("");
  const LW = Math.min(W, 360), ls = lg.append("svg").attr("viewBox", [0, 0, LW, 34]).attr("width", LW);
  const id = "gpl" + Math.random().toString(36).slice(2);
  ls.append("defs").append("linearGradient").attr("id", id).selectAll("stop").data(d3.range(11))
    .join("stop").attr("offset", i => i * 10 + "%").attr("stop-color", i => col(-lim + (2 * lim * i) / 10));
  ls.append("rect").attr("x", 20).attr("y", 4).attr("width", LW - 40).attr("height", 12).attr("rx", 2).attr("fill", `url(#${id})`);
  [[-lim, 20, "start"], [0, LW / 2, "middle"], [lim, LW - 20, "end"]].forEach(([t, x, a]) =>
    ls.append("text").attr("x", x).attr("y", 30).attr("text-anchor", a).attr("fill", "currentColor").attr("font-size", 11).text(pctEff(t)));
  lg.append("div").text({ space_effect: "Promotion explained by location alone, vs. a county with the same covariates elsewhere.",
                          local_effect: "Short-range part only: metro-area / sales-territory pockets.",
                          cov_effect: "Promotion explained by the county's covariates alone." }[layer]);
}

function gpCV(r) {
  const rows = GP_CV.map(([k, l]) => ({ k, l, r2: r.cv[k].r2, I: r.cv[k].moran_I }));
  const W = Math.max(280, d3.select("#gp-cv").node().parentNode.getBoundingClientRect().width), rowH = 30;
  const m = { t: 6, r: 48, b: 24, l: 160 }, H = m.t + m.b + rowH * rows.length;
  const svg = d3.select("#gp-cv").attr("viewBox", [0, 0, W, H]).attr("width", W).attr("height", H).html("");
  const x = d3.scaleLinear().domain([0, Math.max(0.7, d3.max(rows, d => d.r2))]).nice().range([m.l, W - m.r]);
  const y = d3.scaleBand().domain(rows.map(d => d.l)).range([m.t, H - m.b]).padding(0.3);
  svg.append("g").attr("class", "axis grid").attr("transform", `translate(0,${H - m.b})`)
    .call(d3.axisBottom(x).ticks(4).tickSize(-(H - m.t - m.b)));
  const g = svg.append("g").selectAll("g").data(rows).join("g");
  g.append("rect").attr("x", m.l).attr("y", d => y(d.l)).attr("height", y.bandwidth())
    .attr("width", d => Math.max(0, x(d.r2) - m.l)).attr("fill", d => d.k === "gp_both" ? "var(--accent)" : "var(--muted)").attr("rx", 2);
  g.append("text").attr("class", "lbl").attr("x", m.l - 8).attr("y", d => y(d.l) + y.bandwidth() / 2 + 4).attr("text-anchor", "end").text(d => d.l);
  g.append("text").attr("class", "lbl").attr("x", d => x(d.r2) + 6).attr("y", d => y(d.l) + y.bandwidth() / 2 + 4).text(d => d.r2.toFixed(2));
  const a = r.cv.linear, b = r.cv.gp_both;
  d3.select("#gp-cv-note").text(`Leftover spatial clustering in the errors (Moran's I): ${a.moran_I.toFixed(2)} for the linear model, ` +
    `${b.moran_I.toFixed(2)} for GP location + covariates. Closer to 0 = the location terms soaked up the geographic pattern.` +
    stabilityNote(r.class));
}

function stabilityNote(cls) {
  const st = ((S.models && S.models.gp && S.models.gp.stability) || []).find(x => x.class === cls);
  if (!st || st.space_corr == null) return "";
  return ` Refit on ${st.year0} data: CV R² ${st.cv_lin0.toFixed(2)} → ${st.cv0.toFixed(2)}, and the location effect ` +
    `correlates ${st.space_corr.toFixed(2)} county by county with this year's, so the pattern is stable.`;
}

function gpCurves(r) {
  const box = d3.select("#gp-curves").html("");
  const all = Object.values(r.curves).flatMap(c => c.mean.map((m, i) => [m - 1.645 * c.sd[i], m + 1.645 * c.sd[i]]).flat());
  const yd = d3.extent(all);
  Object.entries(r.curves).forEach(([k, c]) => {
    const W = 260, H = 170, m = { t: 22, r: 10, b: 30, l: 44 };
    const svg = box.append("svg").attr("viewBox", [0, 0, W, H]);
    const logx = ["log_income", "log_pop", "log_fills_pc"].includes(k);
    const x = (logx ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(c.x)).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain(yd).nice().range([H - m.b, m.t]);
    const pts = c.x.map((v, i) => ({ x: v, m: c.mean[i], lo: c.mean[i] - 1.645 * c.sd[i], hi: c.mean[i] + 1.645 * c.sd[i] }));
    svg.append("text").attr("x", m.l).attr("y", 14).attr("font-size", 12).attr("font-weight", 600).attr("fill", "currentColor").text(GP_COV[k] || k);
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(3, logx ? "~s" : "~r"));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(pctEff));
    svg.append("line").attr("class", "diag").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
    svg.append("path").attr("class", "band").attr("d", d3.area().x(d => x(d.x)).y0(d => y(d.lo)).y1(d => y(d.hi))(pts));
    svg.append("path").attr("class", "line").attr("d", d3.line().x(d => x(d.x)).y(d => y(d.m))(pts));
  });
}

// ---------------------------------------------------------------- about
function renderAbout() {
  const t = d3.select("#qa");
  t.append("tbody").selectAll("tr").data(S.meta.qa).join("tr")
    .html(d => `<td>${d.check}</td><td>${d.value == null ? "–" : fmt.num(d.value)}</td>`);
  d3.select("#built").text(`Data year ${S.meta.year} · built ${S.meta.built_at}`);
}
})();
