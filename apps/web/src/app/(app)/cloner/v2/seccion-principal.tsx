"use client";

import { Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { aMoneda, alElegir, MARCADOR_PAGINA, type TokenInfo } from "../api";
import { Buscador } from "./piezas";
import type { Origen } from "./use-origen";
import type { Destinos } from "./use-destinos";

export interface Nombre {
  producto: string;
  geo: string;
  angulo: string;
  final: string;
}

/** Lo imprescindible para clonar: origen, destinos y nombre. */
export function SeccionPrincipal({
  o,
  d,
  nombre,
  onParte,
  onFinal,
  onTokenOrigen,
  onTokenDestino,
  onOtroBm,
}: {
  o: Origen;
  d: Destinos;
  nombre: Nombre;
  onParte: (parte: "producto" | "geo" | "angulo", valor: string) => void;
  onFinal: (valor: string) => void;
  onTokenOrigen: (alias: string) => void;
  onTokenDestino: (alias: string) => void;
  onOtroBm: (activo: boolean) => void;
}) {
  const campanaElegida = o.campanas.find((c) => c.id === o.campanaId);
  const variosTokens = o.tokens.length > 1;

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <div>
        <Label className="mb-1.5 block">Campaña de origen</Label>
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Buscador
            opciones={o.cuentas.map((c) => ({ id: c.id, titulo: c.nombre, detalle: c.id }))}
            textoElegido={o.cuentas.find((c) => c.id === o.cuenta)?.nombre ?? ""}
            onElegir={o.elegirCuenta}
            placeholder="Cuenta (nombre o act_…)"
          />
          <Buscador
            opciones={o.campanas.map((c) => ({ id: c.id, titulo: c.nombre, detalle: c.estado }))}
            textoElegido={campanaElegida?.nombre ?? o.campana?.campana.nombre ?? o.campanaId}
            onElegir={(id) => o.elegirCampana(id)}
            placeholder={
              o.cargandoCampanas
                ? "Cargando campañas…"
                : o.cuenta
                  ? "Busca la campaña o pega su ID"
                  : "Pega el ID de la campaña o elige antes la cuenta"
            }
            libre={{
              valido: (t) => /^\d{6,}$/.test(t),
              etiqueta: (t) => `Usar la campaña con ID ${t}`,
            }}
          />
        </div>
        {variosTokens && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span>Token:</span>
            <SelectorToken tokens={o.tokens} valor={o.alias} onChange={onTokenOrigen} />
          </div>
        )}

        {o.cargandoCampana && (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            {o.avance || "Leyendo la campaña en Meta…"} Puedes ir eligiendo los destinos.
          </p>
        )}
        {o.campana && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary">{o.campana.campana.objetivo}</Badge>
            <Badge variant="outline">{o.campana.campana.estado}</Badge>
            <span className="text-muted-foreground">
              {o.campana.adsets.length} adset(s) · {o.campana.ads.length} anuncio(s) ·{" "}
              {o.campana.campana.cbo
                ? `CBO ${aMoneda(o.campana.campana.presupuesto)}/día`
                : "presupuesto por adset"}
            </span>
          </div>
        )}
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <Label>Cuentas de destino</Label>
          {variosTokens && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={d.otroBm} onChange={(e) => onOtroBm(e.target.checked)} />
              Destino en otro BM
            </label>
          )}
        </div>
        {d.otroBm && (
          <div className="mb-2">
            <SelectorToken tokens={o.tokens} valor={d.alias} onChange={onTokenDestino} ancho />
          </div>
        )}
        <Buscador
          opciones={d.cuentas
            .filter((c) => !d.destinos.some((x) => x.cuenta.id === c.id))
            .map((c) => ({ id: c.id, titulo: c.nombre, detalle: c.id }))}
          textoElegido=""
          onElegir={d.anadir}
          placeholder="Añadir cuenta (nombre o act_…)"
        />
        {d.destinos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {d.destinos.map((x) => (
              <span
                key={x.cuenta.id}
                className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 py-1 pr-1 pl-2 text-sm"
              >
                {x.cuenta.nombre}
                <span className="text-xs text-muted-foreground">
                  · {x.modo === "origen" ? "página del origen" : (x.pagina?.nombre ?? "sin página")}
                </span>
                <button
                  type="button"
                  onClick={() => d.quitar(x.cuenta.id)}
                  className="rounded p-0.5 hover:bg-accent"
                  aria-label={`Quitar ${x.cuenta.nombre}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div>
        <Label className="mb-1.5 block">Nombre de la campaña</Label>
        <div className="grid gap-2 sm:grid-cols-[repeat(3,minmax(0,8rem))_minmax(0,1fr)]">
          <Input value={nombre.producto} onChange={(e) => onParte("producto", e.target.value)} placeholder="Producto" />
          <Input value={nombre.geo} onChange={(e) => onParte("geo", e.target.value)} placeholder="GEO" />
          <Input value={nombre.angulo} onChange={(e) => onParte("angulo", e.target.value)} placeholder="Ángulo" />
          <Input
            value={nombre.final}
            onChange={(e) => onFinal(e.target.value)}
            placeholder="vacío = mantener el nombre original"
            className="font-mono text-sm"
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          <code>{MARCADOR_PAGINA}</code> se cambia por la página de cada destino y la fecha es la
          de hoy. Producto, GEO y ángulo se recuerdan para la próxima vez.
        </p>
      </div>
    </section>
  );
}

function SelectorToken({
  tokens,
  valor,
  onChange,
  ancho,
}: {
  tokens: TokenInfo[];
  valor: string;
  onChange: (alias: string) => void;
  ancho?: boolean;
}) {
  return (
    <Select value={valor} onValueChange={alElegir(onChange)}>
      <SelectTrigger size="sm" className={ancho ? "w-full md:w-72" : "h-7 w-56 text-xs"}>
        <SelectValue>{tokens.find((t) => t.alias === valor)?.nombre ?? "—"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {tokens.map((t) => (
          <SelectItem key={t.alias} value={t.alias}>
            {t.nombre}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
