#!/usr/bin/env python3
"""Prueba: lee las cotizaciones de Cambios Chaco (dólar y real, compra y venta).

No escribe en ninguna base de datos: solo imprime lo que encontró, para validar que la
lectura automática funciona antes de implementarla en LFL Gestión.
Usa solo la biblioteca estándar de Python.
"""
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


def main():
    py = timezone(timedelta(hours=-3))
    salida = {"consultado": datetime.now(py).strftime("%Y-%m-%d %H:%M"), "fuentes": {}}
    ok = False
    for nombre, url in FUENTES:
        try:
            st, h = bajar(url)
            open(f"chaco_{nombre}.html", "w", encoding="utf-8").write(h)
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
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
