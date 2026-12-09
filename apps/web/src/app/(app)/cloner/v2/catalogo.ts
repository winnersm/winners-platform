"use client";

import type { CampanaDetalle, CampanaResumen } from "../api";
import type { Catalogo, CuentaCatalogo } from "@/lib/cloner-catalogo";

export type { Catalogo, CuentaCatalogo };

/**
 * Lo que el clonador v2 lee de la copia guardada en la base (no de Meta).
 * Ver `lib/cloner-catalogo.ts`.
 */

async function json<T>(res: Response): Promise<T> {
  let datos: unknown;
  try {
    datos = await res.json();
  } catch {
    throw new Error(`Respuesta ilegible del servidor (HTTP ${res.status})`);
  }
  const error = (datos as { error?: string })?.error;
  if (error) throw new Error(error);
  return datos as T;
}

export async function leerCatalogo(): Promise<Catalogo> {
  return json(await fetch("/api/cloner-v2/catalogo", { cache: "no-store" }));
}

export async function sincronizarCatalogo(): Promise<Catalogo> {
  return json(await fetch("/api/cloner-v2/catalogo", { method: "POST" }));
}

export async function leerCampanas(cuenta: string): Promise<{
  campanas: CampanaResumen[];
  sincronizado: string | null;
}> {
  return json(await fetch(`/api/cloner-v2/campanas?${new URLSearchParams({ cuenta })}`, { cache: "no-store" }));
}

export async function leerDetalleGuardado(id: string): Promise<{
  detalle: CampanaDetalle | null;
  sincronizado: string | null;
}> {
  return json(await fetch(`/api/cloner-v2/campana?${new URLSearchParams({ id })}`, { cache: "no-store" }));
}

export async function guardarDetalle(id: string, detalle: CampanaDetalle): Promise<void> {
  await json(
    await fetch("/api/cloner-v2/campana", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, detalle }),
    }),
  );
}

/** «hace 5 min», «hace 3 h», «hace 2 días». */
export function haceCuanto(iso: string | null, ahora = Date.now()): string {
  if (!iso) return "nunca";
  const min = Math.max(0, Math.round((ahora - Date.parse(iso)) / 60_000));
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d === 1 ? "" : "s"}`;
}

/** A partir de aquí la copia se marca como vieja. */
export const HORAS_VIEJO = 6;

export function esViejo(iso: string | null, ahora = Date.now()): boolean {
  return !iso || ahora - Date.parse(iso) > HORAS_VIEJO * 3_600_000;
}
