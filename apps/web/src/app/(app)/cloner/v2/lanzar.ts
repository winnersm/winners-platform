"use client";

import { LIMITE_DIARIO } from "../api";
import { edicionesParaEnviar, resumenEditor } from "../language-editor";
import type { Prevision } from "../prevision";
import type { Origen } from "./use-origen";
import type { Destino } from "./tipos";

/**
 * La petición al motor: la misma forma que manda el clonador clásico, con las
 * páginas elegidas aquí. `v2` solo sirve para «Repetir»: el motor guarda el
 * cuerpo con el trabajo y no lo usa.
 */
export function cuerpoClonado(
  o: Origen,
  destinos: Destino[],
  nombre: string,
  dryRun: boolean,
) {
  const { ajustes, extra, estructura, campana, editor } = o;
  return {
    alias_origen: o.alias,
    campana: o.campanaId,
    destinos: destinos.map((d) => ({
      cuenta: d.cuenta.id,
      // Cada cuenta con el BM por el que se llega a ella.
      alias: d.cuenta.alias,
      page_id: d.modo === "origen" ? "" : (d.pagina?.id ?? ""),
      page_nombre: d.modo === "origen" ? "" : (d.pagina?.nombre ?? ""),
      pixel_id: d.pixel,
      instagram_id: "",
    })),
    copias_por_adset: Object.fromEntries(Object.entries(ajustes).map(([id, a]) => [id, a.copias])),
    nombres_por_adset: Object.fromEntries(
      Object.entries(ajustes).filter(([, a]) => a.nombre).map(([id, a]) => [id, a.nombre]),
    ),
    presupuestos_por_adset: Object.fromEntries(
      Object.entries(ajustes).filter(([, a]) => a.presupuesto).map(([id, a]) => [id, a.presupuesto]),
    ),
    adsets_extra: extra.map((e) => ({
      base: e.base,
      nombre: e.nombre,
      videos: e.videos,
      presupuesto: e.presupuesto || "",
    })),
    presupuesto_campana:
      campana?.campana.cbo && !estructura.forzarAbo ? estructura.presupuestoCampana : "",
    un_ad_por_adset: estructura.unAdPorAdset,
    forzar_abo: estructura.forzarAbo,
    presupuesto_abo: estructura.presupuestoAbo,
    nombre_campana: nombre.trim(),
    ediciones: edicionesParaEnviar(editor),
    // Un mapa por cuenta: cada una recibe el id del vídeo que se le subió.
    videos: editor.videos,
    dry_run: dryRun,
    v2: { nombre_origen: campana?.campana.nombre ?? "", cuenta_origen: o.cuenta },
  };
}

/** El texto de la confirmación antes de clonar de verdad. */
export function textoConfirmacion(o: Origen, destinos: number, prevision: Prevision | null) {
  const n = resumenEditor(o.editor);
  return {
    title: `¿Clonar a ${destinos} cuenta(s)?`,
    description:
      (n.textos || n.videos
        ? `Se aplicarán ${n.textos} cambio(s) de texto y ${n.videos} vídeo(s) sustituido(s). `
        : "") +
      (prevision
        ? `Se crearán ${prevision.adsets} adset(s) y ${prevision.ads} anuncio(s)` +
          (prevision.diario ? `, que sumarían ${prevision.diario.toFixed(2)}/día si los activas. ` : ". ")
        : "") +
      "Todo se crea en PAUSED: nada empieza a gastar solo.",
    detail:
      prevision && prevision.diario > LIMITE_DIARIO
        ? `Ojo: ${prevision.diario.toFixed(2)}/día está por encima de tu límite de ${LIMITE_DIARIO}/día.`
        : undefined,
    confirmLabel: "Clonar",
  };
}
