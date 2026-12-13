/* Calculadora de macros - frontend sin dependencias. Iconos: icons.js · Gráficas: charts.js */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const MEALS = ["desayuno", "comida", "merienda", "cena", "otro"];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r0 = (n) => Math.round(n);
const r1 = (n) => Math.round(n * 10) / 10;
const toNum = (v) => parseFloat(String(v).replace(",", ".")) || 0;

// La fecha se detecta en el navegador (hora local), así no depende de la zona horaria del servidor.
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const shiftDay = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return isoDate(d); };
const guessMeal = () => { const h = new Date().getHours(); return h < 11 ? "desayuno" : h < 16 ? "comida" : h < 19 ? "merienda" : "cena"; };

const CATEGORIES = [
  ["todos", "Todos"],
  ["desayuno", "Desayunos"],
  ["lacteos", "Lácteos / Boles"],
  ["carnes_pescados", "Carnes / Pescados"],
  ["hidratos_panes", "Hidratos / Panes"],
  ["combos", "Combos"],
  ["otros", "Otros"]
];

const categoryChips = (sel, idPrefix = "catFilter") => `
  <div class="cat-scroll" id="${idPrefix}">
    ${CATEGORIES.map(([k, label]) => `<button type="button" class="cat-chip ${k === sel ? "on" : ""}" data-cat="${k}">${label}</button>`).join("")}
  </div>
`;

// Caching local en localStorage para carga instantánea y persistencia offline
function getLocalCache(key, fallback = null) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function setLocalCache(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

let lastToday = isoDate(new Date());
const state = {
  tab: "today",
  date: lastToday,
  foodQuery: "",
  histDays: 7,
  histMode: "days",
  histWeeks: 12,
  weightDays: 14,
  weightChartMode: "days",
  weightChartDays: 90,
  workoutDays: 90,
  workoutExercise: "",
  workoutMetric: "1rm",
  histSinceFirst: false,
  foodCat: "todos",
  presetCat: "todos",
};

// ---------------------------------------------------------------------- red
async function api(method, url, body) {
  const headers = { "X-App-UI": "1" };
  try {
    const sess = localStorage.getItem("macros_session");
    if (sess) headers["X-Session-Token"] = sess;
  } catch {}
  const opt = { method, headers, credentials: "same-origin" };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opt); }
  catch {
    // Si estamos sin conexión, intentar devolver caché de localStorage para peticiones GET
    if (method === "GET") {
      const cached = getLocalCache("api_cache:" + url);
      if (cached) return cached;
    }
    toast("Sin conexión con el servidor"); throw new Error("offline");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith("/api/auth/")) { closeSheet(); renderLogin(); throw new Error("auth"); }
  if (!res.ok) { toast(data.error || "Error"); throw new Error(data.error || res.statusText); }
  if (method === "GET") setLocalCache("api_cache:" + url, data);
  return data;
}

let toastTimer;
function toast(msg, ok = false) {
  const t = $("#toast"); t.innerHTML = (ok ? icon("check", 16) : "") + esc(msg); t.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 2400);
}

// ------------------------------------------------------------------ hojas modales
let sheetCleanup = null;
function openSheet(html, { onClose } = {}) { sheetCleanup = onClose || null; $("#sheet").innerHTML = html; $("#modal").classList.remove("hidden"); $("#sheet").scrollTop = 0; }
function closeSheet() { sheetCleanup?.(); sheetCleanup = null; $("#modal").classList.add("hidden"); $("#sheet").innerHTML = ""; }
$("#modal").addEventListener("mousedown", (e) => { if (e.target.id === "modal") closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden")) closeSheet(); });
$("#sheet").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "file" && $("#ok")) { e.preventDefault(); $("#ok").click(); } });
const sheetHead = (title) => `<div class="head"><h1>${esc(title)}</h1><button class="icon-btn ghost" onclick="closeSheet()" aria-label="Cerrar">${icon("x", 22)}</button></div>`;

// ---------------------------------------------------------------- piezas de UI
const macroLine = (m) => `<span class="macros"><b class="mp">P ${r1(m.protein)}</b> · <b class="mc">C ${r1(m.carbs)}</b> · <b class="mf">G ${r1(m.fat)}</b></span>`;
const thumb = (f, fallback = "apple") => f.photo ? `<img class="thumb" loading="lazy" src="/uploads/${esc(f.photo)}" alt="">` : `<div class="thumb">${icon(fallback, 22)}</div>`;
const scaleFood = (f, g) => ({ kcal: f.kcal * g / 100, protein: f.protein * g / 100, carbs: f.carbs * g / 100, fat: f.fat * g / 100 });
const mealChips = (sel) => `<div class="chips" id="mealChips">${MEALS.map((m) => `<button type="button" class="chip ${m === sel ? "on" : ""}" data-meal="${m}">${icon(MEAL_ICON[m], 15)} ${m}</button>`).join("")}</div>`;
function bindMealChips() { $$("#mealChips .chip").forEach((b) => b.onclick = () => { $$("#mealChips .chip").forEach((x) => x.classList.remove("on")); b.classList.add("on"); }); }
const selectedMeal = () => $("#mealChips .chip.on")?.dataset.meal || "otro";
const foodRow = (f, extra = "", fallback = "apple") => `<div class="item" data-id="${f.id ?? ""}">${thumb(f, fallback)}
  <div class="grow"><div class="title">${esc(f.name)}${f.brand ? ` <span class="muted">${esc(f.brand)}</span>` : ""}</div>
  <span class="macros">100 g · <b class="mp">P ${r1(f.protein)}</b> · <b class="mc">C ${r1(f.carbs)}</b> · <b class="mf">G ${r1(f.fat)}</b></span></div>
  <div class="kcal-tag">${r0(f.kcal)}<small>kcal</small></div>${extra}</div>`;
const emptyBox = (ic, text) => `<div class="empty">${icon(ic, 40)}<div>${text}</div></div>`;

// ----------------------------------------------------------------- navegación
const TABS = [
  ["today", "home", "Hoy"],
  ["presets", "zap", "Presets"],
  ["foods", "apple", "Alimentos"],
  ["weights", "gauge", "Peso"],
  ["workouts", "dumbbell", "Entreno"],
  ["progress", "chart", "Progreso"],
  ["settings", "sliders", "Ajustes"],
];
function applyLayoutMode() {
  const mode = localStorage.getItem("layout_mode") || "mobile";
  document.body.classList.toggle("pc-mode", mode === "pc");
}
function toggleLayoutMode() {
  const next = (localStorage.getItem("layout_mode") || "mobile") === "pc" ? "mobile" : "pc";
  localStorage.setItem("layout_mode", next);
  applyLayoutMode();
  applyLayoutMode();
  buildNav();
  toast(next === "pc" ? "Modo PC (pantalla ancha) activado" : "Modo Móvil activado", true);
}
function buildNav() {
  const isPc = (localStorage.getItem("layout_mode") || "mobile") === "pc";
  $("#tabs").innerHTML = `<div class="brand">${icon("flame", 30)}</div>` + TABS.map(([id, ic, label]) =>
    `<button data-tab="${id}" class="${id === state.tab ? "active" : ""}">${icon(ic, 22)}${label}</button>`).join("") +
    `<button type="button" id="btnLayoutMode" class="pc-layout-btn ${isPc ? "on" : ""}" title="${isPc ? "Cambiar a vista Móvil" : "Cambiar a vista PC (pantalla ancha)"}">${icon(isPc ? "phone" : "monitor", 20)}${isPc ? "Móvil" : "PC"}</button>`;
  $$("#tabs button[data-tab]").forEach((b) => b.onclick = () => go(b.dataset.tab));
  $("#btnLayoutMode")?.addEventListener("click", toggleLayoutMode);
}
function go(tab) { state.tab = tab; buildNav(); render(); }
function render() {
  document.body.classList.remove("locked");
  ({ today: renderToday, presets: renderPresets, foods: renderFoods, weights: renderWeights, workouts: renderWorkouts, progress: renderProgress, settings: renderSettings })[state.tab]();
  window.scrollTo(0, 0);
}
// Si la app se queda abierta toda la noche, al volver pasa a "hoy" sola
document.addEventListener("visibilitychange", () => {
  const now = isoDate(new Date());
  if (!document.hidden && now !== lastToday) { if (state.date === lastToday) state.date = now; lastToday = now; if (state.tab === "today") renderToday(); }
});

// ============================================================================ HOY
async function renderToday() {
  const [d, wData] = await Promise.all([
    api("GET", `/api/day/${state.date}`),
    api("GET", `/api/workouts?date=${state.date}`).catch(() => ({ exercises: [], summary: { total_exercises: 0, total_sets: 0, total_volume: 0 } })),
  ]);
  const isToday = state.date === isoDate(new Date());
  const label = parseISO(state.date).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  const g = d.goals, t = d.totals, remaining = g.kcal - t.kcal;
  const pct = (v, goal) => Math.min(100, goal ? (v / goal) * 100 : 0);
  const macro = (key, name, ic, cls, color) => `<div class="macro"><div class="top"><span class="${cls}">${icon(ic, 14)}</span>${name}</div>
      <div class="val">${r0(t[key])}<small> / ${r0(g[key])} g</small></div>
      <div class="bar ${t[key] > g[key] ? "over" : ""}"><i style="width:${pct(t[key], g[key])}%;background:${color}"></i></div></div>`;

  const byMeal = {};
  d.entries.forEach((e) => (byMeal[e.meal] ||= []).push(e));
  const meals = MEALS.filter((m) => byMeal[m]).map((m) => {
    const list = byMeal[m], sum = list.reduce((a, e) => a + e.kcal, 0);
    const canPreset = list.filter((e) => e.kind === "food" && e.food_id).length > 0;
    return `<div class="meal-section"><div class="meal-head"><h2>${icon(MEAL_ICON[m], 16)} ${m} · ${r0(sum)} kcal</h2>
      ${canPreset ? `<button class="icon-btn ghost" title="Guardar como preset" onclick="saveMealAsPreset('${m}')">${icon("bookmark", 18)}</button>` : ""}</div>` +
      list.map((e) => `<div class="item" onclick="editEntry(${e.id})">
        <div class="thumb ${e.kind === "quick" ? "accent" : ""}">${icon(e.kind === "quick" ? "flame" : "utensils", 21)}</div>
        <div class="grow"><div class="title">${esc(e.name)}${e.grams ? ` <span class="muted">${r0(e.grams)} g</span>` : ""}</div>
          ${e.protein || e.carbs || e.fat ? macroLine(e) : '<span class="macros">solo calorías</span>'}</div>
        <div class="kcal-tag">${r0(e.kcal)}<small>kcal</small></div></div>`).join("") + `</div>`;
  }).join("");

  const workoutBlock = (wData.exercises && wData.exercises.length) ? `
    <div class="meal-head" style="margin-top:24px">
      <h2>${icon("dumbbell", 16)} Entreno · ${wData.summary.total_exercises} ej. · ${wData.summary.total_sets} series${wData.summary.relative_index ? ` · ${wData.summary.relative_index}% rend.` : ""}</h2>
      <button class="btn small ghost" onclick="go('workouts')">${icon("chart", 14)} Analizar</button>
    </div>
    <div class="pc-grid-cards">
    ${wData.exercises.map((ex) => {
      const bs = ex.best_set;
      let bestTxt = "";
      if (bs) {
        if (bs.is_dropset) bestTxt = `Mejor: Dropset ${bs.weight} kg (~21r)`;
        else if (bs.is_assisted) bestTxt = `Mejor: ${bs.weight} kg ef. × ${bs.reps}`;
        else if (bs.weight > 0) bestTxt = `Mejor: ${bs.weight} ${esc(bs.weight_unit)} × ${bs.reps}`;
        else if (bs.distance > 0) bestTxt = `${bs.distance} ${esc(bs.distance_unit)}`;
        else bestTxt = bs.time || `${bs.reps} reps`;
      }
      const diffTxt = ex.prev_diff_pct !== null && ex.prev_diff_pct !== undefined
        ? `<span style="font-size:.74rem;font-weight:700;color:${ex.prev_diff_pct >= 0 ? "var(--accent)" : "var(--danger)"}">${ex.prev_diff_pct >= 0 ? "+" : ""}${ex.prev_diff_pct}% vs ant.</span>`
        : (ex.relative_index ? `<span class="muted" style="font-size:.74rem">${ex.relative_index}% rel.</span>` : "");
      return `<div class="workout-card">
        <div class="row between">
          <div class="grow">
            <div class="row" style="gap:6px;margin-bottom:2px;flex-wrap:wrap">
              ${ex.category ? `<span class="ex-cat">${esc(ex.category)}</span>` : ""}
              ${ex.is_assisted ? `<span class="ex-cat" style="background:color-mix(in srgb,var(--accent) 15%,transparent);color:var(--accent)">Asistida · BW ${ex.bodyweight}kg</span>` : ""}
              ${ex.is_multipower ? `<span class="ex-cat" style="background:color-mix(in srgb,var(--p) 15%,transparent);color:var(--p)">Multipower +11.6kg</span>` : ""}
              <span class="muted" style="font-size:.76rem">${ex.sets_count} serie(s)</span>
              ${diffTxt}
            </div>
            <div class="title" style="font-size:1rem">${esc(ex.exercise)}</div>
          </div>
          ${bestTxt ? `<div class="chip" style="cursor:default;font-size:.75rem;color:var(--accent)">${esc(bestTxt)}</div>` : ""}
        </div>
        <div class="set-pills">
          ${ex.sets.map((s) => {
            const isBest = bs && s.id === bs.id && ex.sets.length > 1 && (s.weight > 0 || s.effective_reps > 0);
            const label = s.is_dropset
              ? `Dropset ${s.weight}kg (~21r: -25/-50%)`
              : s.is_assisted
                ? `${s.weight}kg ef. (asist. ${s.raw_weight}) × ${s.reps}`
                : s.weight > 0
                  ? `${s.weight}${esc(s.weight_unit)} × ${s.reps}`
                  : s.distance > 0
                    ? `${s.distance} ${esc(s.distance_unit)}${s.time ? " · " + esc(s.time) : ""}`
                    : s.time
                      ? esc(s.time)
                      : `${s.reps} reps`;
            return `<span class="set-pill ${isBest ? "best" : ""}">${label}</span>`;
          }).join("")}
        </div>
      </div>`;
    }).join("")}
    </div>` : "";

  $("#view").innerHTML = `
    <div class="datebar">
      <button class="icon-btn" onclick="changeDay(-1)" aria-label="Día anterior">${icon("left", 22)}</button>
      <div class="date" onclick="pickDate()"><strong>${isToday ? "Hoy" : label}</strong><span class="muted">${isToday ? label : "Toca para cambiar de día"}</span></div>
      ${isToday ? "" : `<button class="chip on" onclick="state.date=isoDate(new Date());renderToday()">Hoy</button>`}
      <a class="icon-btn" href="/api/export/pdf?mode=meals&days=1&date=${state.date}" download="informe_dia_${state.date}.pdf" title="Descargar PDF del día (${state.date})" aria-label="Descargar PDF del día">${icon("download", 20)}</a>
      <button class="icon-btn" onclick="changeDay(1)" aria-label="Día siguiente">${icon("right", 22)}</button>
    </div>
    <div class="pc-today-top">
      <div class="card">
        <div class="summary">
          <div class="ring-wrap">${ringChart(t.kcal, g.kcal)}
            <div class="center"><div class="big">${r0(t.kcal)}</div><div class="muted">kcal</div></div></div>
          <div class="stats">
            <div class="stat">
              <div class="lbl">${
                remaining >= 0
                  ? "Te quedan"
                  : t.kcal <= g.kcal * 1.10
                  ? "En rango (±10%)"
                  : "Te has pasado"
              }</div>
              <div class="val" style="color:${
                remaining >= 0
                  ? "var(--accent)"
                  : t.kcal <= g.kcal * 1.10
                  ? "var(--accent)"
                  : "var(--danger)"
              }">${remaining < 0 && t.kcal <= g.kcal * 1.10 ? "+" : ""}${r0(Math.abs(remaining))} kcal</div>
            </div>
            <div class="stat"><div class="lbl">Déficit vs TDEE (${r0(toNum(d.tdee || 3000))})</div>
              <div class="val" style="color:var(--accent)">${(toNum(d.tdee || 3000) - t.kcal) >= 0 ? `-${r0(toNum(d.tdee || 3000) - t.kcal)}` : `+${r0(t.kcal - toNum(d.tdee || 3000))}`} kcal</div></div>
            <div class="stat"><div class="lbl">Objetivo</div><div class="val">${r0(g.kcal)} kcal</div></div>
          </div>
        </div>
        <div class="macro-grid">${macro("protein", "Proteína", "beef", "mp", "var(--p)")}${macro("carbs", "Hidratos", "wheat", "mc", "var(--c)")}${macro("fat", "Grasa", "droplet", "mf", "var(--f)")}</div>
      </div>
      <div class="tiles">
        <button class="tile primary" onclick="addFood()"><span class="ic">${icon("plus", 22)}</span>Alimento</button>
        <button class="tile" onclick="addPreset()"><span class="ic">${icon("zap", 20)}</span>Preset</button>
        <button class="tile" onclick="addQuick()"><span class="ic">${icon("flame", 20)}</span>Solo kcal</button>
        <button class="tile ai" onclick="openAiSheet()"><span class="ic">${icon("sparkles", 20)}</span>IA / Voz</button>
        <button class="tile" onclick="repeatDay()"><span class="ic">${icon("repeat", 20)}</span>Repetir</button>
      </div>
    </div>
    ${meals ? `<div class="pc-grid-2">${meals}</div>` : emptyBox("utensils", "Nada apuntado este día.<br>Pulsa <b>Alimento</b> para empezar.")}
    ${workoutBlock}`;
}
function changeDay(n) { state.date = shiftDay(state.date, n); renderToday(); }
function pickDate() {
  openSheet(`${sheetHead("Ir a un día")}<input id="pd" type="date" value="${state.date}">
    <button class="btn primary block" style="margin-top:14px" id="ok">Ir</button>`);
  $("#ok").onclick = () => { if ($("#pd").value) { state.date = $("#pd").value; closeSheet(); renderToday(); } };
}

// --- repetir un día
function repeatDay() {
  openSheet(`${sheetHead("Repetir comidas")}
    <p class="muted">Copia lo que comiste otro día a <b>${esc(state.date)}</b>.</p>
    <label>Copiar desde</label><input id="rd" type="date" value="${shiftDay(state.date, -1)}">
    <label>Qué copiar</label><select id="rm"><option value="">Todo el día</option>${MEALS.map((m) => `<option value="${m}">Solo ${m}</option>`).join("")}</select>
    <button class="btn primary block" style="margin-top:14px" id="ok">${icon("copy", 18)} Copiar</button>`);
  $("#ok").onclick = async () => {
    const r = await api("POST", "/api/entries/copy", { from_date: $("#rd").value, to_date: state.date, meal: $("#rm").value || undefined });
    closeSheet(); toast(r.copied ? `${r.copied} entrada(s) copiadas` : "Ese día no tenía nada", !!r.copied); renderToday();
  };
}

// --- guardar una comida como preset
async function saveMealAsPreset(meal) {
  const d = await api("GET", `/api/day/${state.date}`);
  const ids = d.entries.filter((e) => e.meal === meal && e.kind === "food" && e.food_id).map((e) => e.id);
  openSheet(`${sheetHead("Guardar como preset")}<p class="muted">Se guardarán los ${ids.length} alimentos de ${esc(meal)} con sus cantidades.</p>
    <label>Nombre del preset</label><input id="pn" placeholder="Mi desayuno de siempre">
    <button class="btn primary block" style="margin-top:14px" id="ok">${icon("bookmark", 18)} Guardar</button>`);
  $("#pn").focus();
  $("#ok").onclick = async () => {
    if (!$("#pn").value.trim()) return toast("Ponle un nombre");
    await api("POST", "/api/presets/from-entries", { name: $("#pn").value, meal, entry_ids: ids });
    closeSheet(); toast("Preset guardado", true);
  };
}

// --- añadir alimento (mis alimentos / online) con categorías
async function addFood() {
  const foods = await api("GET", "/api/foods");
  openSheet(`${sheetHead("Añadir alimento")}${mealChips(guessMeal())}
    ${categoryChips(state.foodCat, "foodCatChips")}
    <div class="search"><span>${icon("search", 18)}</span><input id="q" placeholder="Buscar en mis alimentos…" autocomplete="off">
      <button class="icon-btn ghost scan" onclick="scanBarcode(selectedMeal())" title="Escanear código de barras">${icon("barcode", 22)}</button></div>
    <div id="foodList" style="margin-top:12px"></div>`);
  bindMealChips();

  const bindCat = () => {
    $$("#foodCatChips .cat-chip").forEach((b) => b.onclick = () => {
      $$("#foodCatChips .cat-chip").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      state.foodCat = b.dataset.cat;
      draw();
    });
  };
  bindCat();

  const draw = () => {
    const q = $("#q").value.trim().toLowerCase();
    const cat = state.foodCat;
    const list = foods.filter((f) => {
      const matchCat = !cat || cat === "todos" || (f.category || "otros") === cat;
      const matchQ = !q || (f.name + " " + (f.brand || "")).toLowerCase().includes(q);
      return matchCat && matchQ;
    });
    $("#foodList").innerHTML = list.map((f) => foodRow(f)).join("") + (q.length > 1 ? `<button class="btn block" id="goOnline">${icon("globe", 18)} Buscar «${esc($("#q").value.trim())}» online</button>` : "")
      || emptyBox("apple", "No hay alimentos en esta categoría.");
    $$("#foodList .item").forEach((el) => el.onclick = () => pickFood(foods.find((f) => f.id == el.dataset.id), selectedMeal()));
    $("#goOnline")?.addEventListener("click", () => onlineSearch($("#q").value.trim(), selectedMeal()));
  };
  $("#q").oninput = draw; draw(); $("#q").focus();
}

function pickFood(f, meal) {
  const hasUnit = f.unit_g > 0;
  openSheet(`${sheetHead(f.name)}${mealChips(meal)}
    <div class="grid2">
      <div><label>Gramos directos</label><input id="grams" inputmode="decimal" value="${hasUnit ? f.unit_g : 100}"></div>
      ${hasUnit ? `<div><label>${esc(f.unit_name || "Unidad")} (1 ud = ${r0(f.unit_g)}g)</label><input id="units" inputmode="decimal" value="1"></div>` : ""}
    </div>
    <div class="preview"><div class="big" id="pk"></div><div id="pm"></div></div>
    <button class="btn primary block" id="ok">${icon("plus", 18)} Añadir</button>`);
  bindMealChips();
  const upd = () => { const m = scaleFood(f, toNum($("#grams").value)); $("#pk").textContent = `${r0(m.kcal)} kcal`; $("#pm").innerHTML = macroLine(m); };
  $("#grams").oninput = () => { if (hasUnit) $("#units").value = r1(toNum($("#grams").value) / f.unit_g); upd(); };
  if (hasUnit) $("#units").oninput = () => { $("#grams").value = r1(toNum($("#units").value) * f.unit_g); upd(); };
  $("#ok").onclick = async () => {
    await api("POST", "/api/entries", { date: state.date, meal: selectedMeal(), food_id: f.id, grams: toNum($("#grams").value) });
    closeSheet(); toast("Añadido", true); renderToday();
  };
  upd(); ($("#units") || $("#grams")).select();
}

// --- buscar online (Open Food Facts) y guardar en mis alimentos
async function saveOnline(item) {
  const r = await api("POST", "/api/foods", item);
  return { ...item, id: r.id, photo: r.photo, unit_g: null, unit_name: "" };
}
function onlineSearch(query = "", meal = null, importOnly = false) {
  openSheet(`${sheetHead("Buscar online")}<p class="muted">Base de datos abierta Open Food Facts. Al elegir un producto se guarda en tus alimentos.</p>
    <div class="search"><span>${icon("search", 18)}</span><input id="oq" placeholder="Ej. yogur proteínas Hacendado" value="${esc(query)}" autocomplete="off">
      <button class="icon-btn ghost scan" onclick="scanBarcode(${meal ? `'${meal}'` : "null"})" title="Escanear código">${icon("barcode", 22)}</button></div>
    <div id="ores" style="margin-top:12px"></div>`);
  let last = 0;
  const run = async () => {
    const q = $("#oq").value.trim(); if (q.length < 2) return;
    const id = ++last; $("#ores").innerHTML = `<div class="empty small">${icon("search", 26, "spin")}Buscando…</div>`;
    let list; try { list = await api("GET", `/api/off/search?q=${encodeURIComponent(q)}`); } catch { if (id === last) $("#ores").innerHTML = emptyBox("globe", "No se pudo buscar online. ¿Tienes internet?"); return; }
    if (id !== last) return;
    $("#ores").innerHTML = list.length ? list.map((f, i) => foodRow({ ...f, id: i, photo: "" }, "", "globe")).join("") : emptyBox("search", "Sin resultados");
    $$("#ores .item").forEach((el) => el.onclick = async () => {
      const f = await saveOnline(list[el.dataset.id]);
      if (importOnly || !meal) { closeSheet(); toast("Guardado en tus alimentos", true); if (state.tab === "foods") renderFoods(); } else pickFood(f, meal);
    });
  };
  $("#oq").addEventListener("keydown", (e) => { if (e.key === "Enter") run(); });
  if (query.length > 1) run(); else $("#oq").focus();
}

// --- escáner de código de barras
function scanBarcode(meal) {
  let stream = null, stopped = false;
  const canCam = "BarcodeDetector" in window && navigator.mediaDevices?.getUserMedia && window.isSecureContext;
  openSheet(`${sheetHead("Código de barras")}
    ${canCam ? '<video class="scan" id="vid" playsinline muted></video>' : `<div class="note">${icon("info", 18)}<div>La cámara solo funciona en este navegador si abres la app con <b>https</b> o desde el propio PC (<b>localhost</b>). Escribe el código a mano.</div></div>`}
    <label>Código (EAN)</label><input id="bc" inputmode="numeric" placeholder="8480000340420">
    <button class="btn primary block" style="margin-top:14px" id="ok">${icon("search", 18)} Buscar</button>`,
    { onClose: () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()); } });
  const lookup = async (code) => {
    if (stopped) return; stopped = true; stream?.getTracks().forEach((t) => t.stop());
    const r = await api("GET", `/api/off/barcode/${encodeURIComponent(code)}`).catch(() => null);
    if (!r) return scanBarcode(meal);
    const food = r.local || await saveOnline(r.online);
    pickFood(food, meal || guessMeal());
  };
  $("#ok").onclick = () => { const c = $("#bc").value.trim(); if (c) lookup(c); };
  if (canCam) (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const v = $("#vid"); v.srcObject = stream; await v.play();
      const det = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
      const tick = async () => { if (stopped) return; try { const c = await det.detect(v); if (c[0]) return lookup(c[0].rawValue); } catch {} requestAnimationFrame(tick); };
      tick();
    } catch { $("#vid")?.remove(); toast("No se pudo abrir la cámara"); }
  })();
}

// --- añadir preset con categorías
async function addPreset() {
  const presets = await api("GET", "/api/presets");
  openSheet(`${sheetHead("Añadir preset / combo")}${mealChips(guessMeal())}
    ${categoryChips(state.presetCat, "presetCatChips")}
    <div id="presetList" style="margin-top:12px"></div>
    <button class="btn block" style="margin-top:12px" onclick="editPreset()">${icon("plus", 18)} Crear nuevo preset / combo</button>`);
  bindMealChips();

  const bindCat = () => {
    $$("#presetCatChips .cat-chip").forEach((b) => b.onclick = () => {
      $$("#presetCatChips .cat-chip").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      state.presetCat = b.dataset.cat;
      draw();
    });
  };
  bindCat();

  const draw = () => {
    const cat = state.presetCat;
    const list = presets.filter((p) => !cat || cat === "todos" || (p.category || "combos") === cat);
    $("#presetList").innerHTML = list.length ? list.map((p) => `<div class="item" data-id="${p.id}">
      <div class="thumb accent">${icon("zap", 22)}</div>
      <div class="grow">
        <div class="title">${esc(p.name)}</div>
        <div class="muted" style="font-size:.78rem;white-space:normal">${p.items.map((i) => `${r0(i.grams)}g ${esc(i.name)}`).join(" · ")}</div>
        ${macroLine(p.totals)}
      </div>
      <div class="kcal-tag">${r0(p.totals.kcal)}<small>kcal</small></div>
      <button type="button" class="icon-btn ghost edit-p-btn" data-id="${p.id}" title="Editar o borrar preset">${icon("pencil", 17)}</button></div>`).join("")
      : emptyBox("zap", "No hay presets en esta categoría.");
    $$("#presetList .item").forEach((el) => el.onclick = (ev) => {
      if (ev.target.closest(".edit-p-btn")) return;
      pickPreset(presets.find((p) => p.id == el.dataset.id));
    });
    $$("#presetList .edit-p-btn").forEach((btn) => btn.onclick = (ev) => {
      ev.stopPropagation();
      editPreset(+btn.dataset.id);
    });
  };
  draw();
}

function pickPreset(p) {
  openSheet(`${sheetHead(p.name)}${mealChips(p.meal || guessMeal())}
    <label>Multiplicador de todo el plato/combo</label><input id="mult" inputmode="decimal" value="1">
    <label>Gramos por ingrediente (ajustables en tiempo real)</label>
    ${p.items.map((i, k) => `<div class="ing-name"><div class="title">${esc(i.name)}</div>
      <input data-k="${k}" data-base="${i.grams}" inputmode="decimal" value="${i.grams}"></div>`).join("")}
    <div class="preview"><div class="big" id="pk"></div><div id="pm"></div></div>
    <button class="btn primary block" id="addComboGrouped">${icon("zap", 18)} Añadir en 1 línea agrupada</button>
    <button class="btn block" style="margin-top:8px" id="addComboItems">${icon("list", 18)} Añadir alimentos desglosados</button>
    <div class="grid2" style="margin-top:10px">
      <button class="btn small" id="savePresetGrams" title="Guarda estas cantidades como las nuevas por defecto del preset">${icon("check", 15)} Guardar gramos en preset</button>
      <button class="btn small" id="goEditPreset">${icon("pencil", 15)} Editar / Borrar</button>
    </div>`);
  bindMealChips();
  const upd = () => {
    const tot = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    $$("#sheet input[data-k]").forEach((inp) => { const m = scaleFood(p.items[inp.dataset.k], toNum(inp.value)); for (const k in tot) tot[k] += m[k]; });
    $("#pk").textContent = `${r0(tot.kcal)} kcal`; $("#pm").innerHTML = macroLine(tot);
  };
  $("#mult").oninput = () => { const m = toNum($("#mult").value); $$("#sheet input[data-k]").forEach((i) => i.value = r1(i.dataset.base * m)); upd(); };
  $$("#sheet input[data-k]").forEach((i) => i.oninput = upd);

  const getItems = () => $$("#sheet input[data-k]").map((i) => ({ food_id: p.items[i.dataset.k].food_id, grams: toNum(i.value) }));

  $("#addComboGrouped").onclick = async () => {
    const items = getItems();
    await api("POST", "/api/entries/preset", { date: state.date, meal: selectedMeal(), name: p.name, grouped: true, items });
    closeSheet(); toast("Combo añadido agrupado", true); renderToday();
  };

  $("#addComboItems").onclick = async () => {
    const items = getItems();
    await api("POST", "/api/entries/preset", { date: state.date, meal: selectedMeal(), name: p.name, grouped: false, items });
    closeSheet(); toast("Alimentos añadidos por separado", true); renderToday();
  };

  $("#savePresetGrams").onclick = async () => {
    const items = getItems();
    await api("PUT", `/api/presets/${p.id}`, { name: p.name, meal: selectedMeal(), category: p.category || "combos", items });
    toast("Cantidades del preset actualizadas", true);
    if (state.tab === "presets") renderPresets();
  };

  $("#goEditPreset").onclick = () => editPreset(p.id);
  upd();
}

// --- solo kcal (sin detallar)
function addQuick() {
  openSheet(`${sheetHead("Solo calorías")}<p class="muted">Para cuando no quieres detallar: «cumple ≈ 500 kcal».</p>${mealChips(guessMeal())}
    <label>¿Qué ha sido? (opcional)</label><input id="qn" placeholder="Cumple: papas, fuet, queso…">
    <label>Kcal aproximadas</label><input id="qk" inputmode="decimal" placeholder="500">
    <details><summary>Añadir macros (opcional)</summary>
      <div class="grid3"><div><label>Prot</label><input id="qp" inputmode="decimal"></div><div><label>Hidr</label><input id="qc" inputmode="decimal"></div><div><label>Grasa</label><input id="qf" inputmode="decimal"></div></div></details>
    <button class="btn primary block" style="margin-top:16px" id="ok">${icon("plus", 18)} Añadir</button>`);
  bindMealChips(); $("#qk").focus();
  $("#ok").onclick = async () => {
    if (!toNum($("#qk").value)) return toast("Pon las kcal");
    await api("POST", "/api/entries", { kind: "quick", date: state.date, meal: selectedMeal(), name: $("#qn").value, kcal: toNum($("#qk").value), protein: toNum($("#qp").value), carbs: toNum($("#qc").value), fat: toNum($("#qf").value) });
    closeSheet(); toast("Añadido", true); renderToday();
  };
}

// --- Asistente Gemini (texto, voz, foto)
// --- Asistente Gemini (audio de voz hasta 2 min, texto, foto)
function openAiSheet() {
  let attachedImage = null;
  let mediaStream = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let audioBlob = null;
  let audioBase64 = null;
  let audioMime = "audio/webm";
  let audioDurationSec = 0;
  let recordTimer = null;
  let recordSeconds = 0;
  let isRecording = false;
  const MAX_RECORD_SECONDS = 120; // 2 minutos máximo

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m.toString().padStart(2, "0")}:${rem.toString().padStart(2, "0")}`;
  }

  function getBestAudioMimeType() {
    if (!window.MediaRecorder) return "";
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/aac",
      "audio/ogg;codecs=opus",
      "audio/wav",
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(c)) {
          return c;
        }
      } catch {}
    }
    return "";
  }

  openSheet(`
    ${sheetHead("Asistente Gemini")}
    <p class="muted" style="margin-top:0">Graba una nota de voz (hasta 2 min), escribe lo que has comido o sube una foto de tu plato o etiqueta.</p>
    ${mealChips(guessMeal())}

    <!-- Sección de Audio / Voz -->
    <div id="aiAudioSection" style="margin:10px 0"></div>

    <div style="margin:8px 0">
      <textarea id="aiInput" rows="2" style="width:100%;resize:vertical" placeholder="Detalles opcionales o escribe aquí si prefieres no usar voz (ej: ensalada con atún, huevo, tomate...)"></textarea>
    </div>

    <div id="aiAttachWrap" class="hidden"></div>

    <div class="row" style="gap:8px;margin-bottom:12px">
      <button type="button" class="btn small" id="aiPhotoBtn">${icon("camera", 16)} Adjuntar foto de comida</button>
      <input type="file" id="aiPhotoInput" accept="image/*" class="hidden">
    </div>

    <button class="btn primary block" id="aiSubmit" style="font-size:1.02rem;padding:13px">${icon("sparkles", 18)} Analizar con Gemini</button>
    <div id="aiResults"></div>
  `, {
    onClose: () => {
      cleanupRecording();
    }
  });

  bindMealChips();
  const inp = $("#aiInput");
  const audioSection = $("#aiAudioSection");

  function cleanupRecording() {
    if (recordTimer) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
    if (mediaRecorder && isRecording) {
      try { mediaRecorder.stop(); } catch {}
    }
    if (mediaStream) {
      try { mediaStream.getTracks().forEach(t => t.stop()); } catch {}
      mediaStream = null;
    }
    isRecording = false;
  }

  function renderAudioState() {
    if (isRecording) {
      audioSection.innerHTML = `
        <div class="audio-recorder">
          <div class="rec-live">
            <div class="row" style="gap:8px">
              <div class="rec-dot"></div>
              <span class="rec-timer" id="recTimerText">${formatTime(recordSeconds)} / ${formatTime(MAX_RECORD_SECONDS)}</span>
            </div>
            <div class="rec-waves">
              <div class="rec-wave-bar"></div>
              <div class="rec-wave-bar"></div>
              <div class="rec-wave-bar"></div>
              <div class="rec-wave-bar"></div>
              <div class="rec-wave-bar"></div>
            </div>
          </div>
          <div class="grid2" style="margin-top:6px">
            <button type="button" class="btn primary small" id="stopRecBtn">${icon("check", 16)} Terminar y usar audio</button>
            <button type="button" class="btn danger small" id="cancelRecBtn">${icon("x", 16)} Cancelar</button>
          </div>
        </div>
      `;
      $("#stopRecBtn").onclick = () => stopRecording(true);
      $("#cancelRecBtn").onclick = () => stopRecording(false);
    } else if (audioBase64) {
      audioSection.innerHTML = `
        <div class="audio-card">
          <div class="row" style="gap:10px;flex:1;min-width:0">
            <div class="thumb accent" style="width:42px;height:42px;color:var(--accent);background:color-mix(in srgb, var(--accent) 15%, var(--card2))">
              ${icon("audioLines", 22)}
            </div>
            <div class="grow" style="min-width:0">
              <div class="title" style="font-size:.9rem;font-weight:700">Nota de voz lista (${formatTime(audioDurationSec)})</div>
              <div class="muted" style="font-size:.78rem;color:var(--accent)">Audio preparado para enviar a Gemini</div>
            </div>
          </div>
          <div class="row" style="gap:6px;flex:none">
            <button type="button" class="btn small" id="playAudioBtn" title="Reproducir">${icon("play", 15)} Escuchar</button>
            <button type="button" class="icon-btn ghost" id="discardAudioBtn" title="Borrar audio y volver a grabar">${icon("trash", 17)}</button>
          </div>
        </div>
        <audio id="audioPreviewPlayer" class="hidden" preload="auto"></audio>
      `;
      const player = $("#audioPreviewPlayer");
      if (player && audioBlob) {
        player.src = URL.createObjectURL(audioBlob);
      }
      let isPlaying = false;
      const playBtn = $("#playAudioBtn");
      playBtn.onclick = () => {
        if (!player) return;
        if (isPlaying) {
          player.pause();
          player.currentTime = 0;
          isPlaying = false;
          playBtn.innerHTML = `${icon("play", 15)} Escuchar`;
        } else {
          player.play();
          isPlaying = true;
          playBtn.innerHTML = `${icon("square", 15)} Parar`;
        }
      };
      if (player) {
        player.onended = () => {
          isPlaying = false;
          playBtn.innerHTML = `${icon("play", 15)} Escuchar`;
        };
      }
      $("#discardAudioBtn").onclick = () => {
        if (player) { try { player.pause(); } catch {} }
        audioBlob = null;
        audioBase64 = null;
        audioDurationSec = 0;
        renderAudioState();
      };
    } else {
      audioSection.innerHTML = `
        <button type="button" class="btn block" id="startRecBtn" style="background:color-mix(in srgb, #ef4444 8%, var(--card2));border-color:color-mix(in srgb, #ef4444 32%, var(--line));padding:13px 14px;display:flex;align-items:center;justify-content:center;gap:10px">
          ${icon("mic", 20, "pulsing-icon")}
          <div style="text-align:left">
            <div style="font-weight:700;font-size:.92rem;color:var(--text)">Grabar nota de voz (hasta 2 min)</div>
            <div class="muted" style="font-size:.76rem">Explica tu plato con tranquilidad (ensaladas, cantidades, aliño...)</div>
          </div>
        </button>
      `;
      $("#startRecBtn").onclick = startRecording;
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return toast("Tu navegador no soporta grabación directa de audio.");
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      return toast("No se pudo acceder al micrófono: " + (err.message || "Permiso denegado"));
    }

    recordedChunks = [];
    const bestMime = getBestAudioMimeType();
    const options = bestMime ? { mimeType: bestMime } : {};
    try {
      mediaRecorder = new MediaRecorder(mediaStream, options);
    } catch {
      // Fallback sin opciones si el mimeType falló en este navegador
      try {
        mediaRecorder = new MediaRecorder(mediaStream);
      } catch (err2) {
        return toast("Error al iniciar grabadora: " + err2.message);
      }
    }

    audioMime = mediaRecorder.mimeType || bestMime || "audio/webm";
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        recordedChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = () => {
      if (mediaStream) {
        try { mediaStream.getTracks().forEach(t => t.stop()); } catch {}
        mediaStream = null;
      }
      if (recordTimer) {
        clearInterval(recordTimer);
        recordTimer = null;
      }
      isRecording = false;

      if (recordedChunks.length > 0 && recordSeconds > 0) {
        audioDurationSec = recordSeconds;
        audioBlob = new Blob(recordedChunks, { type: audioMime });
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = reader.result;
          audioBase64 = typeof res === "string" ? res.split(",")[1] : null;
          renderAudioState();
        };
        reader.readAsDataURL(audioBlob);
      } else {
        renderAudioState();
      }
    };

    recordSeconds = 0;
    isRecording = true;
    mediaRecorder.start(250); // trozos cada 250ms
    renderAudioState();

    recordTimer = setInterval(() => {
      recordSeconds++;
      const timerEl = $("#recTimerText");
      if (timerEl) {
        timerEl.textContent = `${formatTime(recordSeconds)} / ${formatTime(MAX_RECORD_SECONDS)}`;
      }
      if (recordSeconds >= MAX_RECORD_SECONDS) {
        toast("Límite de 2 minutos alcanzado");
        stopRecording(true);
      }
    }, 1000);
  }

  function stopRecording(save) {
    if (!isRecording) return;
    if (!save) {
      recordedChunks = [];
      recordSeconds = 0;
      audioBlob = null;
      audioBase64 = null;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try { mediaRecorder.stop(); } catch {}
    } else {
      cleanupRecording();
      renderAudioState();
    }
  }

  // Render inicial del estado de audio
  renderAudioState();

  // Adjuntar foto
  const photoBtn = $("#aiPhotoBtn");
  const photoInput = $("#aiPhotoInput");
  const attachWrap = $("#aiAttachWrap");

  photoBtn.onclick = () => photoInput.click();
  photoInput.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reduced = await shrinkImage(file, 1024);
    const reader = new FileReader();
    reader.onload = (evt) => {
      attachedImage = { dataUrl: evt.target.result, mime: reduced.type || "image/jpeg" };
      attachWrap.classList.remove("hidden");
      attachWrap.innerHTML = `
        <div class="attach-preview">
          <img src="${evt.target.result}" alt="Foto adjunta">
          <div class="grow"><div class="title">${esc(file.name)}</div><div class="muted">Foto lista para analizar</div></div>
          <button type="button" class="icon-btn ghost" id="rmAttach">${icon("x", 18)}</button>
        </div>`;
      $("#rmAttach").onclick = () => {
        attachedImage = null;
        attachWrap.classList.add("hidden");
        attachWrap.innerHTML = "";
        photoInput.value = "";
      };
    };
    reader.readAsDataURL(reduced);
  };

  // Llamada a Gemini
  const submitBtn = $("#aiSubmit");
  const resultsDiv = $("#aiResults");

  submitBtn.onclick = async () => {
    if (isRecording) {
      stopRecording(true);
      // Dar una pequeña fracción de segundo para que procese el blob
      await new Promise(r => setTimeout(r, 300));
    }

    const textVal = inp.value.trim();
    if (!audioBase64 && !textVal && !attachedImage) {
      return toast("Graba una nota de voz, escribe lo que has comido o añade una foto");
    }

    submitBtn.disabled = true;
    const loadingMsg = audioBase64
      ? "Escuchando audio y calculando macros con Gemini..."
      : "Analizando alimentos y calculando macros...";
    submitBtn.innerHTML = `${icon("sparkles", 18, "spin")} Consultando a Gemini...`;
    resultsDiv.innerHTML = `<div class="empty small">${icon("sparkles", 26, "spin")}${loadingMsg}</div>`;

    try {
      let image_b64 = null, image_mime = null;
      if (attachedImage && attachedImage.dataUrl) {
        image_b64 = attachedImage.dataUrl.split(",")[1];
        image_mime = attachedImage.mime;
      }

      const res = await api("POST", "/api/ai/parse", {
        text: textVal,
        audio_b64: audioBase64 || null,
        audio_mime: audioBase64 ? audioMime : null,
        image_b64,
        image_mime,
      });

      renderAiResults(res);
    } catch (err) {
      resultsDiv.innerHTML = `<div class="note">${icon("info", 18)}<div>${esc(err.message)}</div></div>`;
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `${icon("sparkles", 18)} Analizar con Gemini`;
    }
  };

  function renderAiResults(data) {
    if (!data.items || !data.items.length) {
      resultsDiv.innerHTML = `<div class="empty small">Gemini no ha detectado alimentos claros. Prueba a dar más detalles en tu audio o texto.</div>`;
      return;
    }

    let itemsHtml = data.items.map((it, idx) => `
      <div class="ai-item" data-idx="${idx}">
        <div class="row between">
          <div class="grow">
            <input class="ai-name" value="${esc(it.name)}" style="font-weight:700;padding:6px 8px;margin-bottom:4px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="ai-badge ${it.matched_food_id ? 'matched' : 'estimated'}">
                ${it.matched_food_id ? '✓ Coincide con tu base' : '★ Estimación IA'}
              </span>
              <button type="button" class="btn ghost small ai-save-food" style="padding:2px 8px;font-size:.76rem;border:1px dashed var(--line);border-radius:6px;gap:4px" title="Guardar a 'Mis Alimentos' calculado por cada 100g">
                ${icon("bookmark", 13)} Guardar (100g)
              </button>
            </div>
          </div>
          <button type="button" class="icon-btn ghost ai-del" title="Eliminar ítem">${icon("trash", 16)}</button>
        </div>
        <div class="grid2" style="margin-top:8px">
          <div><label style="margin:2px 0">Gramos / Cantidad</label><input class="ai-grams" inputmode="decimal" value="${it.grams || 100}"></div>
          <div><label style="margin:2px 0">Calorías (kcal)</label><input class="ai-kcal" inputmode="decimal" value="${r0(it.kcal)}"></div>
        </div>
        <div class="grid3" style="margin-top:6px">
          <div><label style="margin:2px 0">Prot (g)</label><input class="ai-p" inputmode="decimal" value="${r1(it.protein)}"></div>
          <div><label style="margin:2px 0">Hidr (g)</label><input class="ai-c" inputmode="decimal" value="${r1(it.carbs)}"></div>
          <div><label style="margin:2px 0">Grasa (g)</label><input class="ai-f" inputmode="decimal" value="${r1(it.fat)}"></div>
        </div>
      </div>
    `).join("");

    resultsDiv.innerHTML = `
      <div class="result" style="margin-top:14px">
        <div class="row between">
          <div>
            <strong>${esc(data.summary || "Alimentos detectados")}</strong>
            <div class="muted">${data.items.length} ingrediente(s) identificado(s)</div>
          </div>
          <div class="kcal-tag" style="font-size:1.25rem">${r0(data.total_kcal || 0)}<small>kcal</small></div>
        </div>

        ${data.transcription ? `
          <div class="ai-transcript">
            <strong>${icon("audioLines", 14)} Lo que he escuchado:</strong>
            ${esc(data.transcription)}
          </div>
        ` : ""}

        ${data.notes ? `<p class="muted" style="margin:6px 0;font-size:.82rem">${esc(data.notes)}</p>` : ""}

        <div id="aiItemsList" style="margin-top:10px">${itemsHtml}</div>
        <button class="btn primary block" style="margin-top:14px" id="aiApplyBtn">${icon("plus", 18)} Añadir alimentos a ${esc(state.date)}</button>
      </div>
    `;

    // Guardar ítem a base de datos calculado por 100g
    $$("#aiItemsList .ai-save-food").forEach(btn => {
      btn.onclick = async () => {
        const itemEl = btn.closest(".ai-item");
        const idx = +itemEl.dataset.idx;
        const name = itemEl.querySelector(".ai-name").value.trim();
        const grams = toNum(itemEl.querySelector(".ai-grams").value) || 100;
        const totalKcal = toNum(itemEl.querySelector(".ai-kcal").value);
        const totalP = toNum(itemEl.querySelector(".ai-p").value);
        const totalC = toNum(itemEl.querySelector(".ai-c").value);
        const totalF = toNum(itemEl.querySelector(".ai-f").value);

        if (!name) return toast("El alimento necesita un nombre");
        btn.disabled = true;
        btn.innerHTML = `${icon("sparkles", 13, "spin")} Guardando...`;

        try {
          const factor = grams > 0 ? 100 / grams : 1;
          const payload = {
            name,
            brand: "Guardado desde IA",
            kcal: Math.round(totalKcal * factor * 10) / 10,
            protein: Math.round(totalP * factor * 10) / 10,
            carbs: Math.round(totalC * factor * 10) / 10,
            fat: Math.round(totalF * factor * 10) / 10,
            category: "otros"
          };

          const saved = await api("POST", "/api/foods", payload);
          if (data.items[idx]) {
            data.items[idx].matched_food_id = saved.id;
          }
          itemEl.dataset.matchedFoodId = saved.id;

          const badge = itemEl.querySelector(".ai-badge");
          if (badge) {
            badge.className = "ai-badge matched";
            badge.textContent = "✓ Guardado en tu base";
          }
          btn.style.display = "none";
          toast(`«${name}» guardado por 100g en tu base`, true);
        } catch (err) {
          btn.disabled = false;
          btn.innerHTML = `${icon("bookmark", 13)} Guardar (100g)`;
          toast("Error al guardar: " + err.message);
        }
      };
    });

    // Borrar ítems
    $$("#aiItemsList .ai-del").forEach(btn => {
      btn.onclick = () => {
        btn.closest(".ai-item").remove();
        if (!$$("#aiItemsList .ai-item").length) {
          resultsDiv.innerHTML = emptyBox("utensils", "Todos los alimentos fueron descartados.");
        }
      };
    });

    // Añadir al día
    $("#aiApplyBtn").onclick = async () => {
      const itemsToSave = $$("#aiItemsList .ai-item").map(el => {
        const idx = +el.dataset.idx;
        const orig = data.items[idx] || {};
        return {
          name: el.querySelector(".ai-name").value.trim(),
          grams: toNum(el.querySelector(".ai-grams").value),
          kcal: toNum(el.querySelector(".ai-kcal").value),
          protein: toNum(el.querySelector(".ai-p").value),
          carbs: toNum(el.querySelector(".ai-c").value),
          fat: toNum(el.querySelector(".ai-f").value),
          matched_food_id: orig.matched_food_id || null
        };
      });

      if (!itemsToSave.length) return toast("No hay alimentos que guardar");

      await api("POST", "/api/ai/apply", {
        date: state.date,
        meal: selectedMeal(),
        items: itemsToSave
      });

      closeSheet();
      toast("Alimentos añadidos con Gemini", true);
      renderToday();
    };
  }
}

// --- editar / duplicar / borrar entrada
async function editEntry(id) {
  const d = await api("GET", `/api/day/${state.date}`);
  const e = d.entries.find((x) => x.id === id);
  if (!e) return;
  const isFood = e.kind === "food" && e.food_id;
  const isToday = state.date === isoDate(new Date());
  openSheet(`${sheetHead(e.name)}${mealChips(e.meal)}
    ${isFood ? `<label>Gramos</label><input id="eg" inputmode="decimal" value="${e.grams}"><p class="muted">Las macros se recalculan con los valores actuales del alimento.</p>` : `
    <label>Nombre</label><input id="en" value="${esc(e.name)}"><label>Kcal</label><input id="ek" inputmode="decimal" value="${e.kcal}">
    <div class="grid3"><div><label>Prot</label><input id="ep" inputmode="decimal" value="${e.protein}"></div><div><label>Hidr</label><input id="ec" inputmode="decimal" value="${e.carbs}"></div><div><label>Grasa</label><input id="ef" inputmode="decimal" value="${e.fat}"></div></div>`}
    <button class="btn primary block" style="margin-top:16px" id="ok">${icon("check", 18)} Guardar</button>
    <div class="grid2" style="margin-top:8px">
      <button class="btn" id="dup">${icon("copy", 17)} ${isToday ? "Duplicar" : "Copiar a hoy"}</button>
      <button class="btn danger" id="del">${icon("trash", 17)} Eliminar</button></div>`);
  bindMealChips();
  $("#ok").onclick = async () => {
    const body = isFood ? { grams: toNum($("#eg").value), meal: selectedMeal() }
      : { name: $("#en").value, kcal: toNum($("#ek").value), protein: toNum($("#ep").value), carbs: toNum($("#ec").value), fat: toNum($("#ef").value), meal: selectedMeal() };
    await api("PUT", `/api/entries/${id}`, body); closeSheet(); renderToday();
  };
  $("#dup").onclick = async () => { await api("POST", `/api/entries/${id}/copy`, { date: isoDate(new Date()), meal: selectedMeal() }); closeSheet(); toast(isToday ? "Duplicado" : "Copiado a hoy", true); renderToday(); };
  $("#del").onclick = async () => {
    const cur = getLocalCache("journal_day:" + state.date, []);
    setLocalCache("journal_day:" + state.date, cur.filter((x) => x.id !== id));
    await api("DELETE", `/api/entries/${id}`);
    closeSheet();
    toast("Eliminado");
    renderToday();
  };
}

// ======================================================================= PRESETS & COMBOS
async function renderPresets() {
  const presets = await api("GET", "/api/presets");
  const cat = state.presetCat;

  // Separar los combos predefinidos de otros presets
  const combos = presets.filter((p) => (p.category || "combos") === "combos" || p.name.toLowerCase().startsWith("combo"));
  const others = presets.filter((p) => !combos.includes(p));

  const filteredCombos = cat === "todos" || cat === "combos" ? combos
    : combos.filter(p => (p.meal || "").includes(cat) || p.name.toLowerCase().includes(cat));

  const filteredOthers = cat === "todos" ? others
    : others.filter(p => (p.category || "otros") === cat || (p.meal || "").includes(cat));

  const comboCardHtml = (p) => `
    <div class="combo-card">
      <div class="row between">
        <div class="grow">
          <div class="row" style="gap:6px;margin-bottom:4px">
            <span class="combo-badge">${icon("zap", 12)} Combo 1-Clic</span>
            <span class="muted" style="font-size:.78rem;text-transform:capitalize">· ${esc(p.meal || "comida")}</span>
          </div>
          <div class="title" style="font-size:1.05rem;font-weight:700">${esc(p.name)}</div>
        </div>
        <div class="row" style="gap:4px">
          <button class="icon-btn ghost" onclick="editPreset(${p.id})" title="Editar combo / cambiar ingredientes">${icon("pencil", 17)}</button>
          <button class="icon-btn ghost" style="color:var(--danger)" onclick="deletePresetDirect(${p.id})" title="Eliminar combo">${icon("trash", 17)}</button>
          <div class="kcal-tag" style="font-size:1.15rem;margin-left:4px">${r0(p.totals.kcal)}<small>kcal</small></div>
        </div>
      </div>
      <div class="combo-items-preview">
        ${p.items.map((i) => `<b>${r0(i.grams)}g</b> ${esc(i.name)}`).join(" · ") || "sin ingredientes"}
      </div>
      <div class="row between" style="margin-top:10px;flex-wrap:wrap;gap:8px">
        <div>${macroLine(p.totals)}</div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button class="btn small" onclick="editPreset(${p.id})">${icon("pencil", 14)} Editar</button>
          <button class="btn small" onclick="customizeCombo(${p.id})">${icon("sliders", 14)} Desglosar</button>
          <button class="btn small primary" onclick="quickAddCombo(${p.id})">${icon("zap", 14)} 1-Clic hoy</button>
        </div>
      </div>
    </div>`;

  const presetRowHtml = (p) => `
    <div class="card">
      <div class="row between">
        <div class="row grow">
          <div class="thumb accent">${icon("zap", 22)}</div>
          <div class="grow">
            <div class="title" style="font-size:1.05rem">${esc(p.name)}</div>
            <div class="muted" style="white-space:normal">${p.items.map((i) => `${esc(i.name)} ${r0(i.grams)} g`).join(" · ") || "sin ingredientes"}</div>
          </div>
        </div>
        <div class="row" style="gap:4px">
          <button class="icon-btn ghost" onclick="editPreset(${p.id})" title="Editar preset">${icon("pencil", 17)}</button>
          <button class="icon-btn ghost" style="color:var(--danger)" onclick="deletePresetDirect(${p.id})" title="Borrar preset">${icon("trash", 17)}</button>
          <div class="kcal-tag" style="font-size:1.1rem;margin-left:4px">${r0(p.totals.kcal)}<small>kcal</small></div>
        </div>
      </div>
      <div class="row between" style="margin-top:12px;flex-wrap:wrap;gap:8px">
        ${macroLine(p.totals)}
        <div class="row" style="gap:6px">
          <button class="btn small" onclick="editPreset(${p.id})">${icon("pencil", 14)} Editar</button>
          <button class="btn small danger" onclick="deletePresetDirect(${p.id})">${icon("trash", 14)} Borrar</button>
          <button class="btn small primary" onclick="addPresetToToday(${p.id})">${icon("plus", 14)} Añadir hoy</button>
        </div>
      </div>
    </div>`;

  $("#view").innerHTML = `
    <h1>Platos Típicos & Presets</h1>
    <p class="muted" style="margin-bottom:12px">Añade comidas compuestas habituales en 1 solo clic, edita sus ingredientes o bórralos cuando quieras.</p>
    ${categoryChips(state.presetCat, "presetCatFilter")}
    <button class="btn primary block" style="margin:10px 0 16px" onclick="editPreset()">${icon("plus", 18)} Crear nuevo preset / combo</button>

    <h2>${icon("zap", 15)} Platos Típicos (Combos Frecuentes)</h2>
    <div id="combosList" class="pc-grid-cards">
      ${filteredCombos.map(comboCardHtml).join("") || emptyBox("zap", "No hay combos en esta categoría.")}
    </div>

    ${filteredOthers.length ? `<h2>${icon("bookmark", 15)} Mis Otros Presets Personalizados</h2>
      <div id="customPresetsList" class="pc-grid-cards">${filteredOthers.map(presetRowHtml).join("")}</div>` : ""}`;

  $$("#presetCatFilter .cat-chip").forEach((b) => b.onclick = () => {
    $$("#presetCatFilter .cat-chip").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    state.presetCat = b.dataset.cat;
    renderPresets();
  });
}

async function deletePresetDirect(id) {
  if (!confirm("¿Seguro que quieres eliminar este preset/combo?")) return;
  await api("DELETE", `/api/presets/${id}`);
  toast("Preset eliminado", true);
  if (state.tab === "presets") renderPresets();
  else renderToday();
}

async function quickAddCombo(id) {
  const presets = await api("GET", "/api/presets");
  const p = presets.find((x) => x.id === id);
  if (!p) return;
  const items = p.items.map((i) => ({ food_id: i.food_id, grams: i.grams }));
  await api("POST", "/api/entries/preset", {
    date: state.date,
    meal: p.meal || guessMeal(),
    name: p.name,
    grouped: true,
    items,
  });
  toast(`«${p.name}» añadido a ${state.date} (${r0(p.totals.kcal)} kcal)`, true);
  if (state.tab === "today") renderToday();
}

async function customizeCombo(id) {
  const presets = await api("GET", "/api/presets");
  const p = presets.find((x) => x.id === id);
  if (p) pickPreset(p);
}

async function addPresetToToday(id) {
  state.date = isoDate(new Date());
  const p = (await api("GET", "/api/presets")).find((x) => x.id === id);
  if (p) pickPreset(p);
}

async function editPreset(id) {
  const foods = await api("GET", "/api/foods");
  const p = id ? (await api("GET", "/api/presets")).find((x) => x.id === id) : { name: "", meal: "", category: "combos", items: [{ food_id: foods[0]?.id, grams: 100 }] };
  const row = (it) => `<div class="preset-ing"><select>${foods.map((f) => `<option value="${f.id}" ${f.id == it.food_id ? "selected" : ""}>${esc(f.name)}${f.brand ? " – " + esc(f.brand) : ""}</option>`).join("")}</select>
    <input inputmode="decimal" value="${it.grams}" placeholder="g"><button type="button" class="icon-btn ghost" aria-label="Quitar">${icon("x", 18)}</button></div>`;
  openSheet(`${sheetHead(id ? "Editar preset / combo" : "Nuevo preset / combo")}
    <label>Nombre del plato o preset</label><input id="pn" value="${esc(p.name)}" placeholder="Batido Moca + Cereales">
    <label>Comida habitual</label>${mealChips(p.meal || "")}
    <label>Categoría</label>
    <select id="p_category">
      <option value="combos" ${p.category === "combos" ? "selected" : ""}>Combos / Platos Frecuentes</option>
      <option value="desayuno" ${p.category === "desayuno" ? "selected" : ""}>Desayunos</option>
      <option value="lacteos" ${p.category === "lacteos" ? "selected" : ""}>Lácteos / Boles</option>
      <option value="carnes_pescados" ${p.category === "carnes_pescados" ? "selected" : ""}>Carnes / Pescados</option>
      <option value="hidratos_panes" ${p.category === "hidratos_panes" ? "selected" : ""}>Hidratos / Panes</option>
      <option value="otros" ${p.category === "otros" ? "selected" : ""}>Otros</option>
    </select>
    <label>Ingredientes y cantidades (g)</label><div id="ings">${p.items.map(row).join("")}</div>
    <button class="btn small" id="addIng">${icon("plus", 14)} Añadir ingrediente</button>
    <button class="btn primary block" style="margin-top:16px" id="ok">${icon("check", 18)} Guardar cambios</button>
    ${id ? `<div class="grid2" style="margin-top:8px">
      <button class="btn" id="dupPreset">${icon("copy", 17)} Duplicar como nuevo</button>
      <button class="btn danger" id="del">${icon("trash", 17)} Eliminar preset</button>
    </div>` : ""}`);
  bindMealChips();
  const bindRemove = () => $$("#ings .preset-ing button").forEach((b) => b.onclick = () => b.parentElement.remove());
  bindRemove();
  $("#addIng").onclick = () => { $("#ings").insertAdjacentHTML("beforeend", row({ food_id: foods[0]?.id, grams: 100 })); bindRemove(); };
  const collectBody = () => {
    const items = $$("#ings .preset-ing").map((r) => ({ food_id: +$("select", r).value, grams: toNum($("input", r).value) }));
    return { name: $("#pn").value.trim(), meal: $("#mealChips .chip.on")?.dataset.meal || "", category: $("#p_category").value, items };
  };
  $("#ok").onclick = async () => {
    const body = collectBody();
    if (!body.name) return toast("Ponle un nombre al preset");
    await (id ? api("PUT", `/api/presets/${id}`, body) : api("POST", "/api/presets", body));
    closeSheet();
    toast(id ? "Preset actualizado" : "Preset creado", true);
    if (state.tab === "presets") renderPresets(); else renderToday();
  };
  if (id) {
    $("#dupPreset").onclick = async () => {
      const body = collectBody();
      body.name = (body.name || p.name) + " (copia)";
      await api("POST", "/api/presets", body);
      closeSheet();
      toast("Preset duplicado", true);
      if (state.tab === "presets") renderPresets(); else renderToday();
    };
    $("#del").onclick = async () => {
      if (confirm("¿Eliminar este preset/combo?")) {
        await api("DELETE", `/api/presets/${id}`);
        closeSheet();
        toast("Preset eliminado", true);
        if (state.tab === "presets") renderPresets(); else renderToday();
      }
    };
  }
}

// ===================================================================== ALIMENTOS
async function renderFoods() {
  const foods = await api("GET", "/api/foods");
  setLocalCache("cached_foods", foods);

  $("#view").innerHTML = `<h1>Alimentos Base</h1>
    <div class="grid2" style="margin-bottom:12px">
      <button class="btn primary" onclick="editFood()">${icon("plus", 18)} Nuevo alimento</button>
      <button class="btn" onclick="onlineSearch('', null, true)">${icon("globe", 18)} Buscar online</button>
    </div>
    ${categoryChips(state.foodCat, "foodCatFilter")}
    <div class="search"><span>${icon("search", 18)}</span><input id="fq" placeholder="Buscar en alimentos…" value="${esc(state.foodQuery)}"></div>
    <div id="fl" class="pc-grid-cards" style="margin-top:12px"></div>`;

  const draw = () => {
    const q = $("#fq").value.trim().toLowerCase(); state.foodQuery = $("#fq").value;
    const cat = state.foodCat;
    const list = foods.filter((f) => {
      const matchCat = !cat || cat === "todos" || (f.category || "otros") === cat;
      const matchQ = !q || (f.name + " " + (f.brand || "")).toLowerCase().includes(q);
      return matchCat && matchQ;
    });
    $("#fl").innerHTML = list.map((f) => foodRow(
      f,
      `<div class="row" style="gap:2px;margin-left:6px">
        <button type="button" class="icon-btn ghost food-edit-btn" data-id="${f.id}" title="Editar alimento">${icon("pencil", 16)}</button>
        <button type="button" class="icon-btn ghost food-del-btn" style="color:var(--danger)" data-id="${f.id}" title="Eliminar alimento">${icon("trash", 16)}</button>
      </div>`
    )).join("") || emptyBox("search", "No hay alimentos que coincidan.");
    $$("#fl .item").forEach((el) => el.onclick = (ev) => {
      if (ev.target.closest(".food-del-btn")) return;
      editFood(+el.dataset.id, foods);
    });
    $$("#fl .food-del-btn").forEach((btn) => btn.onclick = async (ev) => {
      ev.stopPropagation();
      const fid = +btn.dataset.id;
      if (!confirm("¿Eliminar este alimento?")) return;
      await api("DELETE", `/api/foods/${fid}`);
      toast("Alimento eliminado", true);
      renderFoods();
    });
  };

  $$("#foodCatFilter .cat-chip").forEach((b) => b.onclick = () => {
    $$("#foodCatFilter .cat-chip").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    state.foodCat = b.dataset.cat;
    draw();
  });

  $("#fq").oninput = draw; draw();
}

/** Reduce la foto antes de subirla (los móviles hacen fotos de varios MB). */
async function shrinkImage(file, max = 800) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}

function editFood(id, foods) {
  const f = (foods || []).find((x) => x.id === id) || { name: "", brand: "", kcal: "", protein: "", carbs: "", fat: "", unit_g: "", unit_name: "", category: "otros", photo: "", barcode: "" };
  const num = (k, label) => `<div><label>${label}</label><input id="f_${k}" inputmode="decimal" value="${f[k] ?? ""}"></div>`;
  openSheet(`${sheetHead(id ? "Editar alimento" : "Nuevo alimento")}
    <div class="row" style="margin-bottom:4px">${thumb(f)}<div class="grow"><label style="margin-top:0">Foto</label><input id="f_photo" type="file" accept="image/*"></div></div>
    <label>Nombre</label><input id="f_name" value="${esc(f.name)}"><label>Marca (opcional)</label><input id="f_brand" value="${esc(f.brand)}">
    <label>Categoría</label>
    <select id="f_category">
      <option value="desayuno" ${f.category === "desayuno" ? "selected" : ""}>Desayuno / Cereales</option>
      <option value="lacteos" ${f.category === "lacteos" ? "selected" : ""}>Lácteos / Boles / Fruta</option>
      <option value="carnes_pescados" ${f.category === "carnes_pescados" ? "selected" : ""}>Carnes / Pescados / Proteínas</option>
      <option value="hidratos_panes" ${f.category === "hidratos_panes" ? "selected" : ""}>Hidratos / Panes</option>
      <option value="otros" ${!f.category || f.category === "otros" ? "selected" : ""}>Otros</option>
    </select>
    <h2>Por cada 100 g / ml</h2>
    <div class="grid2">${num("kcal", "Kcal")}${num("protein", "Proteína (g)")}${num("carbs", "Hidratos (g)")}${num("fat", "Grasa (g)")}</div>
    <h2>Unidad (opcional)</h2>
    <div class="grid2"><div><label>Nombre (cacito, huevo, envase…)</label><input id="f_unit_name" value="${esc(f.unit_name)}"></div>${num("unit_g", "Gramos por unidad")}</div>
    <label>Código de barras (opcional)</label><input id="f_barcode" inputmode="numeric" value="${esc(f.barcode || "")}">
    <button class="btn primary block" style="margin-top:16px" id="ok">${icon("check", 18)} Guardar alimento</button>
    ${id ? `<button class="btn danger block" style="margin-top:8px" id="del">${icon("trash", 17)} Eliminar</button>` : ""}`);
  $("#ok").onclick = async () => {
    const body = {};
    ["name", "brand", "kcal", "protein", "carbs", "fat", "unit_g", "unit_name", "barcode", "category"].forEach((k) => body[k] = $("#f_" + k).value);
    const res = await (id ? api("PUT", `/api/foods/${id}`, body) : api("POST", "/api/foods", body));
    const file = $("#f_photo").files[0];
    if (file) { const fd = new FormData(); fd.append("photo", await shrinkImage(file)); await api("POST", `/api/foods/${id || res.id}/photo`, fd); }
    closeSheet(); renderFoods();
  };
  if (id) $("#del").onclick = async () => { if (confirm("¿Eliminar alimento? El histórico se conserva.")) { await api("DELETE", `/api/foods/${id}`); closeSheet(); renderFoods(); } };
}

// ===================================================================== PESO (DESGLOSADO DÍA POR DÍA)
async function syncWeightsJournal() {
  const weights = await api("GET", "/api/weights");
  return weights || [];
}

function aggregateWeights(weights, mode, rangeDays, todayStr) {
  const fromDate = shiftDay(todayStr, -(rangeDays - 1));
  const inRange = (weights || []).filter((w) => w.date >= fromDate && w.date <= todayStr);
  if (!inRange.length) return { points: [], rawCount: 0, spanDays: 0 };

  const utcMs = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const daysBetween = (a, b) => Math.round((utcMs(b) - utcMs(a)) / 86400000);
  const fmtShort = (s) => `${s.slice(8)}/${s.slice(5, 7)}`;
  const spanDays = daysBetween(inRange[0].date, inRange[inRange.length - 1].date) + 1;

  if (mode === "days") {
    return {
      points: inRange.map((w) => ({ date: w.date, kg: w.kg })),
      rawCount: inRange.length,
      spanDays,
    };
  }

  const groups = new Map();
  if (mode === "3d") {
    for (const w of inRange) {
      const bucket = Math.floor(daysBetween(w.date, todayStr) / 3);
      if (!groups.has(bucket)) {
        const end = shiftDay(todayStr, -(bucket * 3));
        const start = shiftDay(todayStr, -(bucket * 3 + 2));
        groups.set(bucket, { start, end, items: [] });
      }
      groups.get(bucket).items.push(w);
    }
    const points = [...groups.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, g]) => {
        const avg = r1(g.items.reduce((s, x) => s + x.kg, 0) / g.items.length);
        const last = g.items[g.items.length - 1].date;
        return { date: last, kg: avg, label: `${fmtShort(g.start)}–${fmtShort(g.end)} (${g.items.length}d)` };
      });
    return { points, rawCount: inRange.length, spanDays };
  }

  // mode === "weeks" (lunes a domingo)
  for (const w of inRange) {
    const d = parseISO(w.date);
    const dow = (d.getDay() + 6) % 7;
    const weekStart = shiftDay(w.date, -dow);
    const weekEnd = shiftDay(weekStart, 6);
    if (!groups.has(weekStart)) {
      groups.set(weekStart, { start: weekStart, end: weekEnd, items: [] });
    }
    groups.get(weekStart).items.push(w);
  }
  const points = [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, g]) => {
      const avg = r1(g.items.reduce((s, x) => s + x.kg, 0) / g.items.length);
      const last = g.items[g.items.length - 1].date;
      return { date: last, kg: avg, label: `Sem ${fmtShort(g.start)}–${fmtShort(g.end)} (${g.items.length}d)` };
    });
  return { points, rawCount: inRange.length, spanDays };
}

async function renderWeights() {
  const [weights, s] = await Promise.all([syncWeightsJournal(), api("GET", "/api/settings")]);
  const todayStr = isoDate(new Date());
  const byDate = Object.fromEntries(weights.map((w) => [w.date, w.kg]));
  const lastW = weights[weights.length - 1];
  const firstW = weights[0];
  const totalDiff = lastW && firstW ? r1(lastW.kg - firstW.kg) : 0;

  // Media últimos 7 días con registro
  const w7From = shiftDay(todayStr, -6);
  const w7List = weights.filter((w) => w.date >= w7From);
  const avg7 = w7List.length ? r1(w7List.reduce((acc, x) => acc + x.kg, 0) / w7List.length) : null;

  const chartMode = state.weightChartMode || "days";
  const chartDays = state.weightChartDays || 90;
  const chartData = aggregateWeights(weights, chartMode, chartDays, todayStr);
  const chartSummary = chartMode === "days"
    ? `${chartData.rawCount} pesajes${chartData.spanDays ? ` · ${chartData.spanDays}d` : ""}`
    : `${chartData.points.length} ${chartMode === "3d" ? "medias 3d" : "medias sem."} · ${chartData.rawCount} pesajes`;

  const daysCount = state.weightDays || 14;
  const dayRows = [];
  for (let i = 0; i < daysCount; i++) {
    const dt = shiftDay(todayStr, -i);
    const kg = byDate[dt];
    // Buscar el peso inmediatamente anterior para mostrar la variación
    let prevKg = null;
    for (let j = weights.length - 1; j >= 0; j--) {
      if (weights[j].date < dt) {
        prevKg = weights[j].kg;
        break;
      }
    }
    const diff = kg !== undefined && prevKg !== null ? r1(kg - prevKg) : null;
    dayRows.push({ date: dt, kg, diff, isToday: i === 0, isYesterday: i === 1 });
  }

  const olderWeights = weights.filter((w) => w.date < shiftDay(todayStr, -(daysCount - 1))).slice().reverse();

  $("#view").innerHTML = `
    <h1>Control de Peso Diario</h1>
    <p class="muted" style="margin-bottom:12px">Apunta tu peso de hoy o rellena días anteriores si se te olvidó. Todo se sincroniza en la base de datos y en las gráficas de progreso.</p>

    <div class="pc-grid-asym">
      <div class="pc-sticky">
        <div class="bio-card">
          <div class="row between">
            <strong>${icon("gauge", 16)} Resumen de Evolución</strong>
            ${lastW ? `<span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">Último: ${lastW.date}</span>` : ""}
          </div>
          <div class="bio-grid">
            <div class="bio-item">
              <div class="lbl">Peso Actual</div>
              <div class="val">${lastW ? `${lastW.kg} kg` : `${s.profile?.weight || 119} kg`}</div>
            </div>
            <div class="bio-item">
              <div class="lbl">Media (7 días)</div>
              <div class="val" style="color:var(--p)">${avg7 ? `${avg7} kg` : "—"}</div>
            </div>
            <div class="bio-item">
              <div class="lbl">Cambio Total</div>
              <div class="val" style="color:${totalDiff <= 0 ? "var(--accent)" : "var(--danger)"}">${weights.length > 1 ? `${totalDiff > 0 ? "+" : ""}${totalDiff} kg` : "—"}</div>
            </div>
            <div class="bio-item">
              <div class="lbl">Registros Totales</div>
              <div class="val">${weights.length} días</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="row between" style="margin-bottom:8px">
            <strong>${icon("plus", 16)} Apuntar peso en cualquier fecha</strong>
            <div class="row" style="gap:4px">
              <button type="button" class="chip on" id="wBtnToday">Hoy</button>
              <button type="button" class="chip" id="wBtnYest">Ayer</button>
              <button type="button" class="chip" id="wBtnBefore">Anteayer</button>
            </div>
          </div>
          <div class="grid2" style="gap:8px;align-items:end">
            <div>
              <label style="margin-top:0">Fecha</label>
              <input id="w_custom_date" type="date" value="${todayStr}">
            </div>
            <div>
              <label style="margin-top:0">Peso (kg)</label>
              <input id="w_custom_kg" inputmode="decimal" placeholder="Ej. 118.4" value="${byDate[todayStr] ?? ""}">
            </div>
          </div>
          <button class="btn primary block" style="margin-top:10px" id="wSaveCustom">${icon("check", 18)} Guardar peso en esta fecha</button>
        </div>
      </div>

      <div class="card">
        <div class="row between" style="margin-bottom:8px">
          <strong>${icon("chart", 16)} Curva de Peso</strong>
          <span class="muted" style="font-size:.78rem">${chartSummary}</span>
        </div>
        <div class="seg" style="margin-bottom:8px">
          ${[["days", "Por días"], ["3d", "Media 3 días"], ["weeks", "Media semanal"]].map(([m, lbl]) => `<button type="button" class="${chartMode === m ? "on" : ""}" onclick="state.weightChartMode='${m}';renderWeights()">${lbl}</button>`).join("")}
        </div>
        <div class="seg" style="margin-bottom:10px">
          ${[7, 14, 30, 90, 365].map((d) => `<button type="button" style="padding:5px 8px;font-size:.78rem" class="${chartDays === d ? "on" : ""}" onclick="state.weightChartDays=${d};renderWeights()">${d}d</button>`).join("")}
        </div>
        <div style="margin:6px 0">${lineChart(chartData.points)}</div>
      </div>
    </div>

    <div class="row between" style="margin:18px 2px 8px">
      <h2 style="margin:0">${icon("home", 15)} Desglose Día por Día (Rellenar días pasados)</h2>
      <div class="seg" style="width:auto">
        ${[14, 30, 60].map((d) => `<button style="padding:4px 10px;font-size:.75rem" class="${daysCount === d ? "on" : ""}" onclick="state.weightDays=${d};renderWeights()">${d}d</button>`).join("")}
      </div>
    </div>

    <div id="weightDayList" class="pc-grid-3">
      ${dayRows.map((r) => {
        const dLabel = parseISO(r.date).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" });
        const badge = r.isToday ? "Hoy · " : r.isYesterday ? "Ayer · " : "";
        const diffHtml = r.diff !== null
          ? `<span style="font-size:.76rem;font-weight:700;color:${r.diff <= 0 ? "var(--accent)" : "var(--danger)"}">${r.diff > 0 ? "▲ +" : "▼ "}${r.diff} kg</span>`
          : "";
        return `
        <div class="card" style="padding:10px 14px;margin-bottom:8px;border-color:${r.kg !== undefined ? "color-mix(in srgb, var(--accent) 30%, var(--line))" : "var(--line)"}">
          <div class="row between" style="gap:10px">
            <div class="grow">
              <div style="font-weight:700;text-transform:capitalize;font-size:.95rem">
                ${badge}${esc(dLabel)}
                <span class="muted" style="font-weight:400;font-size:.78rem">(${r.date})</span>
              </div>
              <div style="margin-top:2px">
                ${r.kg !== undefined
                  ? `<span style="color:var(--accent);font-size:.8rem;font-weight:600">✓ Registrado: ${r.kg} kg</span> · ${diffHtml}`
                  : `<span class="muted" style="font-size:.8rem">○ Sin apuntar — escribe a la derecha para guardarlo</span>`}
              </div>
            </div>
            <div class="row" style="gap:6px;flex:none">
              <input class="w-day-input" data-date="${r.date}" inputmode="decimal" placeholder="kg" value="${r.kg ?? ""}" style="width:86px;padding:7px 9px;text-align:center;font-weight:700">
              <button type="button" class="btn primary small w-day-save" data-date="${r.date}" title="Guardar peso de este día" style="padding:8px 10px">${icon("check", 16)}</button>
              ${r.kg !== undefined ? `<button type="button" class="icon-btn ghost w-day-del" data-date="${r.date}" style="color:var(--danger);width:32px;height:32px" title="Borrar peso de este día">${icon("trash", 15)}</button>` : ""}
            </div>
          </div>
        </div>`;
      }).join("")}
    </div>

    ${olderWeights.length ? `
      <h2>${icon("chart", 15)} Pesajes anteriores (+${daysCount} días)</h2>
      <div class="card" style="padding:8px 12px">
        ${olderWeights.map((w) => `
          <div class="row between" style="padding:7px 0;border-bottom:1px solid var(--line)">
            <div>
              <strong style="text-transform:capitalize">${parseISO(w.date).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</strong>
              <span class="muted" style="font-size:.78rem">(${w.date})</span>
            </div>
            <div class="row" style="gap:8px">
              <span style="font-weight:700;color:var(--p)">${w.kg} kg</span>
              <button type="button" class="icon-btn ghost w-day-del" data-date="${w.date}" style="color:var(--danger);width:30px;height:30px" title="Borrar">${icon("trash", 15)}</button>
            </div>
          </div>
        `).join("")}
      </div>
    ` : ""}
  `;

  const setDateQuick = (offset, btn) => {
    $$("#wBtnToday, #wBtnYest, #wBtnBefore").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    const dt = shiftDay(todayStr, offset);
    $("#w_custom_date").value = dt;
    $("#w_custom_kg").value = byDate[dt] ?? "";
    $("#w_custom_kg").focus();
  };
  $("#wBtnToday").onclick = (e) => setDateQuick(0, e.currentTarget);
  $("#wBtnYest").onclick = (e) => setDateQuick(-1, e.currentTarget);
  $("#wBtnBefore").onclick = (e) => setDateQuick(-2, e.currentTarget);
  $("#w_custom_date").onchange = () => {
    const dt = $("#w_custom_date").value;
    $("#w_custom_kg").value = byDate[dt] ?? "";
  };

  const saveWeightForDate = async (dt, kgVal) => {
    const kg = toNum(kgVal);
    if (!kg || kg < 20 || kg > 400) return toast("Introduce un peso válido (20-400 kg)");
    await api("POST", "/api/weights", { date: dt, kg });
    toast(`Peso del ${dt} guardado (${kg} kg)`, true);
    renderWeights();
  };

  $("#wSaveCustom").onclick = () => saveWeightForDate($("#w_custom_date").value, $("#w_custom_kg").value);
  $("#w_custom_kg").addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveWeightForDate($("#w_custom_date").value, $("#w_custom_kg").value);
  });

  $$(".w-day-save").forEach((btn) => {
    btn.onclick = () => {
      const dt = btn.dataset.date;
      const inp = $(`.w-day-input[data-date="${dt}"]`);
      saveWeightForDate(dt, inp?.value);
    };
  });

  $$(".w-day-input").forEach((inp) => {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") saveWeightForDate(inp.dataset.date, inp.value);
    });
  });

  $$(".w-day-del").forEach((btn) => {
    btn.onclick = async () => {
      const dt = btn.dataset.date;
      if (!confirm(`¿Eliminar el peso del día ${dt}?`)) return;
      const cur = getLocalCache("journal_weights", []);
      setLocalCache("journal_weights", cur.filter((x) => x.date !== dt));
      await api("DELETE", `/api/weights/${dt}`);
      toast("Peso eliminado");
      renderWeights();
    };
  });
}

// ===================================================================== ENTRENAMIENTOS (FITNOTES)
async function importFitNotes(file) {
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  toast("Importando FitNotes CSV…");
  const r = await api("POST", "/api/workouts/import", fd);
  toast(`Importadas ${r.imported} series de ${r.days} días`, true);
  if (state.tab === "workouts") renderWorkouts();
  else if (state.tab === "today") renderToday();
  else if (state.tab === "settings") renderSettings();
}

const W_CAT_META = {
  Chest: { label: "Pecho", color: "#fb923c" },
  Back: { label: "Espalda", color: "#60a5fa" },
  Legs: { label: "Pierna", color: "#34d399" },
  Shoulders: { label: "Hombro", color: "#fbbf24" },
  Biceps: { label: "Bíceps", color: "#a78bfa" },
  Triceps: { label: "Tríceps", color: "#f472b6" },
  Abs: { label: "Abs", color: "#2dd4bf" },
  Cardio: { label: "Cardio", color: "#38bdf8" },
};
function wCatInfo(cat) {
  return W_CAT_META[cat] || { label: cat || "Otro", color: "#94a3b8" };
}

async function showWorkoutDay(dayStr) {
  const data = await api("GET", `/api/workouts?date=${dayStr}`);
  const exs = data.exercises || [];
  const sum = data.summary || {};
  const dLabel = parseISO(dayStr).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  openSheet(`
    ${sheetHead(`Entreno · ${dayStr}`)}
    <div class="muted" style="text-transform:capitalize;margin-bottom:10px">${esc(dLabel)} · <b>${sum.total_exercises || 0}</b> ej. · <b>${sum.total_sets || 0}</b> series${sum.relative_index ? ` · <b style="color:${sum.relative_index >= 100 ? "var(--accent)" : "var(--p)"}">${sum.relative_index}% rend.</b>` : ""}</div>
    ${exs.map((ex) => {
      const ci = wCatInfo(ex.category);
      return `<div class="card" style="padding:10px 12px;margin-bottom:8px">
        <div class="row between" style="margin-bottom:4px">
          <div class="grow">
            <span class="cat-pill" style="background:color-mix(in srgb, ${ci.color} 16%, transparent);color:${ci.color}">${esc(ci.label)}</span>
            ${ex.is_multipower ? `<span class="cat-pill" style="background:color-mix(in srgb, var(--p) 16%, transparent);color:var(--p)">+11.6kg barra</span>` : ""}
            ${ex.is_assisted ? `<span class="cat-pill" style="background:color-mix(in srgb, var(--accent) 16%, transparent);color:var(--accent)">Asistida</span>` : ""}
            <div class="title" style="margin-top:3px">${esc(ex.exercise)}</div>
          </div>
          ${ex.relative_index ? `<div class="kcal-tag" style="color:${ex.relative_index >= 100 ? "var(--accent)" : "var(--p)"}">${r0(ex.relative_index)}<small>% rel</small></div>` : ""}
        </div>
        <div class="set-pills">
          ${ex.sets.map((s) => `<span class="set-pill">${s.is_dropset ? `Dropset ${s.weight}kg` : s.weight > 0 ? `${s.weight}kg × ${s.reps}` : `${s.reps} reps`}</span>`).join("")}
        </div>
      </div>`;
    }).join("") || `<div class="muted">Sin series registradas ese día.</div>`}
    <button class="btn primary block" style="margin-top:10px" onclick="state.date='${dayStr}';closeSheet();go('today')">Ir a este día en Hoy</button>
  `);
}

async function renderWorkouts() {
  const days = state.workoutDays || 90;
  const exParam = state.workoutExercise ? `&exercise=${encodeURIComponent(state.workoutExercise)}` : "";
  const st = await api("GET", `/api/workouts/stats?days=${days}${exParam}&ref_date=${isoDate(new Date())}`);
  const g = st.global || {};
  const sessions = st.sessions || [];
  const catStats = st.category_stats || [];
  const exTable = st.exercise_table || [];
  const exercises = st.exercises || [];
  const prog = st.progression || [];
  state.workoutExercise = st.selected_exercise || "";

  // Serie para gráfica de barras de rendimiento relativo por sesión (Base 100% inteligente)
  const byDayRel = Object.fromEntries(sessions.map((s) => [s.date, s.relative_index || 100]));
  const byDaySession = Object.fromEntries(sessions.map((s) => [s.date, s]));
  const avgRel = g.avg_relative_index || 100;
  const chartDays = Math.min(days, 60);
  const todayStr = isoDate(new Date());
  const relSeries = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const dt = shiftDay(todayStr, -i);
    relSeries.push({ date: dt, kcal: byDayRel[dt] || 0 });
  }

  // Calendario visual de las últimas 8 semanas (Lun -> Dom)
  const todayObj = parseISO(todayStr);
  const todayDow = (todayObj.getDay() + 6) % 7; // 0=Lun .. 6=Dom
  const calEnd = shiftDay(todayStr, 6 - todayDow);
  const calStart = shiftDay(calEnd, -(8 * 7 - 1));
  const calCells = [];
  for (let i = 0; i < 56; i++) {
    const dt = shiftDay(calStart, i);
    const sess = byDaySession[dt];
    const isFuture = dt > todayStr;
    if (isFuture) {
      calCells.push(`<div class="w-cal-cell empty"></div>`);
    } else if (sess) {
      const ci = wCatInfo(sess.primary_category);
      const rel = r0(sess.relative_index || 100);
      calCells.push(`<div class="w-cal-cell trained" onclick="showWorkoutDay('${dt}')" title="${dt}: ${esc(ci.label)} · ${sess.sets} series · ${rel}% rel."
        style="background:color-mix(in srgb, ${ci.color} 18%, var(--card));border-color:color-mix(in srgb, ${ci.color} 55%, var(--line))">
        <span class="dnum">${dt.slice(8)}/${dt.slice(5, 7)}</span>
        <span class="dcat" style="color:${ci.color}">${esc(ci.label)}</span>
        <span class="drel" style="color:${rel >= 100 ? "var(--accent)" : "var(--text)"}">${rel}%</span>
      </div>`);
    } else {
      calCells.push(`<div class="w-cal-cell" style="opacity:.45"><span class="dnum">${dt.slice(8)}</span></div>`);
    }
  }

  // Serie para gráfica lineal de progresión del ejercicio seleccionado (1RM est. / Peso máx. / Rend. Rel. %)
  const metric = state.workoutMetric || "1rm";
  const metricUnit = metric === "rel" ? "%" : "kg";
  const progPoints = prog
    .filter((p) => (metric === "rel" ? p.relative_index > 0 : (p.est_1rm > 0 || p.max_weight > 0)))
    .map((p) => ({
      date: p.date,
      kg: metric === "rel" ? p.relative_index : (metric === "weight" ? p.max_weight : (p.est_1rm > 0 ? p.est_1rm : p.max_weight)),
    }));
  const firstP = prog[0];
  const lastP = prog[prog.length - 1];
  const prWeight = prog.length ? Math.max(...prog.map((p) => p.max_weight)) : 0;
  const pr1RM = prog.length ? Math.max(...prog.map((p) => p.est_1rm)) : 0;

  $("#view").innerHTML = `
    <div class="pc-topbar">
      <div>
        <h1>Entrenamientos (FitNotes)</h1>
        <p class="muted" style="margin:2px 0 0">Rendimiento relativo inteligente (50% fuerza 1RM · 30% calidad/serie · 20% volumen ajustado), Multipower +11.6 kg, asistidas y dropsets.</p>
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <div class="seg" style="width:auto">
          ${[30, 90, 180, 365].map((d) => `<button style="padding:7px 11px;font-size:.8rem" class="${d === days ? "on" : ""}" onclick="state.workoutDays=${d};renderWorkouts()">${d}d</button>`).join("")}
        </div>
        <button class="btn primary" id="btnPickFitNotes" style="padding:8px 14px;font-size:.86rem">${icon("upload", 16)} Subir CSV</button>
        <input id="fitNotesFile" type="file" accept=".csv,text/csv" class="hidden">
      </div>
    </div>

    <div class="bio-card" style="margin-bottom:16px">
      <div class="row between">
        <strong>${icon("dumbbell", 16)} Resumen Histórico</strong>
        ${g.last_date ? `<span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">Último: ${g.last_date}</span>` : ""}
      </div>
      <div class="bio-grid pc-kpi-row">
        <div class="bio-item"><div class="lbl">Días Entrenados</div><div class="val">${g.total_days || 0} días</div></div>
        <div class="bio-item"><div class="lbl">Series Totales</div><div class="val" style="color:var(--p)">${(g.total_sets || 0).toLocaleString("es-ES")}</div></div>
        <div class="bio-item"><div class="lbl">Ejercicios Distintos</div><div class="val">${g.total_exercises || 0}</div></div>
        <div class="bio-item"><div class="lbl">Eficiencia (${days}d)</div><div class="val" style="color:${avgRel >= 100 ? "var(--accent)" : "var(--p)"}">${avgRel}%</div></div>
      </div>
    </div>

    ${sessions.length ? `
      <div class="pc-grid-asym">
        <div class="card">
          <div class="row between" style="margin-bottom:8px">
            <div>
              <strong>${icon("chart", 15)} Rendimiento Relativo por Sesión (${chartDays}d)</strong>
              <div class="muted" style="font-size:.78rem">${sessions.length} sesiones · Base <b>100%</b> = mediana reciente</div>
            </div>
          </div>
          ${barChart(relSeries, 100, { mode: "workout" })}
        </div>

        <div class="card">
          <div class="row between" style="margin-bottom:8px">
            <strong>${icon("chart", 15)} Grupos Musculares (${days}d)</strong>
            <span class="muted" style="font-size:.75rem">${catStats.length} grupos</span>
          </div>
          <div class="ana-table-wrap">
            <table class="ana-table">
              <thead><tr><th>Grupo</th><th class="r">Días</th><th class="r">Series</th><th class="r">%</th><th class="r">Efic.</th></tr></thead>
              <tbody>
                ${catStats.map((c) => {
                  const ci = wCatInfo(c.category);
                  return `<tr>
                    <td><span class="cat-pill" style="background:color-mix(in srgb, ${ci.color} 16%, transparent);color:${ci.color}">${esc(ci.label)}</span></td>
                    <td class="r"><b>${c.days}</b></td>
                    <td class="r">${c.sets}</td>
                    <td class="r muted">${c.pct_sets}%</td>
                    <td class="r" style="font-weight:700;color:${c.avg_rel >= 100 ? "var(--accent)" : "var(--p)"}">${c.avg_rel}%</td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    ` : ""}

    <div class="pc-grid-2">
      ${sessions.length ? `
        <div>
          <h2>${icon("home", 15)} Calendario de Entrenos (8 semanas)</h2>
          <div class="card">
            <div class="row between" style="margin-bottom:10px">
              <span class="muted" style="font-size:.78rem">Toca cualquier día para ver sus series</span>
            </div>
            <div class="w-cal-grid">
              ${["L", "M", "X", "J", "V", "S", "D"].map((d) => `<div class="w-cal-hdr">${d}</div>`).join("")}
              ${calCells.join("")}
            </div>
            <div class="w-cal-legend">
              ${catStats.slice(0, 8).map((c) => {
                const ci = wCatInfo(c.category);
                return `<span class="w-cal-leg-item"><i class="w-cal-dot" style="background:${ci.color}"></i>${esc(ci.label)} (${c.days}d)</span>`;
              }).join("")}
            </div>
          </div>
        </div>
      ` : ""}

      ${exercises.length ? `
        <div>
          <h2>${icon("target", 15)} Progresión por Ejercicio</h2>
          <div class="card">
            <label style="margin-top:0">Elige un ejercicio (${exercises.length} disponibles)</label>
            <select id="exSelect">
              ${exercises.map((e) => `<option value="${esc(e.name)}" ${e.name === state.workoutExercise ? "selected" : ""}>${esc(e.name)} (${e.sets} series)${e.is_multipower ? " · +11.6kg" : ""}${e.is_assisted ? " · Asistida" : ""}</option>`).join("")}
            </select>
            ${st.is_assisted_selected ? `<div class="muted" style="font-size:.76rem;margin-top:4px;color:var(--accent)">Peso efectivo calculado automáticamente: tu peso corporal menos el contrapeso de ayuda.</div>` : ""}
            ${st.is_multipower_selected ? `<div class="muted" style="font-size:.76rem;margin-top:4px;color:var(--p)">Multipower detectado: sumados +11,6 kg del peso de la barra automáticamente.</div>` : ""}
            ${prog.length ? `
              <div class="seg" style="margin:10px 0 6px">
                <button class="${metric === "1rm" ? "on" : ""}" onclick="state.workoutMetric='1rm';renderWorkouts()">1RM Est.</button>
                <button class="${metric === "weight" ? "on" : ""}" onclick="state.workoutMetric='weight';renderWorkouts()">Peso Máx.</button>
                <button class="${metric === "rel" ? "on" : ""}" onclick="state.workoutMetric='rel';renderWorkouts()">Rend. Rel. (%)</button>
              </div>
              <div class="row between" style="margin:10px 0 6px;flex-wrap:wrap;gap:8px">
                <div>
                  <span class="big">${metric === "1rm" ? pr1RM : metric === "weight" ? prWeight : (lastP?.relative_index || 100)}</span>
                  <span class="muted">${metric === "1rm" ? "kg 1RM máx" : metric === "weight" ? (st.is_assisted_selected ? "kg efectivos máx" : "kg máx") : "% últ. sesión"}</span>
                </div>
                ${lastP && firstP && prog.length > 1 ? `<div class="chip" style="cursor:default;color:${lastP.est_1rm >= firstP.est_1rm ? "var(--accent)" : "var(--danger)"}">
                  1RM est: ${firstP.est_1rm} → ${lastP.est_1rm} kg
                </div>` : ""}
              </div>
              <div style="margin:8px 0">${lineChart(progPoints, { higherIsBetter: true, unit: metricUnit })}</div>
              <div class="muted" style="font-size:.78rem;margin-top:6px">
                Últimas sesiones: ${prog.slice(-5).reverse().map((p) => `<b>${p.date.slice(5)}</b> (${p.max_weight}kg · 1RM ${p.est_1rm}kg)`).join(" · ")}
              </div>
            ` : `<div class="muted" style="margin-top:10px">Este ejercicio no tiene series con peso registrado.</div>`}
          </div>
        </div>
      ` : ""}
    </div>

    <div class="pc-grid-2">
      ${exTable.length ? `
        <div>
          <h2>${icon("chart", 15)} Ranking de Ejercicios (${days}d)</h2>
          <div class="card">
            <div class="muted" style="font-size:.76rem;margin-bottom:6px">Toca cualquier fila para ver su curva de progresión.</div>
            <div class="ana-table-wrap" style="max-height:420px;overflow-y:auto">
              <table class="ana-table">
                <thead><tr><th>Ejercicio</th><th class="r">Días</th><th class="r">Series</th><th class="r">1RM</th><th class="r">Efic.</th></tr></thead>
                <tbody>
                  ${exTable.map((e) => `<tr class="clickable" onclick="state.workoutExercise='${esc(e.name).replace(/'/g, "\\'")}';renderWorkouts()">
                    <td>
                      <div style="font-weight:600;max-width:210px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.name)}</div>
                      <div class="muted" style="font-size:.7rem">${esc(wCatInfo(e.category).label)}${e.is_multipower ? " · +11.6kg" : ""}${e.is_assisted ? " · Asist." : ""}</div>
                    </td>
                    <td class="r">${e.sessions}</td>
                    <td class="r">${e.sets}</td>
                    <td class="r"><b>${e.best_1rm > 0 ? `${e.best_1rm}kg` : "—"}</b></td>
                    <td class="r" style="font-weight:700;color:${e.avg_rel >= 100 ? "var(--accent)" : "var(--p)"}">${e.avg_rel}%</td>
                  </tr>`).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ` : ""}

      <div>
        <h2>${icon("home", 15)} Sesiones Recientes (${sessions.length})</h2>
        <div style="max-height:490px;overflow-y:auto;padding-right:2px">
          ${sessions.slice(0, 30).map((s) => {
            const ci = wCatInfo(s.primary_category);
            return `
            <div class="item" onclick="showWorkoutDay('${s.date}')">
              <div class="thumb accent" style="color:${ci.color}">${icon("dumbbell", 21)}</div>
              <div class="grow">
                <div class="title" style="text-transform:capitalize">${parseISO(s.date).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</div>
                <div class="muted" style="font-size:.78rem">${s.exercises_count} ejercicios · ${s.sets} series · <b style="color:${ci.color}">${esc(ci.label)}</b></div>
              </div>
              <div class="kcal-tag" style="color:${(s.relative_index || 100) >= 100 ? "var(--accent)" : "var(--p)"}">${r0(s.relative_index || 100)}<small>% rel</small></div>
            </div>`;
          }).join("") || emptyBox("dumbbell", "Aún no has importado entrenamientos.<br>Pulsa <b>Subir CSV</b> para importar tu historial de FitNotes.")}
        </div>
      </div>
    </div>
  `;

  $("#btnPickFitNotes").onclick = () => $("#fitNotesFile").click();
  $("#fitNotesFile").onchange = (e) => { if (e.target.files[0]) importFitNotes(e.target.files[0]); };
  $("#exSelect")?.addEventListener("change", (e) => {
    state.workoutExercise = e.target.value;
    renderWorkouts();
  });
}

// ===================================================================== PROGRESO (DÍAS Y 12 / 52 SEMANAS)
async function renderProgress() {
  const isWeeks = state.histMode === "weeks";
  const n = state.histDays || 7;
  const wCount = state.histWeeks || 12;

  if (isWeeks) {
    const [ws, weights] = await Promise.all([
      api("GET", `/api/history/weeks?weeks=${wCount}&date=${state.date}`),
      syncWeightsJournal(),
    ]);
    const g = ws.goals, a = ws.average, bio = ws.biometrics;
    const tdee = toNum(bio.tdee || 3000);
    const lbm = toNum(bio.lbm || 85.5);
    const weight = toNum(bio.weight || 119);
    const diff = a.kcal - g.kcal;
    const kc = a.protein * 4 + a.carbs * 4 + a.fat * 9;
    const share = (v) => kc ? Math.round(v / kc * 100) : 0;
    const activeWeeksList = ws.weeks.filter((w) => w.logged_days > 0 || w.avg_weight !== null);
    const chartWeeks = activeWeeksList.length >= 2 ? activeWeeksList : ws.weeks;
    const series = chartWeeks.map((w) => ({ date: w.end_date, kcal: w.kcal, goal: g.kcal }));
    const wSel = weights.filter((w) => w.date >= ws.start_date);

    $("#view").innerHTML = `
      <div class="pc-topbar">
        <h1>Progreso & Informes Semanales</h1>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <div class="seg" style="width:auto;flex-wrap:wrap">
            ${[7, 30, 90].map((d) => `<button style="padding:7px 10px;font-size:.8rem" onclick="state.histSinceFirst=false;state.histMode='days';state.histDays=${d};renderProgress()">${d}d</button>`).join("")}
            <button style="padding:7px 10px;font-size:.8rem" onclick="state.histSinceFirst=true;state.histMode='days';renderProgress()">1ª comida</button>
            <button style="padding:7px 10px;font-size:.8rem" class="${wCount === 12 ? "on" : ""}" onclick="state.histSinceFirst=false;state.histMode='weeks';state.histWeeks=12;renderProgress()">12 sem</button>
            <button style="padding:7px 10px;font-size:.8rem" class="${wCount === 52 ? "on" : ""}" onclick="state.histSinceFirst=false;state.histMode='weeks';state.histWeeks=52;renderProgress()">52 sem</button>
          </div>
          <div class="row" style="gap:6px">
            <input id="customHistDays" inputmode="numeric" placeholder="Días (ej. 45)" style="width:110px;padding:7px 10px;font-size:.82rem">
            <button type="button" class="btn small" id="applyCustomDays">${icon("check", 15)}</button>
          </div>
        </div>
      </div>

      <div class="pc-grid-2">
        <div class="bio-card">
          <div class="row between">
            <strong>${icon("target", 16)} Balance de Largo Plazo (${wCount} semanas)</strong>
            <span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">Déficit Acum: -${r0(ws.total_deficit)} kcal</span>
          </div>
          <div class="bio-grid">
            <div class="bio-item"><div class="lbl">Semanas Activas</div><div class="val">${ws.active_weeks}/${wCount} <small class="muted">(${ws.total_logged_days}d)</small></div></div>
            <div class="bio-item"><div class="lbl">Grasa Teórica Oxidada</div><div class="val" style="color:var(--accent)">-${ws.est_fat_loss_kg} kg</div></div>
            <div class="bio-item"><div class="lbl">Evolución de Peso</div><div class="val">${ws.start_weight && ws.end_weight ? `${ws.start_weight} → ${ws.end_weight} kg` : `${weight} kg`}</div></div>
            <div class="bio-item"><div class="lbl">Cambio de Peso</div><div class="val" style="color:${(ws.weight_change || 0) <= 0 ? "var(--accent)" : "var(--danger)"}">${ws.weight_change !== null ? `${ws.weight_change > 0 ? "+" : ""}${ws.weight_change} kg` : "—"}</div></div>
          </div>
        </div>

        <div class="card" style="border-color:color-mix(in srgb, var(--accent) 35%, var(--line));background:color-mix(in srgb, var(--accent) 5%, var(--card))">
          <div class="row between" style="gap:12px;flex-wrap:wrap">
            <div>
              <div class="row" style="gap:6px;margin-bottom:2px">
                <span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">${icon("chart", 12)} Informes PDF por Semanas</span>
                <span class="muted" style="font-size:.78rem">· Últimas ${wCount} semanas</span>
              </div>
              <strong style="font-size:1.05rem;display:block;margin:2px 0">Descargar Informe Ejecutivo en PDF</strong>
              <div class="muted" style="font-size:.84rem">Evolución de déficit, peso medio y pérdida de grasa estimada.</div>
            </div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <a class="btn primary small" href="/api/export/pdf?mode=weeks&weeks=12&date=${state.date}" download>
                ${icon("download", 15)} PDF 12 Semanas
              </a>
              <a class="btn primary small" href="/api/export/pdf?mode=weeks&weeks=52&date=${state.date}" download>
                ${icon("download", 15)} PDF 52 Semanas
              </a>
            </div>
          </div>
        </div>
      </div>

      <div class="pc-grid-2">
        <div class="card">
          <div class="muted">Promedio diario (${ws.active_weeks} sem. activas) · ${ws.total_logged_days} día(s) registrados</div>
          <div class="row between" style="margin:8px 0 12px"><div><span class="big">${r0(a.kcal)}</span> <span class="muted">kcal/día</span></div>
            ${ws.total_logged_days ? `<div class="chip" style="cursor:default;color:${diff > g.kcal * 0.10 ? "var(--danger)" : "var(--accent)"}">${diff > 0 ? "+" : ""}${r0(diff)} vs objetivo</div>` : ""}</div>
          ${barChart(series, g.kcal)}
        </div>

        <div class="card">
          <div class="muted" style="margin-bottom:8px">Evolución de Peso en el periodo</div>
          ${lineChart(wSel)}
        </div>
      </div>

      <div class="card"><div class="donut-row">${donutChart(a.protein, a.carbs, a.fat)}
        <div class="legend">
          <div><i style="background:var(--p)"></i>Proteína · <b>${r0(a.protein)} g</b> · ${share(a.protein * 4)}%</div>
          <div><i style="background:var(--c)"></i>Hidratos · <b>${r0(a.carbs)} g</b> · ${share(a.carbs * 4)}%</div>
          <div><i style="background:var(--f)"></i>Grasa · <b>${r0(a.fat)} g</b> · ${share(a.fat * 9)}%</div></div></div></div>

      <h2>${icon("chart", 15)} Desglose Semana por Semana (${activeWeeksList.length} con actividad de ${wCount} sem.)</h2>
      <div class="pc-grid-3">
        ${activeWeeksList.slice().reverse().map((w) => `
          <div class="card" style="padding:12px 14px;margin-bottom:8px">
            <div class="row between">
              <div>
                <div class="title" style="font-size:.98rem">${esc(w.label)}</div>
                <div class="muted" style="font-size:.78rem">
                  ${w.logged_days}/7 días registrados
                  ${w.avg_weight ? ` · <b style="color:var(--p)">Peso medio: ${w.avg_weight} kg</b>` : ""}
                  ${w.weight_diff !== null ? ` <span style="color:${w.weight_diff <= 0 ? "var(--accent)" : "var(--danger)"};font-weight:700">(${w.weight_diff > 0 ? "+" : ""}${w.weight_diff} kg)</span>` : ""}
                </div>
              </div>
              <div class="kcal-tag" style="text-align:right">
                ${w.logged_days ? `${r0(w.kcal)}<small>kcal/día</small>` : `<span class="muted" style="font-size:.82rem">Sin comidas</span>`}
                ${w.logged_days ? `<div style="font-size:.74rem;color:${w.avg_deficit >= 0 ? "var(--accent)" : "var(--danger)"}">${w.avg_deficit >= 0 ? "-" : "+"}${r0(Math.abs(w.avg_deficit))} kcal déf.</div>` : ""}
              </div>
            </div>
            ${w.logged_days ? `<div style="margin-top:6px">${macroLine(w)}
              <div class="bar ${w.kcal > g.kcal * 1.10 ? "over" : ""}"><i style="width:${Math.min(100, w.kcal / g.kcal * 100)}%;background:var(--kcal)"></i></div>
            </div>` : ""}
          </div>
        `).join("")}
      </div>
    `;
    const applyCustomW = () => {
      const val = Math.round(toNum($("#customHistDays")?.value));
      if (!val || val < 1 || val > 3650) return toast("Introduce un número de días válido (1-3650)");
      state.histSinceFirst = false; state.histMode = "days"; state.histDays = val; renderProgress();
    };
    $("#applyCustomDays")?.addEventListener("click", applyCustomW);
    $("#customHistDays")?.addEventListener("keydown", (e) => { if (e.key === "Enter") applyCustomW(); });
    return;
  }

  // --- MODO DÍAS (ULTRA RÁPIDO, LIGERO Y SIN BLOQUEOS) ---
  const histUrl = state.histSinceFirst
    ? `/api/history?since_first=1&date=${state.date}`
    : `/api/history?days=${n}&date=${state.date}`;
  const [h, weights, s] = await Promise.all([
    api("GET", histUrl),
    syncWeightsJournal(),
    api("GET", "/api/settings"),
  ]);

  const spanDays = state.histSinceFirst ? (h.span_days || n) : n;
  const pdfQuery = state.histSinceFirst ? `since_first=1&date=${state.date}` : `days=${spanDays}&date=${state.date}`;
  const periodDesc = state.histSinceFirst ? `Desde 1ª comida (${h.start_date} · ${spanDays}d)` : `${spanDays} días`;

  const g = h.goals, a = h.average, p = s.profile || {};
  const tdee = toNum(h.tdee || p.tdee || 3000);
  const lbm = toNum(p.lbm || 85.5);
  const lastW = weights[weights.length - 1];
  const weight = lastW ? lastW.kg : toNum(p.weight || 119);
  const byDate = Object.fromEntries(h.days.map((d) => [d.date, d]));

  // Generar serie de forma segura con shiftDay
  const series = [];
  const baseDate = state.date || isoDate(new Date());
  const barSpan = Math.min(spanDays, 120);
  for (let i = barSpan - 1; i >= 0; i--) {
    const dt = shiftDay(baseDate, -i);
    series.push({ date: dt, kcal: byDate[dt]?.kcal || 0, goal: byDate[dt]?.goal_kcal || g.kcal });
  }

  const wFrom = state.histSinceFirst && h.first_entry_date ? h.first_entry_date : shiftDay(baseDate, -Math.max(spanDays, 30));
  const wSel = weights.filter((w) => w.date >= wFrom);
  const diff = a.kcal - g.kcal;
  const kc = a.protein * 4 + a.carbs * 4 + a.fat * 9;
  const share = (v) => kc ? Math.round(v / kc * 100) : 0;

  const planBal = tdee - g.kcal;
  const planBadge = planBal >= 0 ? `Déficit -${r0(planBal)} kcal/día` : `Superávit +${r0(Math.abs(planBal))} kcal/día`;
  const phases = h.goal_history || [];

  $("#view").innerHTML = `
    <div class="pc-topbar">
      <h1>Progreso & Déficit</h1>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <div class="seg" style="width:auto;flex-wrap:wrap">
          ${[7, 30, 90].map((d) => `<button style="padding:7px 10px;font-size:.8rem" class="${!state.histSinceFirst && d === n ? "on" : ""}" onclick="state.histSinceFirst=false;state.histMode='days';state.histDays=${d};renderProgress()">${d}d</button>`).join("")}
          <button style="padding:7px 10px;font-size:.8rem" class="${state.histSinceFirst ? "on" : ""}" onclick="state.histSinceFirst=true;state.histMode='days';renderProgress()">1ª comida</button>
          <button style="padding:7px 10px;font-size:.8rem" onclick="state.histSinceFirst=false;state.histMode='weeks';state.histWeeks=12;renderProgress()">12 sem</button>
          <button style="padding:7px 10px;font-size:.8rem" onclick="state.histSinceFirst=false;state.histMode='weeks';state.histWeeks=52;renderProgress()">52 sem</button>
        </div>
        <div class="row" style="gap:6px">
          <input id="customHistDays" inputmode="numeric" placeholder="Días (ej. 45)" value="${!state.histSinceFirst && ![7, 30, 90].includes(n) ? n : ""}" style="width:110px;padding:7px 10px;font-size:.82rem">
          <button type="button" class="btn small" id="applyCustomDays">${icon("check", 15)}</button>
        </div>
      </div>
    </div>

    <div class="pc-grid-2">
      <div class="bio-card">
        <div class="row between">
          <strong>${icon("target", 16)} Balance Biométrico Diario</strong>
          <span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">${planBadge}</span>
        </div>
        <div class="bio-grid">
          <div class="bio-item"><div class="lbl">Gasto Diario (TDEE)</div><div class="val">${r0(tdee)} kcal</div></div>
          <div class="bio-item"><div class="lbl">Objetivo Diario</div><div class="val" style="color:var(--accent)">${r0(g.kcal)} kcal</div></div>
          <div class="bio-item"><div class="lbl">Peso / Masa Magra</div><div class="val">${weight} kg <small class="muted">/ ${lbm} kg</small></div></div>
          <div class="bio-item"><div class="lbl">Proteína por kg LBM</div><div class="val" style="color:var(--p)">${(g.protein / (lbm || 1)).toFixed(2)} g/kg</div></div>
        </div>
      </div>

      <div class="card" style="border-color:color-mix(in srgb, var(--accent) 35%, var(--line));background:color-mix(in srgb, var(--accent) 5%, var(--card))">
        <div class="row between" style="gap:12px;flex-wrap:wrap">
          <div>
            <div class="row" style="gap:6px;margin-bottom:2px">
              <span class="combo-badge" style="background:var(--accent);color:var(--accent-ink)">${icon("download", 12)} Descargas en PDF</span>
              <span class="muted" style="font-size:.78rem">· ${esc(periodDesc)} (${h.start_date || ""} a ${h.end_date || ""})</span>
            </div>
            <strong style="font-size:1.02rem;display:block;margin:2px 0">Descargar Informes en PDF</strong>
            <div class="muted" style="font-size:.82rem">Incluye comidas, macros, déficit y entrenamientos de FitNotes.</div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <a class="btn primary" href="/api/export/pdf?${pdfQuery}" download style="padding:9px 13px;font-size:.85rem">
              ${icon("download", 15)} PDF Resumen (${spanDays}d)
            </a>
            <a class="btn primary" href="/api/export/pdf?mode=meals&${pdfQuery}" download style="padding:9px 13px;font-size:.85rem">
              ${icon("download", 15)} PDF Detallado (${spanDays}d)
            </a>
            <a class="btn" href="/report?${pdfQuery}" target="_blank" title="Ver en navegador" style="padding:9px 10px">
              ${icon("eye", 15)}
            </a>
          </div>
        </div>
      </div>
    </div>

    <div class="pc-grid-2">
      <div class="card">
        <div class="muted">Promedio diario · ${h.logged_days} día(s) con registros (${esc(periodDesc)})</div>
        <div class="row between" style="margin:8px 0 12px"><div><span class="big">${r0(a.kcal)}</span> <span class="muted">kcal</span></div>
          ${h.logged_days ? `<div class="chip" style="cursor:default;color:${diff > 0 ? "var(--danger)" : "var(--accent)"}">${diff > 0 ? "+" : ""}${r0(diff)} vs objetivo</div>` : ""}</div>
        ${barChart(series, g.kcal)}
      </div>

      <div class="card">
        <div class="row between">
          <div>${lastW ? `<span class="big">${lastW.kg}</span> <span class="muted">kg · ${lastW.date}</span>` : '<span class="muted">Sin pesos apuntados</span>'}</div>
          <button class="btn small" onclick="go('weights')">${icon("gauge", 14)} Pestaña Peso</button>
        </div>
        <div style="margin:10px 0">${lineChart(wSel)}</div>
        <div class="row"><input id="wk" inputmode="decimal" placeholder="Peso de hoy (kg)" value="${lastW?.date === isoDate(new Date()) ? lastW.kg : ""}">
          <button class="btn primary" id="saveW">${icon("check", 18)}</button></div>
      </div>
    </div>

    <div class="pc-grid-2">
      <div class="card"><div class="donut-row">${donutChart(a.protein, a.carbs, a.fat)}
        <div class="legend">
          <div><i style="background:var(--p)"></i>Proteína · <b>${r0(a.protein)} g</b> · ${share(a.protein * 4)}%</div>
          <div><i style="background:var(--c)"></i>Hidratos · <b>${r0(a.carbs)} g</b> · ${share(a.carbs * 4)}%</div>
          <div><i style="background:var(--f)"></i>Grasa · <b>${r0(a.fat)} g</b> · ${share(a.fat * 9)}%</div></div></div></div>

      ${phases.length ? `
      <div class="card" style="padding:12px 14px">
        <strong style="display:block;margin-bottom:4px">${icon("target", 14)} Fases de Objetivos, Macros y TDEE</strong>
        <div class="muted" style="font-size:.76rem;margin-bottom:8px">Cada día y cada PDF antiguo conserva el objetivo que tenías en esa fecha.</div>
        ${phases.map((ph, idx) => {
          const bal = ph.tdee - ph.kcal;
          const balStr = bal >= 0 ? `Déficit -${r0(bal)}` : `Superávit +${r0(Math.abs(bal))}`;
          return `<div class="row between" style="padding:7px 0;${idx < phases.length - 1 ? "border-bottom:1px solid var(--line);" : ""}gap:8px;flex-wrap:wrap">
            <div>
              <strong style="font-size:.88rem">Desde ${esc(ph.effective_date)}</strong>
              ${idx === 0 ? `<span class="combo-badge" style="margin-left:6px;background:var(--accent);color:var(--accent-ink)">Vigente</span>` : ""}
              ${ph.note ? `<span class="muted" style="font-size:.78rem"> · ${esc(ph.note)}</span>` : ""}
            </div>
            <div style="font-size:.8rem;text-align:right">
              <b>${r0(ph.kcal)} kcal</b> · ${r0(ph.protein)}P / ${r0(ph.carbs)}C / ${r0(ph.fat)}G · <span class="muted">TDEE ${r0(ph.tdee)} (${balStr})</span>
            </div>
          </div>`;
        }).join("")}
      </div>` : "<div></div>"}
    </div>

    <h2>${icon("home", 15)} Por días</h2>
    <div class="pc-grid-3">
      ${h.days.map((d) => {
        const dg = d.goal_kcal || g.kcal;
        return `<div class="item" onclick="state.date='${d.date}';go('today')"><div class="grow">
        <div class="row between"><div class="title" style="text-transform:capitalize">${parseISO(d.date).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" })}</div><div class="kcal-tag">${r0(d.kcal)}<small> / ${r0(dg)} kcal</small></div></div>
        ${macroLine(d)}<div class="bar ${d.kcal > dg * 1.10 ? "over" : ""}"><i style="width:${Math.min(100, d.kcal / (dg || 1) * 100)}%;background:var(--kcal)"></i></div></div></div>`;
      }).join("") || emptyBox("chart", "Sin registros en este periodo.")}
    </div>`;

  const applyCustom = () => {
    const val = Math.round(toNum($("#customHistDays")?.value));
    if (!val || val < 1 || val > 3650) return toast("Introduce un número de días válido (1-3650)");
    state.histSinceFirst = false;
    state.histMode = "days";
    state.histDays = val;
    renderProgress();
  };
  $("#applyCustomDays")?.addEventListener("click", applyCustom);
  $("#customHistDays")?.addEventListener("keydown", (e) => { if (e.key === "Enter") applyCustom(); });
  $("#saveW").onclick = async () => { const kg = toNum($("#wk").value); if (!kg) return toast("Escribe tu peso"); await api("POST", "/api/weights", { date: isoDate(new Date()), kg }); toast("Peso guardado", true); renderProgress(); };
}


// ====================================================================== AJUSTES
const ACTIVITY = [["1.2", "Sedentario (poco o nada de ejercicio)"], ["1.375", "Ligero (1-3 días/semana)"], ["1.55", "Moderado (3-5 días/semana)"], ["1.725", "Alto (6-7 días/semana)"], ["1.9", "Muy alto (trabajo físico + entreno)"]];
const GOALS = [["-0.2", "Perder grasa (−20 %)"], ["-0.1", "Definición suave (−10 %)"], ["0", "Mantener"], ["0.1", "Ganar músculo (+10 %)"]];

function setTheme(t) {
  localStorage.setItem("theme", t);
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0b0d12" : "#f3f5f9";
  $$("#themeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
}

async function renderSettings() {
  const [s, conn, auth, weights, ai, gh, wTok] = await Promise.all([
    api("GET", "/api/settings"),
    api("GET", "/api/connect"),
    api("GET", "/api/auth/status"),
    api("GET", "/api/weights"),
    api("GET", "/api/ai/status"),
    api("GET", "/api/github/status").catch(() => ({ configured: false, repo: "ivangarmir18/Calculadora_Macros" })),
    api("GET", "/api/workouts/token/status").catch(() => ({ configured: false, source: "none", masked: "" })),
  ]);
  const g = s.goals, p = s.profile, theme = localStorage.getItem("theme") || "dark";
  const lastW = weights[weights.length - 1]?.kg || "";
  const isLocalhost = ["localhost", "127.0.0.1"].includes(location.hostname);
  $("#view").innerHTML = `<h1>Ajustes</h1>

    <h2>${icon("sun", 15)} Apariencia</h2>
    <div class="seg" id="themeSeg">${[["dark", "moon", "Oscuro"], ["light", "sun", "Claro"], ["auto", "sliders", "Auto"]].map(([t, ic, l]) => `<button data-t="${t}" class="${t === theme ? "on" : ""}">${icon(ic, 16)} ${l}</button>`).join("")}</div>

    <h2>${icon("globe", 15)} Sincronización Automática con GitHub (Render / Nube)</h2>
    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <span class="muted">Auto-guardado en <code>data/macros.db</code></span>
        <span class="badge-status ${gh.configured ? "active" : "inactive"}">
          ${gh.configured ? "● Activo (" + (gh.source === "env" ? "variable GITHUB_TOKEN" : "guardado en app") + ")" : "○ Falta Token de GitHub"}
        </span>
      </div>
      <div class="muted" style="font-size:.82rem;margin-bottom:8px">
        Repositorio: <b>${esc(gh.repo || "ivangarmir18/Calculadora_Macros")}</b> ${gh.sha ? `· SHA: <code>${esc(gh.sha)}</code>` : ""}
        ${gh.last_push_at ? `<br>Última subida a GitHub: <b>${esc(gh.last_push_at.replace("T", " "))}</b>` : ""}
        ${gh.last_pull_at ? `<br>Última descarga desde GitHub: <b>${esc(gh.last_pull_at.replace("T", " "))}</b>` : ""}
      </div>
      ${gh.last_error ? `<div class="note" style="margin-bottom:10px;border-color:var(--danger)">${icon("info", 18)}<div style="color:var(--danger)">${esc(gh.last_error)}</div></div>` : ""}
      ${gh.configured ? `<div class="url" style="color:var(--muted)">Token: ${esc(gh.masked)}</div>` : ""}
      <label>${gh.configured ? "Cambiar Personal Access Token de GitHub" : "Token de GitHub (GITHUB_TOKEN)"}</label>
      <input id="gh_token" type="password" placeholder="Pega tu token ghp_... o github_pat_..." autocomplete="off">
      <div class="grid2" style="margin-top:10px">
        <button class="btn primary" id="saveGhToken">${icon("check", 17)} Guardar Token</button>
        ${gh.source === "db" ? `<button class="btn danger" id="deleteGhToken">Quitar Token</button>` : `<button class="btn" id="syncGhNow">${icon("repeat", 17)} Sincronizar ahora</button>`}
      </div>
      <div class="grid2" style="margin-top:8px">
        <button class="btn" id="pushGhNow">${icon("upload", 16)} Subir DB a GitHub</button>
        <button class="btn" id="pullGhNow">${icon("download", 16)} Bajar DB de GitHub</button>
      </div>
      <div class="note" style="margin-top:12px">
        ${icon("info", 18)}
        <div>
          <b>¿Cómo funciona en Render y en tu PC?</b><br>
          Cada vez que apuntas una comida, pesaje o alimento, la app sube automáticamente <code>data/macros.db</code> a tu GitHub (con <code>[skip render]</code> para no reiniciar el servidor) y sin exponer tus claves secretas.<br>
          • <b>Para que Render no olvide el token al apagarse:</b> ve a tu panel de Render → <i>Environment</i> → añade la variable <code>GITHUB_TOKEN</code> con tu token de GitHub (créalo en GitHub → <i>Settings → Developer settings → Personal access tokens</i> con permiso <b>repo / contents: write</b>).
        </div>
      </div>
    </div>

    <h2>${icon("sparkles", 15)} Asistente Gemini (IA y voz)</h2>
    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <span class="muted">Estado</span>
        <span class="badge-status ${ai.configured ? "active" : "inactive"}">
          ${ai.configured ? "● Activo (" + (ai.source === "env" ? "archivo .env" : "guardada en app") + ")" : "○ No configurada"}
        </span>
      </div>
      ${ai.configured ? `<div class="url" style="color:var(--muted)">Clave: ${esc(ai.masked)}</div>` : ""}
      <label>${ai.configured ? "Cambiar clave de API de Gemini" : "Clave de API de Gemini"}</label>
      <input id="gemini_key" type="password" placeholder="Pega tu clave AIzaSy..." autocomplete="off">
      <div class="grid2" style="margin-top:12px">
        <button class="btn primary" id="saveAiKey">${icon("check", 17)} Guardar clave</button>
        ${ai.source === "db" ? `<button class="btn danger" id="deleteAiKey">Eliminar clave</button>` : ""}
      </div>
      <label style="margin-top:14px">Modelo de Gemini</label>
      <div class="row" style="gap:8px">
        <select id="gemini_model" style="flex:1">
          ${(ai.available_models || ["gemini-3.8-flash", "gemini-3-flash", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"]).map(m => `
            <option value="${m}" ${m === ai.model ? "selected" : ""}>${esc(m)} ${m === "gemini-3.8-flash" ? "★ Recomendado" : ""}</option>
          `).join("")}
        </select>
        <button type="button" class="btn" id="saveAiModel" style="flex:none">${icon("check", 16)} Cambiar</button>
      </div>
      <div class="muted" style="font-size:.78rem;margin-top:4px">
        Modelo prioritario: <b>${esc(ai.model || "gemini-3.8-flash")}</b> (${ai.model_source === "env" ? "archivo .env" : ai.model_source === "db" ? "guardado" : "por defecto"}). Si no está activo en tu cuenta, salta automáticamente al siguiente modelo de respaldo.
      </div>
      <div class="note" style="margin-top:12px">
        ${icon("info", 18)}
        <div>
          <b>¿Prefieres no ponerla aquí?</b><br>
          Crea un archivo <code>.env</code> en la carpeta de la app con la línea:<br>
          <code>GEMINI_API_KEY=tu_clave_aqui</code><br>
          (Opcional: <code>GEMINI_MODEL=gemini-3.8-flash</code>)<br>
          Ese archivo está en <code>.gitignore</code> y nunca se subirá a GitHub.
        </div>
      </div>
    </div>

    <h2>${icon("dumbbell", 15)} FitNotes & API Móvil (Contraseña)</h2>
    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <span class="muted">Contraseña API (<code>UPLOAD_TOKEN</code>)</span>
        <span class="badge-status ${wTok.configured ? "active" : "inactive"}">
          ${wTok.configured ? "● Activo (" + (wTok.source === "env" ? "variable UPLOAD_TOKEN" : "guardada en app") + ")" : "○ Sin configurar"}
        </span>
      </div>
      ${wTok.configured ? `<div class="url" style="color:var(--muted)">Token: ${esc(wTok.masked)}</div>` : ""}
      <label>${wTok.configured ? "Cambiar contraseña / token de API móvil" : "Contraseña / Token para API móvil"}</label>
      <input id="api_upload_token" type="password" placeholder="Escribe una contraseña secreta..." autocomplete="off">
      <div class="grid2" style="margin-top:10px">
        <button class="btn primary" id="saveUploadToken">${icon("check", 17)} Guardar Token</button>
        ${wTok.source === "db" ? `<button class="btn danger" id="deleteUploadToken">Quitar Token</button>` : `<button class="btn" id="btnSettingsFitNotes">${icon("upload", 16)} Subir FitNotes CSV</button>`}
      </div>
      <input id="settingsFitNotesFile" type="file" accept=".csv,text/csv" class="hidden">
      ${wTok.source === "db" ? `<button class="btn block" style="margin-top:8px" id="btnSettingsFitNotes">${icon("upload", 16)} Importar FitNotes_Export.csv</button>` : ""}
      <details style="margin-top:10px"><summary>Cómo acceder por API desde el móvil o curl</summary>
        <div class="muted" style="padding:8px 0;font-size:.8rem">
          Con esta contraseña en la cabecera <code>X-Upload-Token</code> (o <code>Authorization: Bearer ...</code>) puedes acceder a toda la API desde el móvil aunque tengas PIN activo.<br><br>
          <b>Subir entrenamientos de FitNotes:</b><br>
          <code>curl -F "file=@FitNotes_Export.csv" -H "X-Upload-Token: TU_TOKEN" ${esc(location.origin)}/api/workouts/import</code><br><br>
          <b>En Render:</b> añade <code>UPLOAD_TOKEN</code> en <i>Environment</i> para que nunca se borre al reiniciar.
        </div>
      </details>
    </div>

    <h2>${icon("target", 15)} Mis objetivos diarios & Biometría</h2>
    <div class="card">
      <div class="note" style="margin-bottom:12px">
        ${icon("info", 18)}
        <div>
          <b>Tus cambios no alteran el pasado:</b> al guardar con una fecha de inicio, los días y PDFs anteriores a esa fecha conservan los objetivos, macros y TDEE que tenías entonces.
        </div>
      </div>
      <div class="grid2">
        <div><label style="margin-top:0">Kcal Objetivo</label><input id="g_kcal" inputmode="decimal" value="${g.kcal}"></div>
        <div><label style="margin-top:0">Proteína (g)</label><input id="g_protein" inputmode="decimal" value="${g.protein}"></div>
        <div><label>Hidratos (g)</label><input id="g_carbs" inputmode="decimal" value="${g.carbs}"></div>
        <div><label>Grasa (g)</label><input id="g_fat" inputmode="decimal" value="${g.fat}"></div>
      </div>
      <div class="grid2" style="margin-top:8px">
        <div><label style="margin-top:0">Aplicar desde fecha</label><input id="g_eff_date" type="date" value="${isoDate(new Date())}"></div>
        <div><label style="margin-top:0">Etiqueta / Fase (opcional)</label><input id="g_note" placeholder="Ej. Ajuste macros, Volumen..." value=""></div>
      </div>
      <h2 style="margin:16px 0 6px">${icon("gauge", 14)} Datos Biométricos</h2>
      <div class="grid3">
        <div><label style="margin-top:0">Gasto TDEE (kcal)</label><input id="p_tdee" inputmode="decimal" value="${p.tdee || 3000}"></div>
        <div><label style="margin-top:0">Peso actual (kg)</label><input id="p_weight" inputmode="decimal" value="${p.weight || lastW || 119}"></div>
        <div><label style="margin-top:0">Masa Magra LBM (kg)</label><input id="p_lbm" inputmode="decimal" value="${p.lbm || 85.5}"></div>
      </div>
      <div id="goalLivePreview" class="muted" style="font-size:.82rem;margin-top:10px;padding:8px 10px;border-radius:10px;background:var(--bg)"></div>
      <button class="btn primary block" style="margin-top:12px" id="saveGoals">${icon("check", 18)} Guardar objetivos y perfil</button>

      ${(s.goal_history && s.goal_history.length) ? `
      <h2 style="margin:18px 0 8px">${icon("chart", 14)} Historial de Objetivos, Macros y TDEE</h2>
      <div style="border-top:1px solid var(--line)">
        ${s.goal_history.map((ph, idx) => {
          const bal = ph.tdee - ph.kcal;
          const balStr = bal >= 0 ? `Déficit -${r0(bal)} kcal` : `Superávit +${r0(Math.abs(bal))} kcal`;
          return `<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line);gap:8px">
            <div class="grow">
              <div>
                <strong>Desde ${esc(ph.effective_date)}</strong>
                ${idx === 0 ? `<span class="combo-badge" style="margin-left:6px;background:var(--accent);color:var(--accent-ink)">Actual</span>` : ""}
                ${ph.note ? `<span class="muted" style="font-size:.8rem"> · ${esc(ph.note)}</span>` : ""}
              </div>
              <div class="muted" style="font-size:.8rem;margin-top:2px">
                <b>${r0(ph.kcal)} kcal</b> · ${r0(ph.protein)}g P / ${r0(ph.carbs)}g C / ${r0(ph.fat)}g G · TDEE ${r0(ph.tdee)} (${balStr})
              </div>
            </div>
            ${s.goal_history.length > 1 ? `<button type="button" class="icon-btn ghost del-phase" data-date="${esc(ph.effective_date)}" style="color:var(--danger);width:32px;height:32px" title="Eliminar esta fase">${icon("trash", 15)}</button>` : ""}
          </div>`;
        }).join("")}
      </div>` : ""}
    </div>

    <h2>${icon("calc", 15)} Calculadora de macros</h2>
    <div class="card"><p class="muted" style="margin-top:0">Calcula tus calorías con la fórmula Mifflin-St Jeor y reparte macros. Es una estimación: ajústala según tu progreso.</p>
      <label>Sexo</label><div class="seg" id="c_sex">${[["m", "Hombre"], ["f", "Mujer"]].map(([v, l]) => `<button data-v="${v}" class="${(p.sex || "m") === v ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="grid3"><div><label>Edad</label><input id="c_age" inputmode="numeric" value="${esc(p.age)}"></div><div><label>Altura (cm)</label><input id="c_height" inputmode="decimal" value="${esc(p.height)}"></div><div><label>Peso (kg)</label><input id="c_weight" inputmode="decimal" value="${esc(p.weight || lastW)}"></div></div>
      <label>Actividad</label><select id="c_activity">${ACTIVITY.map(([v, l]) => `<option value="${v}" ${(p.activity || "1.55") === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <label>Objetivo</label><select id="c_goal">${GOALS.map(([v, l]) => `<option value="${v}" ${(p.goal || "0") === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button class="btn block" style="margin-top:14px" id="calc">${icon("calc", 18)} Calcular</button><div id="calcRes"></div></div>

    <h2>${icon("phone", 15)} Usar en el móvil</h2>
    <div class="card">${conn.local_only ? `<div class="note">${icon("info", 18)}<div>La app está arrancada en modo <b>solo este PC</b>. Para usarla desde el móvil, ciérrala y arráncala sin <code>--local</code>.</div></div>` : conn.urls.length ? `
      <p style="margin-top:0">Con el móvil en la <b>misma wifi</b>, escanea el código o escribe la dirección en el navegador:</p>
      ${conn.qr ? `<div class="qr">${conn.qr}</div>` : ""}${conn.urls.map((u) => `<div class="url">${esc(u)}</div>`).join("")}
      ${conn.pin_set ? "" : `<div class="note">${icon("lock", 18)}<div>Ahora mismo cualquiera conectado a tu wifi podría abrirla. Pon un <b>PIN</b> aquí abajo.</div></div>`}
      <details><summary>No me abre en el móvil</summary><div class="muted" style="padding:6px 0">
        • PC y móvil deben estar en la misma wifi (no datos móviles, ni wifi de invitados).<br>
        • En Windows, al arrancar por primera vez pulsa <b>«Permitir acceso»</b> en el aviso del firewall (redes privadas).<br>
        • Si el PC está en suspensión, no responde.</div></details>
      <details><summary>Instalarla como app en el móvil</summary><div class="muted" style="padding:6px 0">
        • <b>Android (Chrome):</b> menú ⋮ → «Añadir a pantalla de inicio».<br>
        • <b>iPhone (Safari):</b> Compartir → «Añadir a pantalla de inicio».<br>
        • La instalación completa como PWA (sin barra del navegador, escáner con cámara y uso offline) requiere <b>https</b>. Con <i>Tailscale</i> o <i>Cloudflare Tunnel</i> lo consigues y además la usas fuera de casa (mira el README).</div></details>`
      : `<div class="note">${icon("info", 18)}<div>No he detectado una red local. Conecta el PC a una wifi/cable.</div></div>`}
      ${isLocalhost ? "" : `<p class="muted">Estás conectado desde ${esc(location.host)}.</p>`}</div>

    <h2>${icon("lock", 15)} Seguridad y Contraseña</h2>
    <div class="card">
      <div class="row between" style="margin-bottom:8px">
        <span class="muted">Protección de acceso</span>
        <span class="badge-status ${auth.pin_set ? "active" : "inactive"}">
          ${auth.source === "env" ? "● Activa (variable APP_PASSWORD)" : auth.pin_set ? "● Activa (guardada en app)" : "○ Sin contraseña"}
        </span>
      </div>
      ${auth.source === "env" ? `
        <p class="muted" style="margin-top:0">La app está protegida por la variable <code>APP_PASSWORD</code> configurada en el servidor (Render / <code>.env</code>). Tu sesión se mantiene iniciada durante 1 año en este dispositivo aunque Render se reinicie.</p>
        <button class="btn danger block" id="btnLogout" style="margin-top:10px">${icon("logout", 17)} Cerrar sesión en este dispositivo</button>
      ` : `
        <p class="muted" style="margin-top:0">${auth.pin_set ? "Contraseña activa: cada dispositivo la pedirá una sola vez y mantendrá la sesión abierta." : "Sin contraseña. Activa una aquí (o pon <code>APP_PASSWORD</code> en Render para que nunca se borre al reiniciar)."}</p>
        ${auth.pin_set ? `<label>Contraseña / PIN actual</label><input id="pin_cur" type="password" autocomplete="current-password">` : ""}
        <label>${auth.pin_set ? "Nueva contraseña o PIN" : "Contraseña o PIN (mínimo 4 caracteres)"}</label><input id="pin_new" type="password" autocomplete="new-password">
        <div class="grid2" style="margin-top:12px">
          <button class="btn primary" id="pinSave">${icon("lock", 17)} ${auth.pin_set ? "Cambiar" : "Activar"}</button>
          ${auth.pin_set ? `<button class="btn danger" id="pinOff">Quitar contraseña</button>` : `<button class="btn" id="btnLogout" style="display:none"></button>`}
        </div>
        ${auth.pin_set ? `<button class="btn block" id="btnLogout" style="margin-top:8px">${icon("logout", 17)} Cerrar sesión en este dispositivo</button>` : ""}
      `}
      <div class="note" style="margin-top:12px">
        ${icon("info", 18)}
        <div>
          <b>Recomendado en Render:</b> ve a Render → <i>Environment</i> y añade la variable <code>APP_PASSWORD</code> con tu contraseña. Así nunca se perderá al reiniciarse el servidor y no tendrás que volver a iniciar sesión.
        </div>
      </div>
    </div>

    <h2>${icon("download", 15)} Copia de seguridad & Exportar</h2>
    <div class="card"><p class="muted" style="margin-top:0">Exporta tu informe nutricional en PDF, descarga tus copias en JSON o historial en CSV para Excel.</p>
      <div class="grid2" style="margin-bottom:8px">
        <a class="btn primary" href="/report?date=${state.date}" target="_blank">${icon("eye", 17)} Ver Informe del Día</a>
        <a class="btn" href="/api/export/pdf?mode=meals&days=1&date=${state.date}" download="informe_dia_${state.date}.pdf">${icon("download", 17)} Descargar PDF del Día</a>
      </div>
      <div class="grid2"><a class="btn" href="/api/export" download>${icon("download", 17)} Copia (.json)</a><a class="btn" href="/api/export.csv" download>${icon("download", 17)} Historial (.csv)</a></div>
      <button class="btn block" style="margin-top:8px" id="restore">${icon("upload", 17)} Restaurar copia…</button><input id="restoreFile" type="file" accept=".json,application/json" class="hidden"></div>

    <p class="muted" style="text-align:center;margin-top:24px">Macros · tus datos viven en tu PC · <a style="color:var(--accent)" href="https://github.com/ivangarmir18/Calculadora_Macros" target="_blank" rel="noopener">GitHub</a></p>`;

  $$("#themeSeg button").forEach((b) => b.onclick = () => setTheme(b.dataset.t));
  $$("#c_sex button").forEach((b) => b.onclick = () => { $$("#c_sex button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); });
  const updateGoalPreview = () => {
    const gk = toNum($("#g_kcal").value), gp = toNum($("#g_protein").value), gc = toNum($("#g_carbs").value), gf = toNum($("#g_fat").value);
    const td = toNum($("#p_tdee").value || 3000);
    const macroKcal = r0(gp * 4 + gc * 4 + gf * 9);
    const bal = td - gk;
    const balTxt = bal >= 0 ? `<b style="color:var(--accent)">Déficit planificado: -${r0(bal)} kcal/día</b>` : `<b style="color:var(--c)">Superávit (Volumen): +${r0(Math.abs(bal))} kcal/día</b>`;
    $("#goalLivePreview").innerHTML = `Suma de macros: <b>${macroKcal} kcal</b> (objetivo: ${r0(gk)} kcal) · ${balTxt}`;
  };
  ["#g_kcal", "#g_protein", "#g_carbs", "#g_fat", "#p_tdee"].forEach((sel) => $(sel)?.addEventListener("input", updateGoalPreview));
  updateGoalPreview();

  $("#saveGoals").onclick = async () => {
    const goals = Object.fromEntries(["kcal", "protein", "carbs", "fat"].map((k) => [k, toNum($("#g_" + k).value)]));
    const profile = {
      ...(p || {}),
      tdee: toNum($("#p_tdee")?.value || 3000),
      weight: toNum($("#p_weight")?.value || 119),
      lbm: toNum($("#p_lbm")?.value || 85.5),
    };
    const effective_date = $("#g_eff_date")?.value || isoDate(new Date());
    const note = ($("#g_note")?.value || "").trim();
    await api("PUT", "/api/settings", { goals, profile, effective_date, note });
    toast(`Objetivos guardados desde el ${effective_date}`, true);
    renderSettings();
  };
  $$(".del-phase").forEach((btn) => {
    btn.onclick = async () => {
      const dt = btn.dataset.date;
      if (!confirm(`¿Eliminar la fase de objetivos del ${dt}?`)) return;
      await api("DELETE", `/api/goals/history/${dt}`);
      toast("Fase eliminada");
      renderSettings();
    };
  });
  $("#saveGhToken")?.addEventListener("click", async () => {
    const t = $("#gh_token").value.trim();
    if (!t) return toast("Pega un token de GitHub válido");
    localStorage.setItem("saved_gh_token", t);
    await api("POST", "/api/github/token", { token: t });
    toast("Token de GitHub guardado y sincronizando...", true);
    checkCloudSync();
    setTimeout(renderSettings, 1200);
  });
  $("#deleteGhToken")?.addEventListener("click", async () => {
    localStorage.removeItem("saved_gh_token");
    await api("POST", "/api/github/token", { token: "" });
    toast("Token eliminado", true);
    checkCloudSync();
    renderSettings();
  });
  const doSync = async (mode, label) => {
    toast(label + "...");
    const r = await api("POST", "/api/github/sync", { mode });
    if (r.ok) {
      toast(r.pushed ? "DB subida a GitHub" : r.pulled ? "DB actualizada desde GitHub" : "Ya estaba al día", true);
    } else {
      toast(r.error || "No se pudo sincronizar");
    }
    renderSettings();
  };
  $("#syncGhNow")?.addEventListener("click", () => doSync("auto", "Sincronizando con GitHub"));
  $("#pushGhNow")?.addEventListener("click", () => doSync("push", "Subiendo DB a GitHub"));
  $("#pullGhNow")?.addEventListener("click", () => doSync("pull", "Descargando DB de GitHub"));
  $("#saveAiKey").onclick = async () => {
    const k = $("#gemini_key").value.trim();
    if (!k) return toast("Introduce una clave válida");
    await api("POST", "/api/ai/key", { key: k });
    toast("Clave de Gemini guardada", true);
    renderSettings();
  };
  $("#deleteAiKey")?.addEventListener("click", async () => {
    await api("POST", "/api/ai/key", { key: "" });
    toast("Clave eliminada", true);
    renderSettings();
  });
  $("#saveAiModel")?.addEventListener("click", async () => {
    const m = $("#gemini_model")?.value;
    if (m) {
      await api("POST", "/api/ai/model", { model: m });
      toast("Modelo preferido: " + m, true);
      renderSettings();
    }
  });
  $("#saveUploadToken")?.addEventListener("click", async () => {
    const t = $("#api_upload_token").value.trim();
    if (!t) return toast("Introduce una contraseña válida");
    await api("POST", "/api/workouts/token", { token: t });
    toast("Contraseña API guardada", true);
    renderSettings();
  });
  $("#deleteUploadToken")?.addEventListener("click", async () => {
    await api("POST", "/api/workouts/token", { token: "" });
    toast("Contraseña API eliminada", true);
    renderSettings();
  });
  $("#btnSettingsFitNotes")?.addEventListener("click", () => $("#settingsFitNotesFile").click());
  $("#settingsFitNotesFile")?.addEventListener("change", (e) => {
    if (e.target.files[0]) importFitNotes(e.target.files[0]);
  });
  $("#calc").onclick = () => {
    const sex = $("#c_sex .on").dataset.v, age = toNum($("#c_age").value), h = toNum($("#c_height").value), w = toNum($("#c_weight").value);
    if (!age || !h || !w) return toast("Rellena edad, altura y peso");
    const act = toNum($("#c_activity").value), adj = toNum($("#c_goal").value);
    const bmr = 10 * w + 6.25 * h - 5 * age + (sex === "m" ? 5 : -161);
    const kcal = Math.round(bmr * act * (1 + adj) / 10) * 10;
    const protein = Math.round(w * (adj < 0 ? 2.2 : 1.8)), fat = Math.round(kcal * 0.25 / 9);
    const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    $("#calcRes").innerHTML = `<div class="result"><div class="muted">Metabolismo basal ${r0(bmr)} kcal · mantenimiento ${r0(bmr * act)} kcal</div>
      <div class="big" style="margin:6px 0;color:var(--kcal)">${kcal} <span class="muted">kcal/día</span></div>
      <div class="macros"><b class="mp">Proteína ${protein} g</b> · <b class="mc">Hidratos ${carbs} g</b> · <b class="mf">Grasa ${fat} g</b></div>
      <button class="btn primary block" style="margin-top:12px" id="useCalc">${icon("check", 18)} Usar como mis objetivos</button></div>`;
    $("#useCalc").onclick = async () => {
      await api("PUT", "/api/settings", { goals: { kcal, protein, carbs, fat }, profile: { sex, age, height: h, weight: w, activity: act, goal: adj } });
      toast("Objetivos actualizados", true); renderSettings();
    };
  };
  $("#pinSave")?.addEventListener("click", async () => {
    const r = await api("POST", "/api/auth/pin", { pin: $("#pin_new").value, current: $("#pin_cur")?.value || "" });
    try {
      if (r.pin_set && r.token) localStorage.setItem("macros_session", r.token);
      else if (!r.pin_set) localStorage.removeItem("macros_session");
    } catch {}
    toast(r.pin_set ? "Contraseña activada" : "Contraseña quitada", true); renderSettings();
  });
  $("#pinOff")?.addEventListener("click", async () => {
    await api("POST", "/api/auth/pin", { pin: "", current: $("#pin_cur").value });
    try { localStorage.removeItem("macros_session"); } catch {}
    toast("Contraseña quitada", true); renderSettings();
  });
  $("#btnLogout")?.addEventListener("click", async () => {
    await api("POST", "/api/auth/logout");
    try { localStorage.removeItem("macros_session"); } catch {}
    toast("Sesión cerrada");
    renderLogin();
  });
  $("#restore").onclick = () => $("#restoreFile").click();
  $("#restoreFile").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (!confirm("Restaurar REEMPLAZA todos los datos actuales por los de la copia. ¿Continuar?")) return;
    const fd = new FormData(); fd.append("file", file);
    await api("POST", "/api/import", fd); toast("Copia restaurada", true); renderSettings();
  };
}

// ======================================================================== LOGIN
function renderLogin() {
  document.body.classList.add("locked");
  $("#view").innerHTML = `<div class="login"><div class="logo">${icon("lock", 44)}</div><h1>Macros</h1><p class="muted">Introduce tu contraseña o PIN</p>
    <input id="lp" type="password" autocomplete="current-password" placeholder="Contraseña" style="text-align:center;font-size:1.15rem;margin:14px 0" autofocus>
    <button class="btn primary block" id="lg">Entrar y recordar sesión</button></div>`;
  const go_ = async () => {
    try {
      const r = await api("POST", "/api/auth/login", { pin: $("#lp").value });
      try { if (r.token) localStorage.setItem("macros_session", r.token); } catch {}
      applyLayoutMode();
      buildNav();
      checkCloudSync();
      render();
    } catch {
      $("#lp").value = "";
      $("#lp").focus();
    }
  };
  $("#lg").onclick = go_; $("#lp").addEventListener("keydown", (e) => { if (e.key === "Enter") go_(); }); $("#lp").focus();
}

// ======================================================================== ARRANQUE

// Comprobación y auto-reconexión automática de sincronización con la nube
async function checkCloudSync() {
  try {
    const gh = await api("GET", "/api/github/status");
    const savedToken = localStorage.getItem("saved_gh_token");
    if (!gh.configured && savedToken) {
      const res = await api("POST", "/api/github/token", { token: savedToken });
      if (res.ok) {
        console.log("Token de GitHub re-sincronizado automáticamente desde el navegador.");
      }
    }
    updateCloudStatusBadge(gh.configured || !!savedToken, gh.last_error);
  } catch {}
}

function updateCloudStatusBadge(isConfigured, lastError) {
  let badge = $("#cloudStatusBadge");
  if (!badge) {
    const header = $("header .datebar") || $("header");
    if (header) {
      badge = document.createElement("div");
      badge.id = "cloudStatusBadge";
      badge.style.cursor = "pointer";
      badge.onclick = () => go("settings");
      header.appendChild(badge);
    }
  }
  if (!badge) return;
  if (isConfigured && !lastError) {
    badge.innerHTML = `<span style="font-size:0.75rem;padding:3px 8px;border-radius:12px;background:rgba(16,185,129,0.15);color:var(--accent);font-weight:600;display:inline-flex;align-items:center;gap:4px">● Nube conectada</span>`;
    badge.title = "Guardado automático activo en GitHub";
  } else {
    badge.innerHTML = `<span style="font-size:0.75rem;padding:3px 8px;border-radius:12px;background:rgba(239,68,68,0.2);color:var(--danger);font-weight:700;display:inline-flex;align-items:center;gap:4px">⚠️ Sin conectar a GitHub (Ajustes)</span>`;
    badge.title = "Los cambios solo se guardan en la memoria temporal de Render si no configuras el Token de GitHub en Ajustes o en el Dashboard de Render.";
  }
}

(async function boot() {
  // Limpieza defensiva de caches locales antiguas para evitar divergencias entre dispositivos
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("journal_day:") || k === "journal_weights")) {
        localStorage.removeItem(k);
      }
    }
  } catch {}

  applyLayoutMode();
  buildNav();
  if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
  try { const a = await api("GET", "/api/auth/status"); if (a.pin_set && !a.authed) return renderLogin(); } catch { return; }
  checkCloudSync();
  render();
})();
