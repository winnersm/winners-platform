"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { coincide, estadoPagina, type Fanpage } from "./fanpages";

export interface OpcionBuscador {
  id: string;
  titulo: string;
  detalle?: string;
}

/**
 * Campo con buscador: se escribe y la lista se filtra por nombre, ID o detalle.
 * Sustituye a los desplegables largos de la v1, donde había que hacer scroll
 * entre decenas de cuentas o campañas para encontrar una.
 *
 * `libre` permite usar lo escrito tal cual (por ejemplo, un ID de campaña
 * pegado que no está en la lista).
 */
export function Buscador({
  opciones,
  textoElegido,
  onElegir,
  placeholder,
  disabled,
  libre,
}: {
  opciones: OpcionBuscador[];
  /** Lo que se ve con el campo cerrado. */
  textoElegido: string;
  onElegir: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  libre?: { etiqueta: (texto: string) => string; valido: (texto: string) => boolean };
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");

  const filtradas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    const lista = t
      ? opciones.filter(
          (o) =>
            o.titulo.toLowerCase().includes(t) ||
            o.id.toLowerCase().includes(t) ||
            (o.detalle ?? "").toLowerCase().includes(t),
        )
      : opciones;
    return lista.slice(0, 60);
  }, [opciones, texto]);

  const usarLibre =
    libre && texto.trim() && libre.valido(texto.trim()) && !filtradas.some((o) => o.id === texto.trim());

  function elegir(id: string) {
    onElegir(id);
    setTexto("");
    setAbierto(false);
  }

  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={abierto ? texto : textoElegido}
        placeholder={placeholder}
        disabled={disabled}
        className="pl-8"
        onFocus={() => {
          setTexto("");
          setAbierto(true);
        }}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (usarLibre) elegir(texto.trim());
            else if (filtradas[0]) elegir(filtradas[0].id);
          }
          if (e.key === "Escape") setAbierto(false);
        }}
      />
      {abierto && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border bg-popover p-1 shadow-md">
          {usarLibre && (
            <button
              type="button"
              className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onMouseDown={(e) => {
                e.preventDefault();
                elegir(texto.trim());
              }}
            >
              {libre!.etiqueta(texto.trim())}
            </button>
          )}
          {filtradas.map((o) => (
            <button
              key={o.id}
              type="button"
              className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onMouseDown={(e) => {
                e.preventDefault();
                elegir(o.id);
              }}
            >
              <span className="min-w-0 flex-1 truncate">{o.titulo}</span>
              {o.detalle && (
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{o.detalle}</span>
              )}
            </button>
          ))}
          {!filtradas.length && !usarLibre && (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">Nada coincide.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Sección plegada con un resumen de lo que hay dentro. */
export function Plegable({
  titulo,
  resumen,
  abierto,
  onAlternar,
  aviso,
  children,
}: {
  titulo: string;
  resumen: string;
  abierto: boolean;
  onAlternar: () => void;
  aviso?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={onAlternar}
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
      >
        {abierto ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="text-sm font-medium">{titulo}</span>
        <span
          className={`min-w-0 flex-1 truncate text-right text-xs ${
            aviso ? "text-amber-700" : "text-muted-foreground"
          }`}
        >
          {resumen}
        </span>
      </button>
      {abierto && <div className="border-t px-4 py-4">{children}</div>}
    </section>
  );
}

/**
 * Elegir a mano la página de un destino, buscando por nombre o ID. Por defecto
 * enseña solo las libres; se puede ver todas para escoger una ocupada a
 * sabiendas.
 */
export function SelectorFanpage({
  abierto,
  cuenta,
  paginas,
  usadas,
  ocupadasAqui,
  onElegir,
  onCerrar,
}: {
  abierto: boolean;
  cuenta: string;
  paginas: Fanpage[];
  usadas: Set<string>;
  ocupadasAqui: Set<string>;
  onElegir: (p: Fanpage) => void;
  onCerrar: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [todas, setTodas] = useState(false);

  const lista = useMemo(() => {
    return paginas
      .filter((p) => coincide(p, texto))
      .map((p) => ({ p, estado: estadoPagina(p, usadas, ocupadasAqui) }))
      .filter((x) => todas || x.estado.libre)
      .sort((a, b) => a.p.name.localeCompare(b.p.name, "es", { numeric: true }))
      .slice(0, 200);
  }, [paginas, texto, todas, usadas, ocupadasAqui]);

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Página para {cuenta}</DialogTitle>
          <DialogDescription>
            Salen de la sección Fanpages. Busca por nombre o por ID.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Nombre o ID de la página"
              className="pl-8"
            />
          </div>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={todas}
              onChange={(e) => setTodas(e.target.checked)}
            />
            Ver también las ocupadas
          </label>
        </div>

        <div className="max-h-[55vh] space-y-1 overflow-y-auto">
          {!lista.length && (
            <p className="p-2 text-sm text-muted-foreground">
              {todas ? "Ninguna página coincide." : "Ninguna página libre coincide."}
            </p>
          )}
          {lista.map(({ p, estado }) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onElegir(p)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            >
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.id}</span>
              {p.bm && (
                <span className="hidden max-w-40 shrink-0 truncate text-xs text-muted-foreground sm:inline">
                  {p.bm.name}
                </span>
              )}
              {estado.libre ? (
                <Badge variant="secondary" className="shrink-0 text-xs">libre</Badge>
              ) : (
                <Badge variant="outline" className="shrink-0 text-xs text-amber-700">
                  {estado.motivo}
                </Badge>
              )}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
