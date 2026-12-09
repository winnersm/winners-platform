"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  cargarCampana, get,
  type CampanaDetalle, type CampanaResumen, type CuentaMeta, type TokenInfo,
} from "../api";
import type { AdsetExtra, AjusteAdset, OpcionesEstructura } from "../adsets";
import { ESTADO_VACIO, type EstadoEditor } from "../language-editor";
import { ESTRUCTURA_VACIA, guardarPrefs, type Reciente } from "./tipos";

/** Cuentas activas de un token. Las deshabilitadas no pueden recibir nada. */
export async function cargarCuentas(alias: string): Promise<CuentaMeta[]> {
  if (!alias) return [];
  try {
    const { cuentas } = await get<{ cuentas: CuentaMeta[] }>("cuentas", { alias });
    return cuentas.filter((c) => c.activa);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "No se pudieron cargar las cuentas");
    return [];
  }
}

/**
 * Origen del clonado: token, cuenta, campaña y lo que depende de la campaña
 * leída (idiomas, adsets, estructura), que se vacía al cambiar de campaña.
 */
export function useOrigen() {
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [tokensCargados, setTokensCargados] = useState(false);
  const [alias, setAlias] = useState("");
  const [cuentas, setCuentas] = useState<CuentaMeta[]>([]);
  const [cuenta, setCuenta] = useState("");
  const [campanas, setCampanas] = useState<CampanaResumen[]>([]);
  const [cargandoCampanas, setCargandoCampanas] = useState(false);
  const [campanaId, setCampanaId] = useState("");
  const [campana, setCampana] = useState<CampanaDetalle | null>(null);
  const [cargandoCampana, setCargandoCampana] = useState(false);
  const [avance, setAvance] = useState("");

  const [editor, setEditor] = useState<EstadoEditor>(ESTADO_VACIO);
  const [ajustes, setAjustes] = useState<Record<string, AjusteAdset>>({});
  const [extra, setExtra] = useState<AdsetExtra[]>([]);
  const [estructura, setEstructura] = useState<OpcionesEstructura>(ESTRUCTURA_VACIA);

  async function cargarCampanas(a: string, c: string) {
    setCampanas([]);
    if (!c) return;
    setCargandoCampanas(true);
    try {
      const { campanas: lista } = await get<{ campanas: CampanaResumen[] }>("campanas", {
        alias: a,
        cuenta: c,
      });
      setCampanas(lista);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron cargar las campañas");
    } finally {
      setCargandoCampanas(false);
    }
  }

  /** Carga los tokens y elige el último usado. Devuelve el token y sus cuentas. */
  async function iniciar(prefs: { alias?: string; cuentaOrigen?: string }) {
    try {
      const { tokens: lista } = await get<{ tokens: TokenInfo[] }>("tokens");
      const validos = lista.filter((t) => t.valido);
      setTokens(validos);
      setTokensCargados(true);
      if (!validos.length) return null;
      const a = validos.some((t) => t.alias === prefs.alias) ? prefs.alias! : validos[0].alias;
      setAlias(a);
      const lc = await cargarCuentas(a);
      setCuentas(lc);
      if (prefs.cuentaOrigen && lc.some((c) => c.id === prefs.cuentaOrigen)) {
        setCuenta(prefs.cuentaOrigen);
        cargarCampanas(a, prefs.cuentaOrigen);
      }
      return { alias: a, cuentas: lc };
    } catch (e) {
      setTokensCargados(true);
      toast.error(e instanceof Error ? e.message : "No se pudieron leer los tokens");
      return null;
    }
  }

  /** Cambia de token; devuelve sus cuentas para poder usarlas en destino. */
  async function elegirToken(a: string): Promise<CuentaMeta[]> {
    setAlias(a);
    setCuenta("");
    setCampanas([]);
    elegirCampana("", a);
    guardarPrefs({ alias: a });
    const lc = await cargarCuentas(a);
    setCuentas(lc);
    return lc;
  }

  function elegirCuenta(c: string) {
    setCuenta(c);
    elegirCampana("", alias);
    guardarPrefs({ cuentaOrigen: c });
    cargarCampanas(alias, c);
  }

  /**
   * Elige y lee una campaña. Con `base` (al repetir un clonado), aplica lo que
   * se eligió aquella vez a los adsets que sigan existiendo.
   */
  function elegirCampana(id: string, conAlias = alias, base?: Reciente) {
    setCampanaId(id);
    setCampana(null);
    setEditor(ESTADO_VACIO);
    setAjustes({});
    setExtra([]);
    setEstructura(ESTRUCTURA_VACIA);
    if (!id) return;

    setCargandoCampana(true);
    setAvance("");
    cargarCampana(conAlias, id, setAvance)
      .then((d) => {
        setCampana(d);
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
            presupuestoCampana:
              base.presupuesto_campana || (d.campana.cbo ? String(d.campana.presupuesto) : ""),
          });
        } else if (d.campana.cbo) {
          // En CBO el presupuesto vive en la campaña, no en los adsets.
          setEstructura({ ...ESTRUCTURA_VACIA, presupuestoCampana: String(d.campana.presupuesto) });
        }
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "No se pudo leer la campaña"))
      .finally(() => setCargandoCampana(false));
  }

  /** Carga el origen de un clonado reciente. Devuelve las cuentas de su token. */
  async function repetir(r: Reciente): Promise<CuentaMeta[]> {
    setAlias(r.alias_origen);
    guardarPrefs({ alias: r.alias_origen });
    const lc = await cargarCuentas(r.alias_origen);
    setCuentas(lc);
    if (r.cuenta_origen && lc.some((c) => c.id === r.cuenta_origen)) {
      setCuenta(r.cuenta_origen);
      cargarCampanas(r.alias_origen, r.cuenta_origen);
    } else {
      setCuenta("");
      setCampanas([]);
    }
    elegirCampana(r.campana, r.alias_origen, r);
    return lc;
  }

  return {
    tokens, tokensCargados, alias, cuentas, cuenta, campanas, cargandoCampanas,
    campanaId, campana, cargandoCampana, avance,
    editor, setEditor, ajustes, setAjustes, extra, setExtra, estructura, setEstructura,
    iniciar, elegirToken, elegirCuenta, elegirCampana, repetir,
  };
}

export type Origen = ReturnType<typeof useOrigen>;
