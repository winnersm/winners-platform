"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { coincide, estadoPagina, type Fanpage } from "./fanpages";

export interface OpcionBuscador {
  id: string;
  titulo: string;
  /** Texto gris a la derecha (ID, estado…). También se busca en él. */
  detalle?: string;
  /** Segunda línea pequeña (BM, nº de campañas…). También se busca. */
  sub?: string;
}

/**
 * Campo con buscador: se escribe y la lista se filtra por nombre, ID o detalle.
 * Se maneja con teclado (↑ ↓ Enter Esc) y, con `multiple`, se queda abierto
 * tras elegir para añadir varias seguidas.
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
  multiple,
  vacio = "Nada coincide.",
  autoFocus,
}: {
  opciones: OpcionBuscador[];
  /** Lo que se ve con el campo cerrado. */
  textoElegido: string;
  onElegir: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  libre?: { etiqueta: (texto: string) => string; valido: (texto: string) => boolean };
  multiple?: boolean;
  vacio?: string;
  autoFocus?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [activa, setActiva] = useState(0);
  const lista = useRef<HTMLDivElement>(null);

  const filtradas = useMemo(() => {
    const palabras = texto.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const salida = palabras.length
      ? opciones.filter((o) => {
          const todo = `${o.titulo} ${o.id} ${o.detalle ?? ""} ${o.sub ?? ""}`.toLowerCase();
          return palabras.every((p) => todo.includes(p));
        })
      : opciones;
    return salida.slice(0, 80);
  }, [opciones, texto]);

  const usarLibre = Boolean(
    libre && texto.trim() && libre.valido(texto.trim()) && !filtradas.some((o) => o.id === texto.trim()),
  );
  const total = filtradas.length + (usarLibre ? 1 : 0);

  useEffect(() => {
    lista.current?.querySelector<HTMLElement>(`[data-i="${activa}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activa]);

  function elegir(id: string) {
    onElegir(id);
    setTexto("");
    setActiva(0);
    if (!multiple) setAbierto(false);
  }

  function elegirActiva() {
    if (usarLibre && activa === 0) elegir(texto.trim());
    else {
      const o = filtradas[activa - (usarLibre ? 1 : 0)];
      if (o) elegir(o.id);
    }
  }

  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={abierto ? texto : textoElegido}
        placeholder={abierto && textoElegido ? textoElegido : placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        className="h-10 pl-8"
        onFocus={() => {
          setTexto("");
          setActiva(0);
          setAbierto(true);
        }}
        onBlur={() => setAbierto(false)}
        onChange={(e) => {
          setTexto(e.target.value);
          setActiva(0);
          setAbierto(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiva((i) => Math.min(i + 1, Math.max(total - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiva((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            elegirActiva();
          } else if (e.key === "Escape") {
            setAbierto(false);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      {abierto && (
        <div
          ref={lista}
          className="absolute z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg animate-in fade-in-0 zoom-in-95"
          // Que el clic no quite el foco al campo antes de elegir.
          onMouseDown={(e) => e.preventDefault()}
        >
          {usarLibre && (
            <button
              type="button"
              data-i={0}
              className={`flex w-full rounded-md px-2 py-1.5 text-left text-sm ${activa === 0 ? "bg-accent" : ""}`}
              onMouseEnter={() => setActiva(0)}
              onClick={() => elegir(texto.trim())}
            >
              {libre!.etiqueta(texto.trim())}
            </button>
          )}
          {filtradas.map((o, n) => {
            const i = n + (usarLibre ? 1 : 0);
            return (
              <button
                key={o.id}
                type="button"
                data-i={i}
                className={`flex w-full flex-col rounded-md px-2 py-1.5 text-left text-sm ${activa === i ? "bg-accent" : ""}`}
                onMouseEnter={() => setActiva(i)}
                onClick={() => elegir(o.id)}
              >
                <span className="flex w-full items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate">{o.titulo}</span>
                  {o.detalle && (
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{o.detalle}</span>
                  )}
                </span>
                {o.sub && <span className="truncate text-xs text-muted-foreground">{o.sub}</span>}
              </button>
            );
          })}
          {!total && <p className="px-2 py-1.5 text-sm text-muted-foreground">{vacio}</p>}
        </div>
      )}
    </div>
  );
}

/** Sección plegable con un resumen de lo que hay dentro. */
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
  // Se monta al abrirlo la primera vez y luego se queda: así cerrar anima y
  // volver a abrir no pierde lo que había (scroll, campos a medias).
  const [visto, setVisto] = useState(abierto);
  if (abierto && !visto) setVisto(true);
  return (
    <section className="rounded-xl border bg-card">
      <button
        type="button"
        onClick={onAlternar}
        aria-expanded={abierto}
        className="flex w-full items-center gap-2 rounded-xl px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <ChevronRight
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${abierto ? "rotate-90" : ""}`}
        />
        <span className="text-sm font-medium">{titulo}</span>
        <span
          className={`min-w-0 flex-1 truncate text-right text-xs ${aviso ? "text-amber-700" : "text-muted-foreground"}`}
        >
          {resumen}
        </span>
      </button>
      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-out ${abierto ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="overflow-hidden">
          {visto && <div className="border-t px-4 py-4">{children}</div>}
        </div>
      </div>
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
