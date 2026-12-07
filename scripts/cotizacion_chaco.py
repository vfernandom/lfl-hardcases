#!/usr/bin/env python3
"""Lee las cotizaciones de Cambios Chaco (dólar y real, compra y venta).

Uso:
  python3 scripts/cotizacion_chaco.py                 -> solo imprime lo que encontró (prueba)
  python3 scripts/cotizacion_chaco.py --salida RUTA   -> además arma el JSON que usa LFL Gestión
      (toma el historial publicado en gestion.lflhardcase.com.py/datos/cotizaciones.json y le suma
       la cotización nueva). Si no logra leer dólar y real, termina con error y no escribe nada.
Usa solo la biblioteca estándar de Python.
"""
import os
import html
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone, timedelta

FUENTES = [
    ("widget", "https://www.cambioschaco.com.py/widgets/cotizacion/?lang=es"),
    ("inicio", "https://www.cambioschaco.com.py/"),
]
MONEDAS = {"USD": ["dólar americano", "dolar americano", "dólar", "dolar", "usd"],
           "BRL": ["real", "brl"]}
UA = "Mozilla/5.0 (compatible; LFL-Gestion/1.0; consulta diaria de cotizacion)"


def bajar(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.status, r.read().decode(r.headers.get_content_charset() or "utf-8", "replace")


def numero(txt):
    """'6.120' -> 6120.0 ; '1.070,50' -> 1070.5"""
    t = txt.strip().replace(".", "").replace(",", ".")
    return float(t)


def texto_plano(h):
    h = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", h)
    h = re.sub(r"(?s)<[^>]+>", " | ", h)
    return re.sub(r"\s+", " ", html.unescape(h))


def extraer(h):
    plano = texto_plano(h)
    res, act = {}, None
    m = re.search(r"actualizaci[oó]n[^0-9]{0,40}([0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4})[^0-9]{0,20}([0-9]{1,2}:[0-9]{2})?", plano, re.I)
    if m:
        act = (m.group(1) + " " + (m.group(2) or "")).strip()
    for cod, nombres in MONEDAS.items():
        for n in nombres:
            # nombre de la moneda seguido de dos números (compra y venta) a pocas celdas de distancia
            p = re.compile(re.escape(n) + r"[^0-9]{0,120}?([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]+)?)[^0-9]{1,40}?([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]+)?)", re.I)
            m = p.search(plano)
            if m:
                c, v = numero(m.group(1)), numero(m.group(2))
                if 0 < c <= v:  # sanidad: la compra no puede ser mayor que la venta
                    res[cod] = {"compra": c, "venta": v, "texto": m.group(0)[:160]}
                    break
    return res, act, plano


PUBLICADO = "https://gestion.lflhardcase.com.py/datos/cotizaciones.json"


def armar_json(salida, ruta):
    """Toma la primera fuente con dólar y real y arma {actual, historial}."""
    actual = None
    for nombre in ("widget", "inicio"):
        f = salida["fuentes"].get(nombre) or {}
        cz = f.get("cotizaciones") or {}
        if "USD" in cz and "BRL" in cz:
            actual = {"fuente": "Cambios Chaco", "url": f["url"], "actualizacion": f.get("actualizacion") or "",
                      "consultado": salida["consultado"],
                      "USD": {"compra": cz["USD"]["compra"], "venta": cz["USD"]["venta"]},
                      "BRL": {"compra": cz["BRL"]["compra"], "venta": cz["BRL"]["venta"]}}
            break
    if not actual:
        return False
    hist = []
    try:
        _, txt = bajar(PUBLICADO + "?t=" + salida["consultado"].replace(" ", "_"))
        hist = json.loads(txt).get("historial") or []
    except Exception as e:  # noqa: BLE001  (primera vez o sitio sin el archivo)
        print(f"Sin historial previo ({type(e).__name__}); se empieza uno nuevo.")
    clave = lambda h: (h.get("actualizacion"), (h.get("USD") or {}).get("venta"), (h.get("BRL") or {}).get("venta"))
    if not hist or clave(hist[0]) != clave(actual):
        hist.insert(0, actual)
    os.makedirs(os.path.dirname(ruta) or ".", exist_ok=True)
    with open(ruta, "w", encoding="utf-8") as fh:
        json.dump({"actual": actual, "historial": hist[:120]}, fh, ensure_ascii=False, indent=1)
    print(f"Escrito {ruta}: USD venta {actual['USD']['venta']} · BRL venta {actual['BRL']['venta']} · actualización {actual['actualizacion']}")
    return True


def main():
    py = timezone(timedelta(hours=-3))
    salida = {"consultado": datetime.now(py).strftime("%Y-%m-%d %H:%M"), "fuentes": {}}
    ok = False
    for nombre, url in FUENTES:
        try:
            st, h = bajar(url)
            open(os.path.join(os.environ.get("RUNNER_TEMP", "/tmp"), f"chaco_{nombre}.html"), "w", encoding="utf-8").write(h)
            res, act, plano = extraer(h)
            salida["fuentes"][nombre] = {"url": url, "http": st, "bytes": len(h), "actualizacion": act, "cotizaciones": res}
            if not res:
                salida["fuentes"][nombre]["muestra_texto"] = plano[:1500]
            i = plano.lower().find("actualiz")
            if i >= 0 and not act:
                salida["fuentes"][nombre]["texto_actualizacion"] = plano[max(0, i - 80):i + 160]
            ok = ok or ("USD" in res and "BRL" in res)
        except Exception as e:  # noqa: BLE001
            salida["fuentes"][nombre] = {"url": url, "error": f"{type(e).__name__}: {e}"}
    print(json.dumps(salida, ensure_ascii=False, indent=2))
    if "--salida" in sys.argv:
        ruta = sys.argv[sys.argv.index("--salida") + 1]
        return 0 if armar_json(salida, ruta) else 1
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
