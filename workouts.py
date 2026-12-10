"""Importador y analizador de entrenamientos desde FitNotes (CSV).

Incluye:
- Reparación automática de codificación UTF-8 leída como Latin-1 (mojibake tipo `JalÃ³n` -> `Jalón`).
- Parseo tolerante de series de fuerza (peso + reps), peso corporal (reps/peso=0) y cardio (distancia/tiempo).
- Agrupación por ejercicio, cálculo de mejor serie, volumen total (kg * reps) y progresión (1RM estimado).
"""
import csv
import io
from collections import defaultdict
from datetime import date, datetime, timedelta


def fix_text(s: str) -> str:
    """Corrige texto UTF-8 que fue decodificado erróamente como Latin-1 (ej. 'JalÃ³n' -> 'Jalón')."""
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
    """Decodifica los bytes del CSV a texto UTF-8 limpio."""
    try:
        return raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw_bytes.decode("latin-1", errors="replace")


def parse_fitnotes_csv(raw_bytes: bytes) -> list[dict]:
    """Parsea un archivo CSV exportado desde FitNotes y devuelve filas normalizadas."""
    text = _decode_csv_bytes(raw_bytes)
    if not text.strip():
        return []

    # Detectar delimitador (FitNotes usa ',', pero algunos Excel guardan ';')
    first_line = text.splitlines()[0] if text.splitlines() else ""
    delimiter = ";" if first_line.count(";") > first_line.count(",") else ","

    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    parsed = []
    for row in reader:
        if not row:
            continue
        # Normalizar claves por si hay espacios o BOM residual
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


def _set_volume_kg(s: dict) -> float:
    w = float(s.get("weight") or 0)
    r = int(s.get("reps") or 0)
    if w <= 0 or r <= 0:
        return 0.0
    unit = (s.get("weight_unit") or "kg").lower()
    if unit in ("lb", "lbs"):
        w = w * 0.45359237
    return w * r


def summarize_day_workouts(rows_list: list[dict]) -> dict:
    """Agrupa las series de un día por ejercicio y calcula mejor serie y volumen total."""
    groups: dict[str, dict] = {}
    total_volume = 0.0
    total_reps = 0

    for r in rows_list:
        ex = r["exercise"]
        if ex not in groups:
            groups[ex] = {
                "exercise": ex,
                "category": r.get("category") or "",
                "sets": [],
                "total_volume": 0.0,
                "total_reps": 0,
                "best_set": None,
                "max_weight": 0.0,
            }
        g = groups[ex]
        vol = _set_volume_kg(r)
        reps = int(r.get("reps") or 0)
        weight = float(r.get("weight") or 0.0)
        s_obj = {
            "id": r.get("id"),
            "weight": weight,
            "weight_unit": r.get("weight_unit") or "kg",
            "reps": reps,
            "distance": float(r.get("distance") or 0.0),
            "distance_unit": r.get("distance_unit") or "",
            "time": r.get("time") or "",
            "volume": round(vol, 1),
        }
        g["sets"].append(s_obj)
        g["total_volume"] += vol
        g["total_reps"] += reps
        if weight > g["max_weight"]:
            g["max_weight"] = weight

        cur_best = g["best_set"]
        if cur_best is None or (vol, weight, reps) > (cur_best["volume"], cur_best["weight"], cur_best["reps"]):
            g["best_set"] = s_obj

        total_volume += vol
        total_reps += reps

    exercises = []
    for g in groups.values():
        g["total_volume"] = round(g["total_volume"], 1)
        g["sets_count"] = len(g["sets"])
        exercises.append(g)

    return {
        "exercises": exercises,
        "summary": {
            "total_exercises": len(exercises),
            "total_sets": len(rows_list),
            "total_reps": total_reps,
            "total_volume": round(total_volume, 1),
        },
    }


def get_workouts_stats(conn, days: int = 90, exercise: str = "", ref_date: str | None = None) -> dict:
    """Calcula estadísticas globales, volumen diario y progresión por ejercicio."""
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
            "SELECT date, exercise, category, weight, weight_unit, reps, distance, time "
            "FROM workouts ORDER BY date ASC, id ASC"
        ).fetchall()
    ]

    total_hist_volume = sum(_set_volume_kg(r) for r in all_rows)

    by_day = defaultdict(lambda: {"date": "", "volume": 0.0, "sets": 0, "exercises": set(), "categories": set()})
    ex_counts = defaultdict(int)
    ex_last_date = {}

    for r in all_rows:
        ex_counts[r["exercise"]] += 1
        ex_last_date[r["exercise"]] = r["date"]
        d = r["date"]
        if start_dt <= d <= end_dt:
            entry = by_day[d]
            entry["date"] = d
            entry["volume"] += _set_volume_kg(r)
            entry["sets"] += 1
            entry["exercises"].add(r["exercise"])
            if r.get("category"):
                entry["categories"].add(r["category"])

    daily_sessions = []
    for d in sorted(by_day.keys(), reverse=True):
        item = by_day[d]
        daily_sessions.append({
            "date": d,
            "volume": round(item["volume"], 1),
            "sets": item["sets"],
            "exercises_count": len(item["exercises"]),
            "categories": sorted(item["categories"]),
        })

    exercises_list = [
        {"name": name, "sets": cnt, "last_date": ex_last_date.get(name, "")}
        for name, cnt in sorted(ex_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    selected_ex = exercise.strip() if exercise and exercise.strip() in ex_counts else (
        exercises_list[0]["name"] if exercises_list else ""
    )

    progression = []
    if selected_ex:
        by_ex_day = defaultdict(list)
        for r in all_rows:
            if r["exercise"] == selected_ex:
                by_ex_day[r["date"]].append(r)

        for d in sorted(by_ex_day.keys()):
            sets_day = by_ex_day[d]
            max_w = max(float(s["weight"] or 0) for s in sets_day)
            best_1rm = 0.0
            vol = 0.0
            for s in sets_day:
                w = float(s["weight"] or 0)
                reps = int(s["reps"] or 0)
                vol += _set_volume_kg(s)
                if w > 0 and reps > 0:
                    est_1rm = w if reps == 1 else w * (1.0 + reps / 30.0)
                    if est_1rm > best_1rm:
                        best_1rm = est_1rm
            progression.append({
                "date": d,
                "max_weight": round(max_w, 1),
                "est_1rm": round(best_1rm, 1),
                "volume": round(vol, 1),
                "sets": len(sets_day),
            })

    return {
        "global": {
            "total_sets": tot_row["total_sets"] or 0,
            "total_days": tot_row["total_days"] or 0,
            "total_exercises": tot_row["total_exercises"] or 0,
            "total_volume": round(total_hist_volume, 1),
            "first_date": tot_row["first_date"],
            "last_date": tot_row["last_date"],
        },
        "days": days,
        "sessions": daily_sessions,
        "exercises": exercises_list,
        "selected_exercise": selected_ex,
        "progression": progression[-40:],
    }
