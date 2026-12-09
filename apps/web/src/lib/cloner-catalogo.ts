import { prisma, type Prisma } from "@winners/db";
import { engine } from "@/lib/cloner-engine";

/**
 * Copia en la base de lo que el clonador v2 necesita de Meta: cuentas de todos
 * los Business Managers de la operación, sus píxeles, sus campañas y el detalle
 * de las campañas ya leídas.
 *
 * Abrir o recargar el clonador lee de aquí y no llama a Meta. Solo «Sincronizar
 * con Meta» vuelve a pedirlo todo, en segundo plano y guardando el avance, para
 * que la pantalla pueda enseñarlo y la petición no choque con los 100 s de
 * Cloudflare. Se guarda en `cloner.CloneCache`, la tabla de caché del motor.
 */

export interface PixelCatalogo {
  id: string;
  nombre: string;
}

export interface CuentaCatalogo {
  id: string;
  nombre: string;
  moneda: string;
  business: string;
  /** Business Manager de Ajustes con el que se llega a la cuenta. */
  alias: string;
  bm: string;
  pixeles: PixelCatalogo[];
  campanas: number;
}

export interface EstadoSync {
  corriendo: boolean;
  inicio: string | null;
  fin: string | null;
  avance: string;
  hechas: number;
  total: number;
  error: string;
  fallos: string[];
}

export interface Catalogo {
  cuentas: CuentaCatalogo[];
  /** Cuándo terminó la última sincronización completa. */
  sincronizado: string | null;
  sync: EstadoSync;
}

export interface CampanaCatalogo {
  id: string;
  nombre: string;
  estado: string;
  objetivo: string;
  presupuesto: string | number;
}

const SYNC_VACIO: EstadoSync = {
  corriendo: false,
  inicio: null,
  fin: null,
  avance: "",
  hechas: 0,
  total: 0,
  error: "",
  fallos: [],
};

/** Una sincronización que lleva más de esto «corriendo» se dio por muerta. */
const SYNC_MAX_MS = 30 * 60_000;
/** Cuentas que se leen a la vez: Meta limita si se le piden muchas seguidas. */
const PARALELO = 3;

const op = (operacion?: string | null) => operacion || "global";
const claveCatalogo = (o?: string | null) => `v2:catalogo:${op(o)}`;
const claveCampanas = (o: string | null | undefined, cuenta: string) => `v2:campanas:${op(o)}:${cuenta}`;
const claveDetalle = (o: string | null | undefined, id: string) => `v2:campana:${op(o)}:${id}`;

async function leer<T>(key: string): Promise<{ value: T; updatedAt: Date } | null> {
  const fila = await prisma.cloneCache.findUnique({ where: { key } });
  return fila ? { value: fila.value as unknown as T, updatedAt: fila.updatedAt } : null;
}

async function guardar(key: string, value: unknown) {
  const v = value as Prisma.InputJsonValue;
  await prisma.cloneCache.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

export async function leerCatalogo(operacion?: string | null): Promise<Catalogo> {
  const fila = await leer<Catalogo>(claveCatalogo(operacion));
  const c = fila?.value;
  const cat: Catalogo = {
    cuentas: c?.cuentas ?? [],
    sincronizado: c?.sincronizado ?? null,
    sync: { ...SYNC_VACIO, ...(c?.sync ?? {}) },
  };
  // Un proceso reiniciado a mitad deja «corriendo» para siempre.
  if (cat.sync.corriendo && cat.sync.inicio && Date.now() - Date.parse(cat.sync.inicio) > SYNC_MAX_MS) {
    cat.sync = { ...cat.sync, corriendo: false, error: "La sincronización se interrumpió. Vuelve a lanzarla." };
  }
  return cat;
}

export async function leerCampanas(
  operacion: string | null | undefined,
  cuenta: string,
): Promise<{ campanas: CampanaCatalogo[]; sincronizado: string | null }> {
  const fila = await leer<CampanaCatalogo[]>(claveCampanas(operacion, cuenta));
  return { campanas: fila?.value ?? [], sincronizado: fila?.updatedAt.toISOString() ?? null };
}

export async function leerDetalle(
  operacion: string | null | undefined,
  id: string,
): Promise<{ detalle: unknown; sincronizado: string | null }> {
  const fila = await leer<unknown>(claveDetalle(operacion, id));
  return { detalle: fila?.value ?? null, sincronizado: fila?.updatedAt.toISOString() ?? null };
}

export async function guardarDetalle(operacion: string | null | undefined, id: string, detalle: unknown) {
  await guardar(claveDetalle(operacion, id), detalle);
}

/**
 * Lanza la sincronización con Meta y vuelve enseguida con el estado inicial.
 * Si ya hay una en marcha, no lanza otra: devuelve la que corre.
 */
export async function lanzarSincronizacion(operacion?: string | null): Promise<Catalogo> {
  const actual = await leerCatalogo(operacion);
  if (actual.sync.corriendo) return actual;

  const cat: Catalogo = {
    ...actual,
    sync: { ...SYNC_VACIO, corriendo: true, inicio: new Date().toISOString(), avance: "Leyendo los Business Managers…" },
  };
  await guardar(claveCatalogo(operacion), cat);

  // Sigue en segundo plano: el servidor de Next es un proceso que no se apaga
  // al responder. El avance queda en la base y la pantalla lo sondea.
  void ejecutar(operacion, cat).catch(async (e) => {
    const mensaje = e instanceof Error ? e.message : String(e);
    const ultimo = await leerCatalogo(operacion);
    await guardar(claveCatalogo(operacion), {
      ...ultimo,
      sync: { ...ultimo.sync, corriendo: false, fin: new Date().toISOString(), error: mensaje },
    });
  });
  return cat;
}

interface TokenMotor {
  alias: string;
  nombre: string;
  valido: boolean;
}

interface CuentaMotor {
  id: string;
  nombre: string;
  activa: boolean;
  moneda: string;
  business: string;
}

async function ejecutar(operacion: string | null | undefined, cat: Catalogo) {
  const clave = claveCatalogo(operacion);
  const sync = cat.sync;
  const avanzar = (cambio: Partial<EstadoSync>) => {
    Object.assign(sync, cambio);
    return guardar(clave, { ...cat, sync });
  };

  const qs = operacion ? `?${new URLSearchParams({ operacion })}` : "";
  const { tokens } = await engine<{ tokens: TokenMotor[] }>(`/api/tokens${qs}`, { method: "GET" });
  const validos = tokens.filter((t) => t.valido);
  if (!validos.length) throw new Error("No hay ningún Business Manager válido en Ajustes.");

  // 1. Cuentas activas de cada BM. Una cuenta a la que llegan dos BMs se queda
  //    con el primero. Si un BM falla, se conservan sus cuentas de antes.
  const cuentas = new Map<string, CuentaCatalogo>();
  const previas = new Map(cat.cuentas.map((c) => [c.id, c]));
  for (const [i, t] of validos.entries()) {
    await avanzar({ avance: `Leyendo cuentas de ${t.nombre} (${i + 1}/${validos.length})…` });
    try {
      const r = await engine<{ cuentas: CuentaMotor[] }>(
        `/api/cuentas?${new URLSearchParams({ alias: t.alias })}`,
        { method: "GET" },
      );
      for (const c of r.cuentas) {
        if (!c.activa || cuentas.has(c.id)) continue;
        const antes = previas.get(c.id);
        cuentas.set(c.id, {
          id: c.id,
          nombre: c.nombre,
          moneda: c.moneda,
          business: c.business,
          alias: t.alias,
          bm: t.nombre,
          pixeles: antes?.pixeles ?? [],
          campanas: antes?.campanas ?? 0,
        });
      }
    } catch (e) {
      sync.fallos.push(`${t.nombre}: ${e instanceof Error ? e.message : String(e)}`);
      for (const c of cat.cuentas) {
        if (c.alias === t.alias && !cuentas.has(c.id)) cuentas.set(c.id, c);
      }
    }
  }

  // 2. Campañas y píxeles de cada cuenta.
  const lista = [...cuentas.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  await avanzar({ total: lista.length, hechas: 0, avance: `Leyendo campañas de ${lista.length} cuentas…` });

  let siguiente = 0;
  async function trabajador() {
    while (siguiente < lista.length) {
      const c = lista[siguiente++];
      const params = new URLSearchParams({ alias: c.alias, cuenta: c.id });
      try {
        const r = await engine<{ campanas: CampanaCatalogo[] }>(`/api/campanas?${params}`, { method: "GET" });
        await guardar(claveCampanas(operacion, c.id), r.campanas);
        c.campanas = r.campanas.length;
      } catch (e) {
        sync.fallos.push(`${c.nombre}: ${e instanceof Error ? e.message : String(e)}`);
      }
      try {
        const r = await engine<{ pixeles: PixelCatalogo[] }>(`/api/pixeles?${params}`, { method: "GET" });
        c.pixeles = r.pixeles;
      } catch {
        // Sin píxeles se usa el del origen; no merece un fallo.
      }
      await avanzar({ hechas: sync.hechas + 1, avance: `Campañas leídas: ${sync.hechas + 1} de ${lista.length}` });
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALELO, lista.length) }, trabajador));

  const fin = new Date().toISOString();
  cat.cuentas = lista;
  cat.sincronizado = fin;
  await avanzar({ corriendo: false, fin, avance: "" });
}
