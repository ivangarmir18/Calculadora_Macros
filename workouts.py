"""Importador y analizador de entrenamientos desde FitNotes (CSV).

Incluye:
- Reparación automática de codificación UTF-8 leída como Latin-1 (mojibake tipo `JalÃ³n` -> `Jalón`).
- Cálculo de peso efectivo en ejercicios asistidos (Dominadas/Fondos asistidos):
  peso_corporal_fecha - peso_asistencia (inversamente proporcional al contrapeso).
- Dropsets (series con peso > 0 y Reps = 0):
  media de 6-8 reps = 7 reps al 100% + 7 reps al 75% (-25%) + 7 reps al 50% (-50%) = 15.75 * W (21 reps).
- Volumen relativo (base 100% = media histórica por ejercicio) y comparativa vs sesión anterior.
"""
import csv
import io
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timedelta


def fix_text(s: str) -> str:
    """Corrige texto UTF-8 que fue decodificado erróneamente como Latin-1 (ej. 'JalÃ³n' -> 'Jalón')."""
    if not s:
        return ""
    s = str(s)
    for _ in range(2):
        try:
            t = s.encode("latin-1").decode("utf-8")
        except Exception:
            break
        if t == s:
            break
        s = t
    return s.strip()


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return "".join(c for c in s if not unicodedata.combining(c))


def is_assisted_exercise(name: str) -> bool:
    """Detecta dominadas/fondos asistidos donde el peso indicado es el contrapeso de ayuda."""
    n = _norm(name)
    return "asistid" in n or "assisted" in n


def _to_float(val, default=0.0) -> float:
    if val is None or val == "":
        return default
    try:
        return float(str(val).strip().replace(",", "."))
    except ValueError:
        return default


def _to_int(val, default=0) -> int:
    if val is None or val == "":
        return default
    try:
        return int(round(float(str(val).strip().replace(",", "."))))
    except ValueError:
        return default


def _decode_csv_bytes(raw_bytes: bytes) -> str:
    try:
        return raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw_bytes.decode("latin-1", errors="replace")


def parse_fitnotes_csv(raw_bytes: bytes) -> list[dict]:
    """Parsea un archivo CSV exportado desde FitNotes y devuelve filas normalizadas."""
    text = _decode_csv_bytes(raw_bytes)
    if not text.strip():
        return []

    first_line = text.splitlines()[0] if text.splitlines() else ""
    delimiter = ";" if first_line.count(";") > first_line.count(",") else ","

    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    parsed = []
    for row in reader:
        if not row:
            continue
        clean_row = {str(k).strip().lstrip("\ufeff"): v for k, v in row.items() if k is not None}
        day = (clean_row.get("Date") or "").strip()
        exercise = fix_text(clean_row.get("Exercise") or "")
        if not day or not exercise:
            continue
        try:
            datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            continue

        category = fix_text(clean_row.get("Category") or "")
        weight = _to_float(clean_row.get("Weight"), 0.0)
        weight_unit = (clean_row.get("Weight Unit") or "kg").strip() or "kg"
        reps = _to_int(clean_row.get("Reps"), 0)
        distance = _to_float(clean_row.get("Distance"), 0.0)
        distance_unit = fix_text(clean_row.get("Distance Unit") or "")
        time_str = (clean_row.get("Time") or "").strip()

        parsed.append({
            "date": day,
            "exercise": exercise,
            "category": category,
            "weight": weight,
            "weight_unit": weight_unit,
            "reps": reps,
            "distance": distance,
            "distance_unit": distance_unit,
            "time": time_str,
        })
    return parsed


def import_fitnotes_csv(conn, raw_bytes: bytes) -> dict:
    """Importa un CSV de FitNotes reemplazando únicamente las fechas incluidas (sin duplicar)."""
    rows = parse_fitnotes_csv(raw_bytes)
    if not rows:
        return {"imported": 0, "days": 0, "first_date": None, "last_date": None}

    dates = sorted({r["date"] for r in rows})
    for d in dates:
        conn.execute("DELETE FROM workouts WHERE date = ?", (d,))

    conn.executemany(
        "INSERT INTO workouts "
        "(date, exercise, category, weight, weight_unit, reps, distance, distance_unit, time) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                r["date"], r["exercise"], r["category"], r["weight"],
                r["weight_unit"], r["reps"], r["distance"], r["distance_unit"], r["time"]
            )
            for r in rows
        ],
    )

    return {
        "imported": len(rows),
        "days": len(dates),
        "first_date": dates[0],
        "last_date": dates[-1],
    }


def _build_bodyweight_getter(conn):
    """Devuelve una función get_bw(date_str) usando la tabla `weights` o `profile_weight`."""
    if conn is None:
        return lambda _d: 119.0
    w_rows = conn.execute("SELECT date, kg FROM weights ORDER BY date ASC").fetchall()
    w_list = [(r["date"], float(r["kg"])) for r in w_rows]
    prof = conn.execute("SELECT value FROM settings WHERE key='profile_weight'").fetchone()
    default_bw = float(prof["value"]) if prof and prof["value"] else (w_list[-1][1] if w_list else 119.0)

    def get_bw(day_str: str) -> float:
        if not w_list:
            return default_bw
        best = None
        for wd, kg in w_list:
            if wd <= day_str:
                best = kg
            else:
                break
        return best if best is not None else w_list[0][1]

    return get_bw


def _compute_set_metrics(r: dict, bw: float) -> dict:
    """Calcula peso efectivo (asistidas), dropset (reps==0) y volumen efectivo de una serie."""
    raw_w = float(r.get("weight") or 0.0)
    unit = (r.get("weight_unit") or "kg").strip() or "kg"
    raw_w_kg = raw_w * 0.45359237 if unit.lower() in ("lb", "lbs") else raw_w
    reps = int(r.get("reps") or 0)

    assisted = is_assisted_exercise(r.get("exercise") or "")
    eff_w = max(0.0, round(bw - raw_w_kg, 1)) if assisted else round(raw_w_kg, 1)

    # Serie con peso > 0 y reps == 0 -> Dropset: 7 reps @100% + 7 @75% + 7 @50% = 15.75 * W (21 reps)
    is_dropset = (eff_w > 0 and reps == 0)
    if is_dropset:
        eff_reps = 21
        vol = eff_w * 15.75
        est_1rm = eff_w * (1.0 + 7.0 / 30.0)
    elif eff_w > 0 and reps > 0:
        eff_reps = reps
        vol = eff_w * reps
        est_1rm = eff_w if reps == 1 else eff_w * (1.0 + reps / 30.0)
    else:
        eff_reps = reps
        vol = 0.0
        est_1rm = 0.0

    return {
        "id": r.get("id"),
        "raw_weight": round(raw_w, 1),
        "weight": eff_w,
        "weight_unit": "kg" if assisted else unit,
        "is_assisted": assisted,
        "bodyweight": round(bw, 1) if assisted else None,
        "reps": reps,
        "effective_reps": eff_reps,
        "is_dropset": is_dropset,
        "distance": float(r.get("distance") or 0.0),
        "distance_unit": r.get("distance_unit") or "",
        "time": r.get("time") or "",
        "volume": round(vol, 1),
        "est_1rm": round(est_1rm, 1),
    }


def _build_exercise_baselines(conn, bw_getter):
    """Calcula la media histórica de volumen efectivo por sesión para cada ejercicio (base 100%)."""
    if conn is None:
        return {}, {}
    all_rows = conn.execute(
        "SELECT id, date, exercise, category, weight, weight_unit, reps, distance, distance_unit, time "
        "FROM workouts ORDER BY date ASC, id ASC"
    ).fetchall()

    ex_session_vols = defaultdict(lambda: defaultdict(float))
    ex_session_1rms = defaultdict(lambda: defaultdict(float))
    for r in all_rows:
        rd = dict(r)
        m = _compute_set_metrics(rd, bw_getter(rd["date"]))
        if m["volume"] > 0:
            ex_session_vols[rd["exercise"]][rd["date"]] += m["volume"]
        if m["est_1rm"] > ex_session_1rms[rd["exercise"]][rd["date"]]:
            ex_session_1rms[rd["exercise"]][rd["date"]] = m["est_1rm"]

    avg_vol = {}
    for ex, by_d in ex_session_vols.items():
        vals = [v for v in by_d.values() if v > 0]
        if vals:
            avg_vol[ex] = sum(vals) / len(vals)

    return avg_vol, ex_session_vols


def summarize_day_workouts(rows_list: list[dict], conn=None, day: str | None = None) -> dict:
    """Agrupa las series de un día por ejercicio con peso efectivo, dropsets y comparativa relativa."""
    bw_getter = _build_bodyweight_getter(conn)
    avg_vol_map, ex_session_vols = _build_exercise_baselines(conn, bw_getter)

    groups: dict[str, dict] = {}
    total_volume = 0.0
    total_reps = 0

    for r in rows_list:
        ex = r["exercise"]
        d_str = day or r.get("date") or date.today().isoformat()
        bw = bw_getter(d_str)
        m = _compute_set_metrics(r, bw)

        if ex not in groups:
            groups[ex] = {
                "exercise": ex,
                "category": r.get("category") or "",
                "is_assisted": m["is_assisted"],
                "bodyweight": m["bodyweight"],
                "sets": [],
                "total_volume": 0.0,
                "total_reps": 0,
                "best_set": None,
                "max_weight": 0.0,
                "best_1rm": 0.0,
            }
        g = groups[ex]
        g["sets"].append(m)
        g["total_volume"] += m["volume"]
        g["total_reps"] += m["effective_reps"]
        if m["weight"] > g["max_weight"]:
            g["max_weight"] = m["weight"]
        if m["est_1rm"] > g["best_1rm"]:
            g["best_1rm"] = m["est_1rm"]

        cur_best = g["best_set"]
        if cur_best is None or (m["est_1rm"], m["volume"], m["weight"], m["effective_reps"]) > (
            cur_best["est_1rm"], cur_best["volume"], cur_best["weight"], cur_best["effective_reps"]
        ):
            g["best_set"] = m

        total_volume += m["volume"]
        total_reps += m["effective_reps"]

    exercises = []
    rel_scores = []
    for g in groups.values():
        g["total_volume"] = round(g["total_volume"], 1)
        g["best_1rm"] = round(g["best_1rm"], 1)
        g["sets_count"] = len(g["sets"])

        ex = g["exercise"]
        base = avg_vol_map.get(ex)
        if base and base > 0 and g["total_volume"] > 0:
            rel_idx = round((g["total_volume"] / base) * 100.0, 1)
            g["relative_index"] = rel_idx
            rel_scores.append(rel_idx)
        else:
            g["relative_index"] = None

        # Comparativa vs sesión inmediatamente anterior de ese mismo ejercicio
        prev_diff_pct = None
        if ex in ex_session_vols and day:
            prev_dates = sorted(d for d in ex_session_vols[ex].keys() if d < day)
            if prev_dates:
                prev_v = ex_session_vols[ex][prev_dates[-1]]
                if prev_v > 0 and g["total_volume"] > 0:
                    prev_diff_pct = round(((g["total_volume"] - prev_v) / prev_v) * 100.0, 1)
        g["prev_diff_pct"] = prev_diff_pct

        exercises.append(g)

    session_rel = round(sum(rel_scores) / len(rel_scores), 1) if rel_scores else None

    return {
        "exercises": exercises,
        "summary": {
            "total_exercises": len(exercises),
            "total_sets": len(rows_list),
            "total_reps": total_reps,
            "total_volume": round(total_volume, 1),
            "relative_index": session_rel,
        },
    }


def get_workouts_by_day_summary(conn, start_date: str, end_date: str) -> dict[str, dict]:
    """Devuelve resumen compacto de entrenamientos por día para informes PDF."""
    bw_getter = _build_bodyweight_getter(conn)
    avg_vol_map, _ = _build_exercise_baselines(conn, bw_getter)

    rows = conn.execute(
        "SELECT id, date, exercise, category, weight, weight_unit, reps, distance, distance_unit, time "
        "FROM workouts WHERE date >= ? AND date <= ? ORDER BY date ASC, id ASC",
        (start_date, end_date),
    ).fetchall()

    by_day_rows = defaultdict(list)
    for r in rows:
        by_day_rows[r["date"]].append(dict(r))

    out = {}
    for d_str, rlist in by_day_rows.items():
        # Calculamos sin re-consultar baselines cada vez
        groups = defaultdict(lambda: {"vol": 0.0, "sets": [], "best": None, "cat": ""})
        for r in rlist:
            m = _compute_set_metrics(r, bw_getter(d_str))
            g = groups[r["exercise"]]
            g["vol"] += m["volume"]
            g["cat"] = r.get("category") or g["cat"]
            g["sets"].append(m)
            if g["best"] is None or (m["est_1rm"], m["volume"]) > (g["best"]["est_1rm"], g["best"]["volume"]):
                g["best"] = m

        rel_vals = []
        exercises_compact = []
        for ex_name, g in groups.items():
            base = avg_vol_map.get(ex_name)
            rel = round((g["vol"] / base) * 100.0, 1) if (base and base > 0 and g["vol"] > 0) else None
            if rel is not None:
                rel_vals.append(rel)
            exercises_compact.append({
                "exercise": ex_name,
                "category": g["cat"],
                "sets_count": len(g["sets"]),
                "best_set": g["best"],
                "relative_index": rel,
            })

        out[d_str] = {
            "exercises_count": len(groups),
            "sets_count": len(rlist),
            "relative_index": round(sum(rel_vals) / len(rel_vals), 1) if rel_vals else None,
            "exercises": exercises_compact,
        }
    return out


def get_workouts_stats(conn, days: int = 90, exercise: str = "", ref_date: str | None = None) -> dict:
    """Calcula estadísticas globales, índice de volumen relativo por sesión y progresión por ejercicio."""
    ref_dt = datetime.strptime(ref_date or date.today().isoformat(), "%Y-%m-%d").date()
    start_dt = (ref_dt - timedelta(days=days - 1)).isoformat()
    end_dt = ref_dt.isoformat()

    tot_row = conn.execute(
        "SELECT COUNT(*) as total_sets, COUNT(DISTINCT date) as total_days, "
        "COUNT(DISTINCT exercise) as total_exercises, "
        "MIN(date) as first_date, MAX(date) as last_date "
        "FROM workouts"
    ).fetchone()

    all_rows = [
        dict(r) for r in conn.execute(
            "SELECT id, date, exercise, category, weight, weight_unit, reps, distance, distance_unit, time "
            "FROM workouts ORDER BY date ASC, id ASC"
        ).fetchall()
    ]

    bw_getter = _build_bodyweight_getter(conn)

    # 1) Calcular métricas por día y ejercicio usando peso efectivo y dropsets
    ex_day_vol = defaultdict(lambda: defaultdict(float))
    by_day = defaultdict(lambda: {"date": "", "volume": 0.0, "sets": 0, "exercises": set(), "categories": set()})
    ex_counts = defaultdict(int)
    ex_last_date = {}

    enriched_rows = []
    for r in all_rows:
        m = _compute_set_metrics(r, bw_getter(r["date"]))
        enriched_rows.append((r, m))
        ex = r["exercise"]
        d = r["date"]
        ex_counts[ex] += 1
        ex_last_date[ex] = d
        if m["volume"] > 0:
            ex_day_vol[ex][d] += m["volume"]

    # Media histórica de volumen efectivo por ejercicio (para volumen relativo base 100%)
    ex_baseline = {}
    for ex, by_d in ex_day_vol.items():
        vals = [v for v in by_d.values() if v > 0]
        if vals:
            ex_baseline[ex] = sum(vals) / len(vals)

    for r, m in enriched_rows:
        d = r["date"]
        if start_dt <= d <= end_dt:
            entry = by_day[d]
            entry["date"] = d
            entry["volume"] += m["volume"]
            entry["sets"] += 1
            entry["exercises"].add(r["exercise"])
            if r.get("category"):
                entry["categories"].add(r["category"])

    daily_sessions = []
    rel_list = []
    for d in sorted(by_day.keys(), reverse=True):
        item = by_day[d]
        rels = []
        for ex in item["exercises"]:
            base = ex_baseline.get(ex)
            v = ex_day_vol[ex].get(d, 0.0)
            if base and base > 0 and v > 0:
                rels.append((v / base) * 100.0)
        rel_idx = round(sum(rels) / len(rels), 1) if rels else 100.0
        rel_list.append(rel_idx)
        daily_sessions.append({
            "date": d,
            "volume": round(item["volume"], 1),
            "relative_index": rel_idx,
            "sets": item["sets"],
            "exercises_count": len(item["exercises"]),
            "categories": sorted(item["categories"]),
        })

    avg_rel_period = round(sum(rel_list) / len(rel_list), 1) if rel_list else 100.0

    exercises_list = [
        {"name": name, "sets": cnt, "last_date": ex_last_date.get(name, ""), "is_assisted": is_assisted_exercise(name)}
        for name, cnt in sorted(ex_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    selected_ex = exercise.strip() if exercise and exercise.strip() in ex_counts else (
        exercises_list[0]["name"] if exercises_list else ""
    )

    progression = []
    if selected_ex:
        by_ex_day = defaultdict(list)
        for r, m in enriched_rows:
            if r["exercise"] == selected_ex:
                by_ex_day[r["date"]].append(m)

        base_ex = ex_baseline.get(selected_ex)
        for d in sorted(by_ex_day.keys()):
            sets_day = by_ex_day[d]
            max_w = max(s["weight"] for s in sets_day)
            best_1rm = max(s["est_1rm"] for s in sets_day)
            vol = sum(s["volume"] for s in sets_day)
            rel_ex = round((vol / base_ex) * 100.0, 1) if (base_ex and base_ex > 0 and vol > 0) else None
            progression.append({
                "date": d,
                "max_weight": round(max_w, 1),
                "est_1rm": round(best_1rm, 1),
                "volume": round(vol, 1),
                "relative_index": rel_ex,
                "sets": len(sets_day),
            })

    return {
        "global": {
            "total_sets": tot_row["total_sets"] or 0,
            "total_days": tot_row["total_days"] or 0,
            "total_exercises": tot_row["total_exercises"] or 0,
            "avg_relative_index": avg_rel_period,
            "first_date": tot_row["first_date"],
            "last_date": tot_row["last_date"],
        },
        "days": days,
        "sessions": daily_sessions,
        "exercises": exercises_list,
        "selected_exercise": selected_ex,
        "is_assisted_selected": is_assisted_exercise(selected_ex),
        "progression": progression[-40:],
    }
