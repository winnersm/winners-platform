import type { CampanaDetalle } from "./api";
import {
  AJUSTE_POR_DEFECTO,
  type AdsetExtra, type AjusteAdset, type OpcionesEstructura,
} from "./adsets";

export interface Prevision {
  destinos: number;
  adsets: number;
  ads: number;
  diario: number;
  origen: string;
  faltaPresupuesto: boolean;
}

/**
 * Cuánto se va a crear y cuánto gastaría todo activado. Lo comparten el
 * clonador clásico y el v2: la cuenta del presupuesto tiene casos finos (CBO,
 * pasar a ABO, un anuncio por adset) y no conviene tenerla dos veces.
 */
export function calcularPrevision(
  campana: CampanaDetalle | null,
  destinos: number,
  ajustes: Record<string, AjusteAdset>,
  extra: AdsetExtra[],
  estructura: OpcionesEstructura,
): Prevision | null {
  if (!campana || !destinos) return null;
  const ajuste = (id: string) => ajustes[id] ?? AJUSTE_POR_DEFECTO;

  if (estructura.unAdPorAdset) {
    // Un adset por anuncio: el presupuesto de cada uno es el indicado para
    // ABO, o el del adset del que sale si la campaña ya era ABO.
    const porAdset = Number(estructura.presupuestoAbo || 0) / 100;
    let adsets = 0;
    let ads = 0;
    let gasto = 0;
    for (const a of campana.adsets) {
      if (ajuste(a.id).copias < 1) continue;
      adsets += a.ads;
      ads += a.ads;
      const p = porAdset || Number(ajuste(a.id).presupuesto || a.presupuesto || 0) / 100;
      gasto += p * a.ads;
    }
    return {
      destinos,
      adsets: adsets * destinos,
      ads: ads * destinos,
      diario: gasto * destinos,
      origen: "un anuncio en cada adset",
      faltaPresupuesto: !gasto,
    };
  }

  // Al convertir a ABO la campaña se queda sin presupuesto y cada adset lleva
  // el indicado abajo. Es justo el caso que más multiplica el gasto —un solo
  // presupuesto pasa a ser uno por adset— así que tiene que contarse.
  const porAdsetAbo = estructura.forzarAbo
    ? Number(estructura.presupuestoAbo || 0) / 100
    : 0;

  let adsets = 0;
  let ads = 0;
  let gasto = 0;
  for (const a of campana.adsets) {
    const aj = ajuste(a.id);
    adsets += aj.copias;
    ads += aj.copias * a.ads;
    const pres = aj.presupuesto || a.presupuesto;
    if (porAdsetAbo && !aj.presupuesto) gasto += porAdsetAbo * aj.copias;
    else if (pres && (a.diario || porAdsetAbo)) gasto += (Number(pres) / 100) * aj.copias;
  }
  for (const e of extra) {
    const base = campana.adsets.find((a) => a.id === e.base);
    if (!base) continue;
    adsets += 1;
    ads += base.ads;
    const pres = e.presupuesto || base.presupuesto;
    if (porAdsetAbo && !e.presupuesto) gasto += porAdsetAbo;
    else if (pres && (base.diario || porAdsetAbo)) gasto += Number(pres) / 100;
  }

  const cbo =
    campana.campana.cbo && !estructura.forzarAbo
      ? Number(estructura.presupuestoCampana || campana.campana.presupuesto) / 100
      : 0;

  return {
    destinos,
    adsets: adsets * destinos,
    ads: ads * destinos,
    diario: (cbo || gasto) * destinos,
    origen: cbo ? "CBO por campaña" : "suma de los adsets",
    // Sin presupuesto por adset, el motor se detiene antes de crear nada:
    // los adsets de una campaña CBO no traen el suyo y Meta los rechaza.
    faltaPresupuesto: estructura.forzarAbo && !gasto,
  };
}
