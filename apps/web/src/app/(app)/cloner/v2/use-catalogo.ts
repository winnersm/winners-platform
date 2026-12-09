"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { leerCatalogo, sincronizarCatalogo, type Catalogo } from "./catalogo";

/**
 * Las cuentas de todos los BMs, de la copia en la base. Mientras hay una
 * sincronización en marcha se sondea su avance; al terminar, `version` sube
 * para que lo que depende del catálogo (campañas) se vuelva a leer.
 */
export function useCatalogo() {
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [version, setVersion] = useState(0);
  const corriendo = Boolean(catalogo?.sync.corriendo);
  const antes = useRef(false);

  /** Al pasar de «corriendo» a «terminado», avisa y refresca lo que depende. */
  const recibir = useCallback((c: Catalogo) => {
    if (antes.current && !c.sync.corriendo) {
      setVersion((v) => v + 1);
      if (c.sync.error) toast.error(c.sync.error);
      else if (c.sync.fallos.length) toast.warning(`Sincronizado con ${c.sync.fallos.length} incidencia(s).`);
      else toast.success("Datos sincronizados con Meta");
    }
    antes.current = c.sync.corriendo;
    setCatalogo(c);
  }, []);

  useEffect(() => {
    leerCatalogo()
      .then(recibir)
      .catch((e) => toast.error(e instanceof Error ? e.message : "No se pudo leer el catálogo"));
  }, [recibir]);

  useEffect(() => {
    if (!corriendo) return;
    const t = setInterval(() => {
      leerCatalogo().then(recibir).catch(() => {
        // Un sondeo fallido se repite en el siguiente.
      });
    }, 2500);
    return () => clearInterval(t);
  }, [corriendo, recibir]);

  async function sincronizar() {
    try {
      recibir(await sincronizarCatalogo());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo sincronizar");
    }
  }

  return { catalogo, cuentas: catalogo?.cuentas ?? [], corriendo, version, sincronizar };
}

export type CatalogoHook = ReturnType<typeof useCatalogo>;
