"use client";

import type { CuentaMeta } from "../api";
import type { OpcionesEstructura } from "../adsets";

/** Lo que el clonador v2 recuerda entre visitas, en este navegador. */
export interface Prefs {
  alias?: string;
  cuentaOrigen?: string;
  producto?: string;
  geo?: string;
  angulo?: string;
}

const PREFS = "cloner-v2:prefs";

export function leerPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Prefs;
  } catch {
    return {};
  }
}

export function guardarPrefs(cambio: Prefs) {
  try {
    localStorage.setItem(PREFS, JSON.stringify({ ...leerPrefs(), ...cambio }));
  } catch {
    // Sin almacenamiento (modo privado): solo se pierde el recuerdo.
  }
}

/** Cómo se decide la página de un destino. */
export type ModoPagina = "auto" | "manual" | "origen";

export interface Destino {
  cuenta: CuentaMeta;
  modo: ModoPagina;
  pagina: { id: string; nombre: string } | null;
  /** La página no es del BM de la cuenta: no quedaba ninguna libre en él. */
  otroBm: boolean;
  pixel: string;
}

/** Un clonado reciente, tal como lo da /api/cloner-v2/contexto. */
export interface Reciente {
  id: string;
  creado: string;
  simulacion: boolean;
  alias_origen: string;
  campana: string;
  nombre_origen: string;
  cuenta_origen: string;
  destinos: { cuenta: string; alias: string }[];
  nombre_campana: string;
  copias_por_adset: Record<string, number>;
  nombres_por_adset: Record<string, string>;
  presupuestos_por_adset: Record<string, string>;
  presupuesto_campana: string;
  un_ad_por_adset: boolean;
  forzar_abo: boolean;
  presupuesto_abo: string;
}

export const ESTRUCTURA_VACIA: OpcionesEstructura = {
  unAdPorAdset: false,
  forzarAbo: false,
  presupuestoAbo: "",
  presupuestoCampana: "",
};

export async function leerContexto(): Promise<{
  recientes: Reciente[];
  paginasUsadas: string[];
} | null> {
  try {
    const r = await fetch("/api/cloner-v2/contexto", { cache: "no-store" });
    const j = (await r.json()) as {
      recientes?: Reciente[];
      paginasUsadas?: string[];
      error?: string;
    };
    if (j.error) return null;
    return { recientes: j.recientes ?? [], paginasUsadas: j.paginasUsadas ?? [] };
  } catch {
    return null;
  }
}
