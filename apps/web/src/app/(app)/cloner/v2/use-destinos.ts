"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { CuentaMeta } from "../api";
import { estadoPagina, sortearPagina, type Fanpage } from "./fanpages";
import { cargarCuentas } from "./use-origen";
import type { Destino } from "./tipos";

/** Páginas ya asignadas a otros destinos de este clonado. */
export function ocupadasPorOtros(lista: Destino[], cuenta: string): Set<string> {
  return new Set(
    lista.filter((d) => d.cuenta.id !== cuenta && d.pagina).map((d) => d.pagina!.id),
  );
}

/**
 * Destinos del clonado y el reparto de páginas.
 *
 * Las páginas salen de la sección Fanpages (`/api/fanpages`). Cada destino en
 * automático recibe al azar una libre; `usadas` son las de clonados de los
 * últimos 30 días, que nacen en PAUSED y el recuento puede no haber visto aún.
 */
export function useDestinos() {
  const [alias, setAlias] = useState("");
  const [otroBm, setOtroBm] = useState(false);
  const [cuentas, setCuentas] = useState<CuentaMeta[]>([]);
  const [destinos, setDestinos] = useState<Destino[]>([]);
  const [fanpages, setFanpages] = useState<Fanpage[]>([]);
  const [usadas, setUsadas] = useState<Set<string>>(new Set());
  const [aviso, setAviso] = useState("");
  const [contando, setContando] = useState(false);

  async function cargarFanpages(): Promise<Fanpage[]> {
    try {
      const res = await fetch("/api/fanpages", { cache: "no-store" });
      const json = (await res.json()) as { pages?: Fanpage[]; error?: string };
      if (!res.ok || !json.pages) {
        setAviso(json.error || "No se pudieron leer las fanpages.");
        return [];
      }
      setFanpages(json.pages);
      setAviso("");
      return json.pages;
    } catch {
      setAviso("No se pudieron leer las fanpages.");
      return [];
    }
  }

  function sorteada(d: Destino, lista: Destino[], paginas = fanpages, u = usadas, excluir = ""): Destino {
    const r = sortearPagina(paginas, d.cuenta.business, u, ocupadasPorOtros(lista, d.cuenta.id), excluir);
    return r
      ? { ...d, modo: "auto", pagina: { id: r.pagina.id, nombre: r.pagina.name }, otroBm: r.otroBm }
      : { ...d, modo: "auto", pagina: null, otroBm: false };
  }

  /** Vuelve a sortear todos los destinos en automático, sin repetir página. */
  function sortearTodas(paginas = fanpages, u = usadas) {
    setDestinos((lista) => {
      const salida = lista.map((d) => (d.modo === "auto" ? { ...d, pagina: null } : d));
      for (let i = 0; i < salida.length; i++) {
        if (salida[i].modo === "auto") salida[i] = sorteada(salida[i], salida, paginas, u);
      }
      return salida;
    });
  }

  function anadir(id: string) {
    const cuenta = cuentas.find((c) => c.id === id);
    if (!cuenta || destinos.some((d) => d.cuenta.id === id)) return;
    const nuevo: Destino = { cuenta, modo: "auto", pagina: null, otroBm: false, pixel: "" };
    setDestinos((lista) => [...lista, sorteada(nuevo, lista)]);
  }

  function quitar(id: string) {
    setDestinos((lista) => lista.filter((d) => d.cuenta.id !== id));
  }

  function cambiar(id: string, cambio: Partial<Destino>) {
    setDestinos((lista) => lista.map((d) => (d.cuenta.id === id ? { ...d, ...cambio } : d)));
  }

  function otra(id: string) {
    setDestinos((lista) =>
      lista.map((d) => (d.cuenta.id === id ? sorteada(d, lista, fanpages, usadas, d.pagina?.id ?? "") : d)),
    );
  }

  /** Elegida a mano en el buscador de páginas. */
  function elegir(id: string, p: Fanpage) {
    setDestinos((lista) =>
      lista.map((d) =>
        d.cuenta.id === id
          ? {
              ...d,
              modo: "manual",
              pagina: { id: p.id, nombre: p.name },
              otroBm: Boolean(d.cuenta.business && p.bm?.name !== d.cuenta.business),
            }
          : d,
      ),
    );
  }

  async function elegirToken(a: string, lista?: CuentaMeta[]) {
    setAlias(a);
    setDestinos([]);
    setCuentas(lista ?? (await cargarCuentas(a)));
  }

  /** Pone los destinos de un clonado reciente, con páginas sorteadas de nuevo. */
  async function repetir(a: string, ids: string[], mismoToken: CuentaMeta[] | null) {
    setAlias(a);
    const lc = mismoToken ?? (await cargarCuentas(a));
    setCuentas(lc);
    const nuevos: Destino[] = [];
    for (const id of ids) {
      const cuenta = lc.find((c) => c.id === id);
      if (cuenta) nuevos.push(sorteada({ cuenta, modo: "auto", pagina: null, otroBm: false, pixel: "" }, nuevos));
    }
    setDestinos(nuevos);
    return ids.length - nuevos.length;
  }

  /** Lanza el recuento de anuncios de Fanpages, espera a que acabe y re-sortea. */
  async function contarAnuncios() {
    setContando(true);
    try {
      const res = await fetch("/api/fanpages/ads/sync", { method: "POST" });
      const json = (await res.json()) as { jobId?: string; error?: string };
      if (!json.jobId) throw new Error(json.error || "No se pudo lanzar el recuento");
      toast.info("Contando anuncios por página. Tarda unos minutos…");
      for (let i = 0; i < 180; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const r = await fetch(`/api/jobs/${json.jobId}`, { cache: "no-store" }).catch(() => null);
        const j = r && r.ok ? ((await r.json()) as { job?: { status?: string } }) : null;
        const estado = j?.job?.status;
        if (estado && !["pending", "processing"].includes(estado)) break;
      }
      const paginas = await cargarFanpages();
      if (paginas.length) sortearTodas(paginas);
      toast.success("Recuento de anuncios actualizado");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo contar");
    } finally {
      setContando(false);
    }
  }

  /** Tras clonar: esas páginas dejan de estar libres para el siguiente. */
  function marcarUsadas() {
    setUsadas((u) => {
      const s = new Set(u);
      for (const d of destinos) if (d.modo !== "origen" && d.pagina) s.add(d.pagina.id);
      return s;
    });
  }

  const sinPagina = destinos.filter((d) => d.modo !== "origen" && !d.pagina);
  const libres = useMemo(
    () => fanpages.filter((p) => estadoPagina(p, usadas).libre).length,
    [fanpages, usadas],
  );
  const ultimoRecuento = useMemo(() => {
    const fechas = fanpages.map((p) => p.adsSyncedAt).filter(Boolean) as string[];
    return fechas.sort().at(-1) ?? null;
  }, [fanpages]);
  const sinPausados = fanpages.length > 0 && fanpages.every((p) => p.pausedAds == null);

  return {
    alias, otroBm, setOtroBm, cuentas, destinos, fanpages, usadas, setUsadas, aviso, contando,
    sinPagina, libres, ultimoRecuento, sinPausados,
    cargarFanpages, sortearTodas, anadir, quitar, cambiar, otra, elegir, elegirToken, repetir,
    contarAnuncios, marcarUsadas,
  };
}

export type Destinos = ReturnType<typeof useDestinos>;
