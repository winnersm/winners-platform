"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Dices, Loader2, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { alElegir, get, type Opcion } from "../api";
import { SelectorFanpage } from "./piezas";
import { ocupadasPorOtros, type Destinos } from "./use-destinos";

const fecha = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" });

/** Página y píxel de cada destino, con el reparto automático de páginas libres. */
export function PanelPaginas({ d }: { d: Destinos }) {
  const [eligiendo, setEligiendo] = useState<string | null>(null);
  const destinoEligiendo = d.destinos.find((x) => x.cuenta.id === eligiendo);

  return (
    <>
      {d.aviso ? (
        <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {d.aviso} Sin la lista de Fanpages, cada destino mantiene la página del origen.
        </p>
      ) : (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {d.libres} de {d.fanpages.length} páginas libres: sin anuncios activos ni pausados,
            publicadas, con permiso para anunciar y sin usar en clonados de los últimos 30 días.
          </span>
          <span>Recuento: {d.ultimoRecuento ? fecha(d.ultimoRecuento) : "nunca"}</span>
          <Button size="xs" variant="outline" onClick={d.contarAnuncios} disabled={d.contando}>
            {d.contando ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            Actualizar recuento
          </Button>
          {d.destinos.length > 1 && (
            <Button size="xs" variant="outline" onClick={() => d.sortearTodas()}>
              <Dices className="h-3 w-3" /> Sortear todas
            </Button>
          )}
        </div>
      )}
      {d.sinPausados && !d.aviso && (
        <p className="mb-3 flex items-center gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          El último recuento no incluye los anuncios pausados. Actualízalo para no repartir
          páginas con campañas pausadas.
        </p>
      )}

      {!d.destinos.length && <p className="text-sm text-muted-foreground">Añade cuentas de destino arriba.</p>}
      <div className="space-y-2">
        {d.destinos.map((x) => (
          <div
            key={x.cuenta.id}
            className="grid items-center gap-2 rounded-lg border p-3 text-sm md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(0,14rem)]"
          >
            <div className="min-w-0">
              <p className="truncate font-medium">{x.cuenta.nombre}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">{x.cuenta.id}</p>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {x.modo === "origen" ? (
                <span className="text-muted-foreground">Mantiene la página del origen</span>
              ) : x.pagina ? (
                <span className="min-w-0 truncate">
                  {x.pagina.nombre}{" "}
                  <span className="font-mono text-xs text-muted-foreground">{x.pagina.id}</span>
                  {x.modo === "auto" && <Badge variant="secondary" className="ml-1.5 text-xs">al azar</Badge>}
                  {x.otroBm && (
                    <Badge
                      variant="outline"
                      className="ml-1.5 text-xs text-amber-700"
                      title="No es del BM de esta cuenta: comprueba que la cuenta puede usarla"
                    >
                      de otro BM
                    </Badge>
                  )}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5" /> No queda ninguna página libre
                </span>
              )}
              <div className="ml-auto flex gap-1">
                {!d.aviso && (
                  <>
                    <Button size="xs" variant="ghost" onClick={() => d.otra(x.cuenta.id)} title="Otra página libre al azar">
                      <Dices className="h-3 w-3" /> Otra
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEligiendo(x.cuenta.id)}>
                      <Search className="h-3 w-3" /> Elegir
                    </Button>
                  </>
                )}
                {x.modo !== "origen" && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => d.cambiar(x.cuenta.id, { modo: "origen", pagina: null, otroBm: false })}
                  >
                    Mantener la del origen
                  </Button>
                )}
              </div>
            </div>

            <PixelDestino
              alias={d.alias}
              cuenta={x.cuenta.id}
              valor={x.pixel}
              onChange={(pixel) => d.cambiar(x.cuenta.id, { pixel })}
            />
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Instagram: el de la página elegida, o la cuenta que la respalda, que se crea sola.
      </p>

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
    </>
  );
}

/** Píxel de un destino: el del origen salvo que se elija otro de esa cuenta. */
function PixelDestino({
  alias,
  cuenta,
  valor,
  onChange,
}: {
  alias: string;
  cuenta: string;
  valor: string;
  onChange: (v: string) => void;
}) {
  const [pixeles, setPixeles] = useState<Opcion[] | null>(null);

  useEffect(() => {
    let vivo = true;
    get<{ pixeles: Opcion[] }>("pixeles", { alias, cuenta })
      .then((r) => vivo && setPixeles(r.pixeles))
      .catch(() => vivo && setPixeles([]));
    return () => {
      vivo = false;
    };
  }, [alias, cuenta]);

  const MANTENER = "__mantener__";
  return (
    <Select value={valor || MANTENER} onValueChange={alElegir((v) => onChange(v === MANTENER ? "" : v))}>
      <SelectTrigger className="w-full" disabled={pixeles == null}>
        <SelectValue>
          {valor
            ? (pixeles?.find((p) => p.id === valor)?.nombre ?? valor)
            : pixeles == null
              ? "cargando píxeles…"
              : "píxel del origen"}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MANTENER}>píxel del origen</SelectItem>
        {(pixeles ?? []).map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.nombre || p.id}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
