"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/use-confirm";
import { aMoneda, fechaHoy, post, MARCADOR_PAGINA } from "../api";
import { AdsetsStep } from "../adsets";
import { LanguageEditor, resumenEditor } from "../language-editor";
import { Cola } from "../cola";
import { calcularPrevision } from "../prevision";
import { BarraSync } from "./barra-sync";
import { cuerpoClonado, textoConfirmacion } from "./lanzar";
import { PasoDestinos, PasoNombre, PasoOrigen, type Nombre } from "./pasos";
import { Plegable } from "./piezas";
import { Recientes } from "./recientes";
import { Resumen } from "./resumen";
import { guardarPrefs, leerContexto, leerPrefs, type Reciente } from "./tipos";
import { useCatalogo } from "./use-catalogo";
import { useDestinos } from "./use-destinos";
import { useOrigen } from "./use-origen";

/**
 * Clonador v2: tres pasos (origen, destinos, nombre) a la izquierda y el
 * resumen con los botones fijo a la derecha. Idiomas y adsets van plegados,
 * porque en la mayoría de clonados no se tocan.
 *
 * Cuentas, campañas y píxeles salen de una copia en la base de datos de todos
 * los BMs: recargar la pantalla no llama a Meta. «Sincronizar con Meta» la
 * renueva. Usa la misma API y el mismo motor que el clonador clásico.
 */

function componerNombre(v: Omit<Nombre, "final">): string {
  const partes = [v.producto, v.geo, v.angulo, MARCADOR_PAGINA, fechaHoy()]
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  // Solo el marcador y la fecha no son un nombre.
  return partes.length > 2 ? partes.join("_") : "";
}

export function ClonerV2View({ puedeEscribir }: { puedeEscribir: boolean }) {
  const c = useCatalogo();
  const o = useOrigen(c.cuentas, c.version);
  const d = useDestinos(c.cuentas);
  const [nombre, setNombre] = useState<Nombre>({ producto: "", geo: "", angulo: "", final: "" });
  const [abierto, setAbierto] = useState<Record<string, boolean>>({});
  const [recientes, setRecientes] = useState<Reciente[]>([]);
  const [versionCola, setVersionCola] = useState(0);
  const [encolando, setEncolando] = useState(false);
  const { confirmar, dialogo } = useConfirm();
  const recordada = useRef(false);

  useEffect(() => {
    const prefs = leerPrefs();
    const partes = { producto: prefs.producto ?? "", geo: prefs.geo ?? "", angulo: prefs.angulo ?? "" };
    Promise.all([d.cargarFanpages(), leerContexto()]).then(([paginas, ctx]) => {
      // Lo recordado se aplica tras montar: en el servidor no hay localStorage.
      setNombre((n) => (n.producto || n.geo || n.angulo || n.final ? n : { ...partes, final: componerNombre(partes) }));
      const usadas = new Set(ctx?.paginasUsadas ?? []);
      if (ctx) setRecientes(ctx.recientes);
      d.setUsadas(usadas);
      // Si ya se añadió algún destino mientras cargaban, se le asigna ahora.
      if (paginas.length) d.sortearTodas(paginas, usadas);
    });
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La cuenta de origen de la última vez, en cuanto llegan las cuentas.
  useEffect(() => {
    if (recordada.current || !c.cuentas.length) return;
    recordada.current = true;
    o.recordar(leerPrefs().cuentaOrigen ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.cuentas]);

  function sincronizar() {
    c.sincronizar();
    d.contarAnuncios();
  }

  function cambiarParte(parte: "producto" | "geo" | "angulo", valor: string) {
    const v = { ...nombre, [parte]: valor };
    setNombre({ ...v, final: componerNombre(v) });
    guardarPrefs({ [parte]: valor });
  }

  const nombreCuenta = (id: string) => c.cuentas.find((x) => x.id === id)?.nombre ?? id;

  function repetir(r: Reciente) {
    o.repetir(r);
    const perdidas = d.repetir(r.destinos.map((x) => x.cuenta));
    if (perdidas) toast.warning(`${perdidas} cuenta(s) de destino ya no están activas o no se han sincronizado.`);
    // El nombre de entonces con la fecha de hoy.
    if (r.nombre_campana) {
      setNombre((n) => ({ ...n, final: r.nombre_campana.replace(/\d{8}(?!.*\d{8})/, fechaHoy()) }));
    }
    toast.success("Configuración cargada. Revisa y pulsa Clonar.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const prevision = useMemo(
    () => calcularPrevision(o.campana, d.destinos.length, o.ajustes, o.extra, o.estructura),
    [o.campana, d.destinos.length, o.ajustes, o.extra, o.estructura],
  );

  async function lanzar(dryRun: boolean) {
    if (d.sinPagina.length) {
      toast.error(`${d.sinPagina.length} destino(s) sin página. Elige una o «Mantener la página del origen».`);
      return;
    }
    if (!dryRun && !(await confirmar(textoConfirmacion(o, d.destinos.length, prevision)))) return;

    setEncolando(true);
    try {
      await post<{ trabajo: string }>("clonar", cuerpoClonado(o, d.destinos, nombre.final, dryRun));
      setVersionCola((v) => v + 1);
      setAbierto((a) => ({ ...a, cola: true }));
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

  const alternar = (k: string) => setAbierto((a) => ({ ...a, [k]: !a[k] }));
  const n = resumenEditor(o.editor);
  const destinoEditor = {
    alias: o.alias,
    cuentas: d.destinos.map((x) => x.cuenta.id),
    aliases: Object.fromEntries(d.destinos.map((x) => [x.cuenta.id, x.cuenta.alias])),
  };
  const sinCampana = "elige una campaña";
  const sinDatos = Boolean(c.catalogo && !c.catalogo.sincronizado && !c.cuentas.length);

  return (
    <div className="space-y-4">
      <BarraSync
        catalogo={c.catalogo}
        recuentoPaginas={d.ultimoRecuento}
        contandoPaginas={d.contando}
        onSincronizar={sincronizar}
      />

      <Recientes recientes={recientes} nombreCuenta={nombreCuenta} onRepetir={repetir} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          <PasoOrigen o={o} cuentas={c.cuentas} sinDatos={sinDatos} />
          <PasoDestinos d={d} />
          <PasoNombre
            nombre={nombre}
            onParte={cambiarParte}
            onFinal={(final) => setNombre((v) => ({ ...v, final }))}
          />

          <Plegable
            titulo="Vídeos y textos por idioma"
            resumen={
              !o.campana
                ? sinCampana
                : n.textos || n.videos
                  ? `${n.videos} vídeo(s) y ${n.textos} texto(s) cambiados`
                  : "sin cambios"
            }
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
        </div>

        <aside className="sticky bottom-2 z-20 lg:top-4 lg:bottom-auto">
          <Resumen
            requisitos={[
              {
                texto: o.campana
                  ? o.campana.campana.nombre
                  : o.cargandoCampana
                    ? "Leyendo la campaña…"
                    : "Elige la campaña de origen",
                hecho: Boolean(o.campana),
              },
              {
                texto: d.destinos.length
                  ? d.sinPagina.length
                    ? `${d.sinPagina.length} destino(s) sin página`
                    : `${d.destinos.length} cuenta(s) de destino`
                  : "Añade cuentas de destino",
                hecho: d.destinos.length > 0 && !d.sinPagina.length,
              },
            ]}
            prevision={prevision}
            activo={puedeEscribir && Boolean(o.campana) && d.destinos.length > 0}
            encolando={encolando}
            onLanzar={lanzar}
          />
        </aside>
      </div>
      {dialogo}
    </div>
  );
}
