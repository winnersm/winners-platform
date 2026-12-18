"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, Check, Dices, Loader2, MoreHorizontal, RefreshCw, Search, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { aMoneda, alElegir, MARCADOR_PAGINA } from "../api";
import { AvisoNoCopiables } from "../aviso-no-copiables";
import { haceCuanto } from "./catalogo";
import { Buscador, SelectorFanpage } from "./piezas";
import { ocupadasPorOtros, type Destinos } from "./use-destinos";
import type { Origen } from "./use-origen";
import type { CuentaCatalogo } from "./catalogo";
import type { Destino } from "./tipos";

export interface Nombre {
  producto: string;
  geo: string;
  angulo: string;
  final: string;
}

/** Tarjeta de un paso con su número, que se marca hecho al completarlo. */
export function Paso({
  n,
  titulo,
  hecho,
  extra,
  children,
}: {
  n: number;
  titulo: string;
  hecho: boolean;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors ${
            hecho ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground"
          }`}
        >
          {hecho ? <Check className="h-3.5 w-3.5" /> : n}
        </span>
        <h2 className="text-sm font-semibold">{titulo}</h2>
        <div className="ml-auto flex items-center gap-2">{extra}</div>
      </div>
      {children}
    </section>
  );
}

const opcionCuenta = (c: CuentaCatalogo) => ({
  id: c.id,
  titulo: c.nombre,
  detalle: c.id.replace(/^act_/, ""),
  sub: [c.bm, c.business && c.business !== c.bm ? c.business : "", `${c.campanas} campañas`]
    .filter(Boolean)
    .join(" · "),
});

// ─── 1. Origen ──────────────────────────────────────────────────────────────

export function PasoOrigen({ o, cuentas, sinDatos }: { o: Origen; cuentas: CuentaCatalogo[]; sinDatos: boolean }) {
  const elegida = o.campanas.find((c) => c.id === o.campanaId);

  return (
    <Paso n={1} titulo="Campaña de origen" hecho={Boolean(o.campana)}>
      <div className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Buscador
          opciones={cuentas.map(opcionCuenta)}
          textoElegido={o.cuentaInfo?.nombre ?? ""}
          onElegir={o.elegirCuenta}
          placeholder={sinDatos ? "Sincroniza para ver las cuentas" : "Cuenta (nombre, ID o BM)"}
          vacio="Ninguna cuenta coincide."
        />
        <Buscador
          opciones={o.campanas.map((c) => ({
            id: c.id,
            titulo: c.nombre,
            detalle: c.estado,
            sub: [c.objetivo, c.presupuesto ? `${aMoneda(c.presupuesto)}/día` : ""].filter(Boolean).join(" · "),
          }))}
          textoElegido={elegida?.nombre ?? o.campana?.campana.nombre ?? o.campanaId}
          onElegir={(id) => o.elegirCampana(id)}
          placeholder={
            o.cargandoCampanas
              ? "Cargando campañas…"
              : o.cuenta
                ? `Busca entre ${o.campanas.length} campañas o pega su ID`
                : "Elige la cuenta o pega el ID de la campaña"
          }
          libre={{ valido: (t) => /^\d{6,}$/.test(t), etiqueta: (t) => `Usar la campaña con ID ${t}` }}
          vacio={o.cuenta ? "Ninguna campaña coincide. Si es nueva, sincroniza o pega su ID." : "Elige antes la cuenta."}
        />
      </div>

      {o.cargandoCampana && !o.campana && (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span className="min-w-0 flex-1 truncate">
            {o.avance || "Leyendo la campaña…"}
          </span>
          <span className="hidden text-xs sm:inline">Puedes ir eligiendo los destinos.</span>
        </div>
      )}
      {o.campana && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm animate-in fade-in-0">
          <Badge variant="secondary">{o.campana.campana.objetivo}</Badge>
          <Badge variant="outline">{o.campana.campana.estado}</Badge>
          <span className="text-muted-foreground">
            {o.campana.adsets.length} adset(s) · {o.campana.ads.length} anuncio(s) ·{" "}
            {o.campana.campana.cbo ? `CBO ${aMoneda(o.campana.campana.presupuesto)}/día` : "presupuesto por adset"}
          </span>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            Leída {haceCuanto(o.leidaEn)}
            <Button
              size="xs"
              variant="ghost"
              onClick={o.actualizarCampana}
              disabled={o.cargandoCampana}
              title="Volver a leer esta campaña en Meta"
            >
              {o.cargandoCampana ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Sincronizar
            </Button>
          </span>
        </div>
      )}
      {o.campana && <AvisoNoCopiables ads={o.campana.ads} />}
    </Paso>
  );
}

// ─── 2. Destinos ────────────────────────────────────────────────────────────

export function PasoDestinos({ d }: { d: Destinos }) {
  const [eligiendo, setEligiendo] = useState<string | null>(null);
  const destinoEligiendo = d.destinos.find((x) => x.cuenta.id === eligiendo);

  return (
    <Paso
      n={2}
      titulo="Cuentas de destino"
      hecho={d.destinos.length > 0 && !d.sinPagina.length}
      extra={
        d.destinos.length > 1 && !d.aviso ? (
          <Button size="sm" variant="outline" onClick={() => d.sortearTodas()} className="group">
            <Dices className="h-3.5 w-3.5 transition-transform duration-300 group-active:rotate-180" />
            Sortear todas
          </Button>
        ) : null
      }
    >
      <Buscador
        multiple
        opciones={d.cuentas.filter((c) => !d.destinos.some((x) => x.cuenta.id === c.id)).map(opcionCuenta)}
        textoElegido=""
        onElegir={d.anadir}
        placeholder="Añadir cuentas (nombre, ID o BM). Puedes añadir varias seguidas."
        vacio="Ninguna cuenta coincide."
      />

      <p className="mt-2 text-xs text-muted-foreground">
        {d.aviso
          ? `${d.aviso} Sin la lista de Fanpages, cada destino mantiene la página del origen.`
          : `A cada cuenta se le asigna al azar una de las ${d.libres} páginas libres de la sección Fanpages (sin anuncios activos ni pausados, publicadas, con permiso para anunciar y sin usar en clonados de los últimos 30 días). Recuento de anuncios ${haceCuanto(d.ultimoRecuento)}.`}{" "}
        {!d.aviso && (
          <Link href="/meta/fanpages" className="underline underline-offset-2 hover:text-foreground">
            Ir a Fanpages
          </Link>
        )}
      </p>
      {d.sinPausados > 0 && !d.aviso && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          {d.sinPausados} página(s) sin anuncios activos no se reparten porque aún no se contaron sus
          anuncios pausados. Actualiza el recuento en la sección{" "}
          <Link href="/meta/fanpages" className="underline underline-offset-2">
            Fanpages
          </Link>
          .
        </p>
      )}

      {d.destinos.length > 0 && (
        <ul className="mt-3 divide-y rounded-lg border">
          {d.destinos.map((x) => (
            <FilaDestino
              key={x.cuenta.id}
              x={x}
              conFanpages={!d.aviso}
              onOtra={() => d.otra(x.cuenta.id)}
              onElegir={() => setEligiendo(x.cuenta.id)}
              onOrigen={() => d.cambiar(x.cuenta.id, { modo: "origen", pagina: null, otroBm: false })}
              onPixel={(pixel) => d.cambiar(x.cuenta.id, { pixel })}
              onQuitar={() => d.quitar(x.cuenta.id)}
            />
          ))}
        </ul>
      )}

      <SelectorFanpage
        key={eligiendo ?? "ninguno"}
        abierto={Boolean(destinoEligiendo)}
        cuenta={destinoEligiendo?.cuenta.nombre ?? ""}
        paginas={d.fanpages}
        usadas={d.usadas}
        ocupadasAqui={destinoEligiendo ? ocupadasPorOtros(d.destinos, destinoEligiendo.cuenta.id) : new Set()}
        onElegir={(p) => {
          if (eligiendo) d.elegir(eligiendo, p);
          setEligiendo(null);
        }}
        onCerrar={() => setEligiendo(null)}
      />
    </Paso>
  );
}

function FilaDestino({
  x,
  conFanpages,
  onOtra,
  onElegir,
  onOrigen,
  onPixel,
  onQuitar,
}: {
  x: Destino;
  conFanpages: boolean;
  onOtra: () => void;
  onElegir: () => void;
  onOrigen: () => void;
  onPixel: (pixel: string) => void;
  onQuitar: () => void;
}) {
  const MANTENER = "__mantener__";
  const pixeles = x.cuenta.pixeles ?? [];

  return (
    <li className="grid items-center gap-x-3 gap-y-2 p-3 text-sm animate-in fade-in-0 slide-in-from-top-1 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(0,10rem)_auto]">
      <div className="min-w-0">
        <p className="truncate font-medium">{x.cuenta.nombre}</p>
        <p className="truncate text-xs text-muted-foreground">{x.cuenta.bm}</p>
      </div>

      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          {x.modo === "origen" ? (
            <span className="text-muted-foreground">Página del origen</span>
          ) : x.pagina ? (
            <div className="flex max-w-full min-w-0 items-center gap-1.5">
              <span className="truncate">
                {x.pagina.nombre} <span className="font-mono text-xs text-muted-foreground">- {x.pagina.id}</span>
              </span>
              {x.modo === "auto" && (
                <span className="shrink-0 text-[11px] text-muted-foreground" title="Asignada al azar entre las libres">
                  (sorteada)
                </span>
              )}
              {x.otroBm && (
                <Badge
                  variant="outline"
                  className="shrink-0 text-[10px] text-amber-700"
                  title="No es del BM de esta cuenta: comprueba que la cuenta puede usarla"
                >
                  otro BM
                </Badge>
              )}
            </div>
          ) : (
            <span className="flex items-center gap-1 text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5" /> Sin página libre
            </span>
          )}
        </div>
        {conFanpages && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={onOtra}
              title="Otra página libre al azar: sin anuncios activos ni pausados"
              className="group shrink-0"
            >
              <Dices className="h-3.5 w-3.5 text-primary transition-transform duration-300 group-active:rotate-180" />
              Al azar
            </Button>
            <Button size="sm" variant="outline" onClick={onElegir} title="Elegir la página de la lista" className="shrink-0">
              <Search className="h-3.5 w-3.5" />
              Elegir
            </Button>
          </>
        )}
        {x.modo !== "origen" && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="icon-xs" variant="ghost" title="Más" />}>
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onOrigen}>Mantener la página del origen</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <Select value={x.pixel || MANTENER} onValueChange={alElegir((v) => onPixel(v === MANTENER ? "" : v))}>
        <SelectTrigger size="sm" className="w-full">
          <SelectValue>
            {x.pixel ? (pixeles.find((p) => p.id === x.pixel)?.nombre ?? x.pixel) : "Píxel del origen"}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={MANTENER}>Píxel del origen</SelectItem>
          {pixeles.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.nombre || p.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        size="icon-xs"
        variant="ghost"
        onClick={onQuitar}
        aria-label={`Quitar ${x.cuenta.nombre}`}
        className="justify-self-end"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </li>
  );
}

// ─── 3. Nombre ──────────────────────────────────────────────────────────────

export function PasoNombre({
  nombre,
  onParte,
  onFinal,
}: {
  nombre: Nombre;
  onParte: (parte: "producto" | "geo" | "angulo", valor: string) => void;
  onFinal: (valor: string) => void;
}) {
  return (
    <Paso n={3} titulo="Nombre de la campaña" hecho={Boolean(nombre.final.trim())} extra={<span className="text-xs text-muted-foreground">opcional</span>}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Input value={nombre.producto} onChange={(e) => onParte("producto", e.target.value)} placeholder="Producto" />
        <Input value={nombre.geo} onChange={(e) => onParte("geo", e.target.value)} placeholder="GEO" />
        <Input value={nombre.angulo} onChange={(e) => onParte("angulo", e.target.value)} placeholder="Ángulo" />
      </div>
      <Input
        value={nombre.final}
        onChange={(e) => onFinal(e.target.value)}
        placeholder="Vacío = mantener el nombre original"
        className="mt-2 font-mono text-sm"
      />
      <p className="mt-1.5 text-xs text-muted-foreground">
        <code>{MARCADOR_PAGINA}</code> se cambia por la página de cada destino y la fecha es la de hoy.
        Producto, GEO y ángulo se recuerdan.
      </p>
    </Paso>
  );
}
