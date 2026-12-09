"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { get, listarTrabajos, type EstadoTrabajo, type TrabajoEnCola } from "./api";

export const esViva = (t: TrabajoEnCola) => t.estado === "en cola" || t.estado === "en curso";

/**
 * La cola del clonador, para la lista de Trabajos y el panel flotante.
 *
 * De lo que está en curso trae además el registro, que es de donde sale la
 * fase y el progreso. Lo terminado se pide al abrirlo (`pedirDetalle`).
 *
 * `atento`: la lista se está viendo; si no, basta con enterarse de que algo
 * terminó (para el sonido y el contador del botón) y se pregunta menos.
 */
export function useClonaciones({ activo, atento }: { activo: boolean; atento: boolean }) {
  const [lista, setLista] = useState<TrabajoEnCola[] | null>(null);
  const [detalles, setDetalles] = useState<Record<string, EstadoTrabajo>>({});
  /** Cuándo llegó la lista: el «ahora» con el que se calculan los «hace N min». */
  const [ahora, setAhora] = useState(0);
  const abiertos = useRef(new Set<string>());
  const atentoRef = useRef(atento);
  const despertar = useRef<() => void>(() => { });

  const traerDetalle = useCallback(async (id: string) => {
    try {
      const d = await get<EstadoTrabajo>("trabajo", { id });
      setDetalles(prev => ({ ...prev, [id]: d }));
    } catch { /* se reintenta en la siguiente vuelta */ }
  }, []);

  const refrescar = useCallback(async (): Promise<TrabajoEnCola[]> => {
    try {
      const nueva = await listarTrabajos();
      setLista(nueva);
      setAhora(Date.now());
      if (atentoRef.current) {
        const ids = new Set([...nueva.filter(esViva).map(t => t.id), ...abiertos.current]);
        await Promise.all([...ids].map(traerDetalle));
      }
      return nueva;
    } catch {
      return [];
    }
  }, [traerDetalle]);

  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    let reloj: ReturnType<typeof setTimeout>;
    // Con la pestaña oculta solo se pregunta si había algo en marcha, para
    // enterarse (y avisar) de cuándo termina.
    let habiaEnMarcha = false;
    const vuelta = async () => {
      const mirar = document.visibilityState === "visible" || habiaEnMarcha;
      const nueva = mirar ? await refrescar() : null;
      if (!vivo) return;
      const enMarcha = nueva ? nueva.some(esViva) : habiaEnMarcha;
      habiaEnMarcha = enMarcha;
      const ms = atentoRef.current ? (enMarcha ? 3_000 : 30_000) : (enMarcha ? 8_000 : 60_000);
      reloj = setTimeout(vuelta, ms);
    };
    despertar.current = () => { clearTimeout(reloj); void vuelta(); };
    reloj = setTimeout(vuelta, 0);
    return () => { vivo = false; clearTimeout(reloj); };
  }, [activo, refrescar]);

  useEffect(() => {
    const antes = atentoRef.current;
    atentoRef.current = atento;
    if (atento && !antes) despertar.current();
  }, [atento]);

  /** Al desplegar una fila: su registro, y que se siga trayendo mientras esté abierta. */
  const pedirDetalle = useCallback((id: string, abierto: boolean) => {
    if (abierto) { abiertos.current.add(id); void traerDetalle(id); }
    else abiertos.current.delete(id);
  }, [traerDetalle]);

  const refrescarYa = useCallback(() => despertar.current(), []);

  return { lista, detalles, ahora, refrescar: refrescarYa, pedirDetalle };
}
