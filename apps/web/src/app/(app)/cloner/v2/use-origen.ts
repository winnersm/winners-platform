"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cargarCampana, type CampanaDetalle, type CampanaResumen } from "../api";
import type { AdsetExtra, AjusteAdset, OpcionesEstructura } from "../adsets";
import { ESTADO_VACIO, type EstadoEditor } from "../language-editor";
import {
  guardarDetalle, leerCampanas, leerDetalleGuardado, type CuentaCatalogo,
} from "./catalogo";
import { ESTRUCTURA_VACIA, guardarPrefs, type Reciente } from "./tipos";

/**
 * Origen del clonado: cuenta, campaña y lo que depende de la campaña leída
 * (idiomas, adsets, estructura), que se vacía al cambiar de campaña.
 *
 * Cuentas y campañas salen de la copia en la base. El detalle de una campaña
 * también, si ya se leyó alguna vez; si no, se lee de Meta y se guarda.
 */
export function useOrigen(cuentas: CuentaCatalogo[], versionCatalogo: number) {
  const [cuenta, setCuenta] = useState("");
  const [campanas, setCampanas] = useState<CampanaResumen[]>([]);
  const [cargandoCampanas, setCargandoCampanas] = useState(false);
  const [campanaId, setCampanaId] = useState("");
  const [campana, setCampana] = useState<CampanaDetalle | null>(null);
  /** Cuándo se leyó de Meta el detalle que se está viendo. */
  const [leidaEn, setLeidaEn] = useState<string | null>(null);
  const [cargandoCampana, setCargandoCampana] = useState(false);
  const [avance, setAvance] = useState("");
  // Para descartar respuestas de una campaña que ya no es la elegida.
  const pedida = useRef("");

  const [editor, setEditor] = useState<EstadoEditor>(ESTADO_VACIO);
  const [ajustes, setAjustes] = useState<Record<string, AjusteAdset>>({});
  const [extra, setExtra] = useState<AdsetExtra[]>([]);
  const [estructura, setEstructura] = useState<OpcionesEstructura>(ESTRUCTURA_VACIA);

  const cuentaInfo = cuentas.find((c) => c.id === cuenta) ?? null;
  /** El BM con el que se lee el origen: el de su cuenta, o el primero. */
  const alias = cuentaInfo?.alias ?? cuentas[0]?.alias ?? "";

  async function cargarCampanas(c: string) {
    if (!c) {
      setCampanas([]);
      return;
    }
    setCargandoCampanas(true);
    try {
      setCampanas((await leerCampanas(c)).campanas);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron leer las campañas");
    } finally {
      setCargandoCampanas(false);
    }
  }

  // Tras una sincronización, la lista de campañas guardada cambia.
  useEffect(() => {
    if (!cuenta || !versionCatalogo) return;
    leerCampanas(cuenta)
      .then((r) => setCampanas(r.campanas))
      .catch(() => {
        // Se queda la lista de antes.
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionCatalogo]);

  function elegirCuenta(c: string) {
    setCuenta(c);
    guardarPrefs({ cuentaOrigen: c });
    elegirCampana("");
    cargarCampanas(c);
  }

  function aplicarBase(d: CampanaDetalle, base?: Reciente) {
    if (base) {
      const nuevos: Record<string, AjusteAdset> = {};
      for (const a of d.adsets) {
        const copias = base.copias_por_adset[a.id];
        const nombre = base.nombres_por_adset[a.id];
        const presupuesto = base.presupuestos_por_adset[a.id];
        if (copias != null || nombre || presupuesto) {
          nuevos[a.id] = { copias: copias ?? 1, nombre: nombre ?? "", presupuesto: presupuesto ?? "" };
        }
      }
      setAjustes(nuevos);
      setEstructura({
        unAdPorAdset: base.un_ad_por_adset,
        forzarAbo: base.forzar_abo,
        presupuestoAbo: base.presupuesto_abo,
        presupuestoCampana: base.presupuesto_campana || (d.campana.cbo ? String(d.campana.presupuesto) : ""),
      });
    } else if (d.campana.cbo) {
      // En CBO el presupuesto vive en la campaña, no en los adsets.
      setEstructura({ ...ESTRUCTURA_VACIA, presupuestoCampana: String(d.campana.presupuesto) });
    }
  }

  /** Lee el detalle en Meta y lo guarda en la base para la próxima vez. */
  async function leerDeMeta(id: string, conAlias: string): Promise<CampanaDetalle> {
    setAvance("");
    const d = await cargarCampana(conAlias, id, (l) => pedida.current === id && setAvance(l));
    guardarDetalle(id, d).catch(() => {
      // Si no se guarda, la próxima vez se vuelve a leer: no es grave.
    });
    return d;
  }

  /**
   * Elige una campaña. Con `base` (al repetir un clonado), aplica lo que se
   * eligió aquella vez a los adsets que sigan existiendo.
   */
  async function elegirCampana(id: string, base?: Reciente, conAlias = alias) {
    pedida.current = id;
    setCampanaId(id);
    setCampana(null);
    setLeidaEn(null);
    setEditor(ESTADO_VACIO);
    setAjustes({});
    setExtra([]);
    setEstructura(ESTRUCTURA_VACIA);
    if (!id) return;

    setCargandoCampana(true);
    try {
      let { detalle, sincronizado } = await leerDetalleGuardado(id).catch(() => ({
        detalle: null,
        sincronizado: null,
      }));
      if (!detalle) {
        detalle = await leerDeMeta(id, conAlias);
        sincronizado = new Date().toISOString();
      }
      if (pedida.current !== id) return;
      setCampana(detalle);
      setLeidaEn(sincronizado);
      aplicarBase(detalle, base);
    } catch (e) {
      if (pedida.current === id) toast.error(e instanceof Error ? e.message : "No se pudo leer la campaña");
    } finally {
      if (pedida.current === id) setCargandoCampana(false);
    }
  }

  /**
   * Vuelve a leer de Meta la campaña elegida. Lo ya elegido en idiomas y
   * adsets se conserva: los ids no cambian al releer.
   */
  async function actualizarCampana() {
    const id = campanaId;
    if (!id) return;
    setCargandoCampana(true);
    try {
      const d = await leerDeMeta(id, alias);
      if (pedida.current !== id) return;
      setCampana(d);
      setLeidaEn(new Date().toISOString());
      toast.success("Campaña actualizada desde Meta");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo leer la campaña");
    } finally {
      if (pedida.current === id) setCargandoCampana(false);
    }
  }

  /** Carga el origen de un clonado reciente. */
  function repetir(r: Reciente) {
    const c = cuentas.find((x) => x.id === r.cuenta_origen);
    if (c) {
      setCuenta(c.id);
      cargarCampanas(c.id);
    }
    elegirCampana(r.campana, r, c?.alias ?? r.alias_origen);
  }

  /** La cuenta recordada, cuando llega el catálogo. */
  function recordar(c: string) {
    if (!cuenta && c && cuentas.some((x) => x.id === c)) {
      setCuenta(c);
      cargarCampanas(c);
    }
  }

  return {
    alias, cuenta, cuentaInfo, campanas, cargandoCampanas, campanaId, campana, leidaEn,
    cargandoCampana, avance,
    editor, setEditor, ajustes, setAjustes, extra, setExtra, estructura, setEstructura,
    elegirCuenta, elegirCampana, actualizarCampana, repetir, recordar,
  };
}

export type Origen = ReturnType<typeof useOrigen>;
