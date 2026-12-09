"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/use-confirm";
import { aMoneda, fechaHoy, post, MARCADOR_PAGINA } from "../api";
import { AdsetsStep } from "../adsets";
import { LanguageEditor, resumenEditor } from "../language-editor";
import { Cola } from "../cola";
import { calcularPrevision } from "../prevision";
import { BarraLanzar } from "./barra-lanzar";
import { cuerpoClonado, textoConfirmacion } from "./lanzar";
import { PanelPaginas } from "./panel-paginas";
import { Plegable } from "./piezas";
import { Recientes } from "./recientes";
import { SeccionPrincipal, type Nombre } from "./seccion-principal";
import { guardarPrefs, leerContexto, leerPrefs, type Reciente } from "./tipos";
import { useDestinos } from "./use-destinos";
import { useOrigen } from "./use-origen";

/**
 * Clonador v2: lo imprescindible en una pantalla.
 *
 * Origen, destinos y nombre están siempre a la vista; páginas, idiomas y adsets
 * van plegados con un resumen, porque en la mayoría de clonados no se tocan. Las
 * páginas se reparten solas entre las libres de la sección Fanpages, y arriba
 * los últimos clonados se repiten con un clic. Usa la misma API y el mismo motor
 * que el clonador clásico.
 */

function componerNombre(v: Omit<Nombre, "final">): string {
  const partes = [v.producto, v.geo, v.angulo, MARCADOR_PAGINA, fechaHoy()]
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  // Solo el marcador y la fecha no son un nombre.
  return partes.length > 2 ? partes.join("_") : "";
}

export function ClonerV2View({ puedeEscribir }: { puedeEscribir: boolean }) {
  const o = useOrigen();
  const d = useDestinos();
  const [nombre, setNombre] = useState<Nombre>({ producto: "", geo: "", angulo: "", final: "" });
  const [abierto, setAbierto] = useState<Record<string, boolean>>({});
  const [recientes, setRecientes] = useState<Reciente[]>([]);
  const [versionCola, setVersionCola] = useState(0);
  const [encolando, setEncolando] = useState(false);
  const { confirmar, dialogo } = useConfirm();

  useEffect(() => {
    const prefs = leerPrefs();
    const partes = { producto: prefs.producto ?? "", geo: prefs.geo ?? "", angulo: prefs.angulo ?? "" };
    // Lo recordado se aplica al llegar los tokens: en el servidor no hay
    // localStorage, y ponerlo en el primer render descuadraría la hidratación.
    o.iniciar(prefs).then((r) => {
      setNombre({ ...partes, final: componerNombre(partes) });
      if (r) d.elegirToken(r.alias, r.cuentas);
    });
    Promise.all([d.cargarFanpages(), leerContexto()]).then(([paginas, ctx]) => {
      const usadas = new Set(ctx?.paginasUsadas ?? []);
      if (ctx) setRecientes(ctx.recientes);
      d.setUsadas(usadas);
      // Si ya se añadió algún destino mientras cargaban, se le asigna ahora.
      if (paginas.length) d.sortearTodas(paginas, usadas);
    });
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function cambiarParte(parte: "producto" | "geo" | "angulo", valor: string) {
    const v = { ...nombre, [parte]: valor };
    setNombre({ ...v, final: componerNombre(v) });
    guardarPrefs({ [parte]: valor });
  }

  async function cambiarTokenOrigen(alias: string) {
    const cuentas = await o.elegirToken(alias);
    if (!d.otroBm) d.elegirToken(alias, cuentas);
  }

  function cambiarOtroBm(activo: boolean) {
    d.setOtroBm(activo);
    if (!activo && d.alias !== o.alias) d.elegirToken(o.alias, o.cuentas);
  }

  async function repetir(r: Reciente) {
    if (!o.tokens.some((t) => t.alias === r.alias_origen)) {
      toast.error("El token de ese clonado ya no está en Ajustes.");
      return;
    }
    const cuentas = await o.repetir(r);
    const aliasDestino = r.destinos[0]?.alias || r.alias_origen;
    d.setOtroBm(aliasDestino !== r.alias_origen);
    const perdidas = await d.repetir(
      aliasDestino,
      r.destinos.map((x) => x.cuenta),
      aliasDestino === r.alias_origen ? cuentas : null,
    );
    if (perdidas) toast.warning(`${perdidas} cuenta(s) de destino ya no están activas.`);
    // El nombre de entonces con la fecha de hoy.
    if (r.nombre_campana) {
      setNombre((n) => ({ ...n, final: r.nombre_campana.replace(/\d{8}(?!.*\d{8})/, fechaHoy()) }));
    }
    toast.success("Configuración cargada. Revisa y pulsa Clonar.");
  }

  const prevision = useMemo(
    () => calcularPrevision(o.campana, d.destinos.length, o.ajustes, o.extra, o.estructura),
    [o.campana, d.destinos.length, o.ajustes, o.extra, o.estructura],
  );

  async function lanzar(dryRun: boolean) {
    if (d.sinPagina.length) {
      setAbierto((a) => ({ ...a, paginas: true }));
      toast.error(`${d.sinPagina.length} destino(s) sin página. Elige una o «Mantener la del origen».`);
      return;
    }
    if (!dryRun && !(await confirmar(textoConfirmacion(o, d.destinos.length, prevision)))) return;

    setEncolando(true);
    try {
      await post<{ trabajo: string }>("clonar", cuerpoClonado(o, d.destinos, d.alias, nombre.final, dryRun));
      setVersionCola((v) => v + 1);
      if (!dryRun) {
        d.marcarUsadas();
        leerContexto().then((ctx) => ctx && setRecientes(ctx.recientes));
      }
      toast.success(
        dryRun
          ? "Simulación en cola: no se creará nada en Meta"
          : "Clonación en cola. Puedes preparar la siguiente mientras se hace.",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo lanzar");
    } finally {
      setEncolando(false);
    }
  }

  if (o.tokensCargados && !o.tokens.length) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-medium">No hay ningún Business Manager activo en Ajustes.</p>
        <p className="mt-1">El clonador usa los tokens de <strong>Ajustes → Business Managers</strong>.</p>
      </div>
    );
  }

  const alternar = (k: string) => setAbierto((a) => ({ ...a, [k]: !a[k] }));
  const n = resumenEditor(o.editor);
  const destinoEditor = { alias: d.alias, cuentas: d.destinos.map((x) => x.cuenta.id) };
  const sinCampana = "elige una campaña";

  return (
    <div className="space-y-4">
      <Recientes recientes={recientes} cuentas={d.cuentas} onRepetir={repetir} />

      <SeccionPrincipal
        o={o}
        d={d}
        nombre={nombre}
        onParte={cambiarParte}
        onFinal={(final) => setNombre((v) => ({ ...v, final }))}
        onTokenOrigen={cambiarTokenOrigen}
        onTokenDestino={(a) => d.elegirToken(a)}
        onOtroBm={cambiarOtroBm}
      />

      <Plegable
        titulo="Páginas y píxel"
        resumen={
          !d.destinos.length
            ? "añade destinos"
            : d.sinPagina.length
              ? `${d.sinPagina.length} destino(s) sin página libre`
              : d.destinos.map((x) => (x.modo === "origen" ? "la del origen" : x.pagina?.nombre)).join(" · ")
        }
        aviso={d.sinPagina.length > 0}
        abierto={Boolean(abierto.paginas)}
        onAlternar={() => alternar("paginas")}
      >
        <PanelPaginas d={d} />
      </Plegable>

      <Plegable
        titulo="Vídeos y textos por idioma"
        resumen={!o.campana ? sinCampana : n.textos || n.videos ? `${n.videos} vídeo(s) y ${n.textos} texto(s) cambiados` : "sin cambios"}
        abierto={Boolean(abierto.idiomas)}
        onAlternar={() => alternar("idiomas")}
      >
        {o.campana ? (
          <>
            {!d.destinos.length && (
              <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Para sustituir vídeos, añade antes las cuentas de destino: cada una recibe su propia
                copia del archivo.
              </p>
            )}
            <LanguageEditor
              ads={o.campana.ads}
              estado={o.editor}
              onChange={o.setEditor}
              aliasMiniatura={o.alias}
              destino={destinoEditor}
            />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Elige una campaña para ver sus anuncios.</p>
        )}
      </Plegable>

      <Plegable
        titulo="Adsets y presupuesto"
        resumen={
          !o.campana
            ? sinCampana
            : `${o.campana.adsets.length} adset(s) · ${
                o.campana.campana.cbo && !o.estructura.forzarAbo
                  ? `CBO ${aMoneda(o.estructura.presupuestoCampana || o.campana.campana.presupuesto)}/día`
                  : "presupuesto por adset"
              }${Object.keys(o.ajustes).length || o.extra.length ? " · con cambios" : ""}`
        }
        abierto={Boolean(abierto.adsets)}
        onAlternar={() => alternar("adsets")}
      >
        {o.campana ? (
          <AdsetsStep
            campana={o.campana}
            ajustes={o.ajustes}
            setAjustes={o.setAjustes}
            extra={o.extra}
            setExtra={o.setExtra}
            estructura={o.estructura}
            setEstructura={o.setEstructura}
            destino={destinoEditor}
            aliasMiniatura={o.alias}
          />
        ) : (
          <p className="text-sm text-muted-foreground">Elige una campaña para ver sus adsets.</p>
        )}
      </Plegable>

      <Plegable
        titulo="Cola de clonaciones"
        resumen="lo que está en marcha y lo último que terminó"
        abierto={Boolean(abierto.cola)}
        onAlternar={() => alternar("cola")}
      >
        <Cola version={versionCola} puedeEscribir={puedeEscribir} />
      </Plegable>

      <BarraLanzar
        prevision={prevision}
        pendiente={
          !o.campanaId ? "Elige la campaña de origen" : o.cargandoCampana ? "Leyendo la campaña…" : "Añade al menos una cuenta de destino"
        }
        activo={puedeEscribir && Boolean(o.campana) && d.destinos.length > 0}
        encolando={encolando}
        onLanzar={lanzar}
      />
      {dialogo}
    </div>
  );
}
