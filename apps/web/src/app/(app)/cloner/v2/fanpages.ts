"use client";

/**
 * Páginas para los destinos del clonador v2.
 *
 * Salen de la sección Fanpages (tabla `meta.Fanpage`), no de Meta: así la
 * lista es instantánea y trae el recuento de anuncios de cada página, que es lo
 * que permite saber cuáles están libres.
 */

export interface Fanpage {
  id: string;
  name: string;
  category: string | null;
  tasks: string[];
  isPublished: boolean | null;
  verificationStatus: string | null;
  activeAds: number | null;
  pausedAds: number | null;
  adsSyncedAt: string | null;
  igId: string | null;
  bm: { id: string; name: string } | null;
}

export interface EstadoPagina {
  libre: boolean;
  /** Por qué no está libre, en una línea. Vacío si lo está. */
  motivo: string;
}

/**
 * Libre = sin anuncios (ni activos ni pausados), publicada, con permiso para
 * anunciar y sin usar en un clonado reciente ni en otro destino de este.
 *
 * Una página que nunca se contó no se da por libre: «sin dato» no es «cero».
 * Tampoco las contadas antes de que existiera el recuento de pausados
 * (`pausedAds` nulo): podrían tener campañas pausadas.
 */
export function estadoPagina(
  p: Fanpage,
  usadas: Set<string>,
  ocupadasAqui: Set<string> = new Set(),
): EstadoPagina {
  if (p.activeAds == null) return { libre: false, motivo: "sin contar" };
  if (p.activeAds > 0) return { libre: false, motivo: `${p.activeAds} anuncio(s) activo(s)` };
  if (p.pausedAds == null) return { libre: false, motivo: "sin contar pausados" };
  if (p.pausedAds > 0) {
    return { libre: false, motivo: `${p.pausedAds} anuncio(s) pausado(s)` };
  }
  if (p.isPublished === false) return { libre: false, motivo: "no publicada" };
  if (p.tasks.length && !p.tasks.includes("ADVERTISE")) {
    return { libre: false, motivo: "sin permiso para anunciar" };
  }
  if (usadas.has(p.id)) return { libre: false, motivo: "usada en un clonado reciente" };
  if (ocupadasAqui.has(p.id)) return { libre: false, motivo: "asignada a otro destino" };
  return { libre: true, motivo: "" };
}

/**
 * Elige al azar una página libre para una cuenta.
 *
 * Primero entre las del mismo Business Manager que la cuenta: una página de
 * otro BM puede no estar asignada a esa cuenta publicitaria y Meta rechazaría
 * los anuncios. Si no queda ninguna del mismo BM, se elige entre todas y la
 * pantalla lo señala.
 */
export function sortearPagina(
  paginas: Fanpage[],
  bmCuenta: string,
  usadas: Set<string>,
  ocupadasAqui: Set<string>,
  excluir = "",
): { pagina: Fanpage; otroBm: boolean } | null {
  const libres = paginas.filter(
    (p) => p.id !== excluir && estadoPagina(p, usadas, ocupadasAqui).libre,
  );
  const mismoBm = bmCuenta ? libres.filter((p) => p.bm?.name === bmCuenta) : [];
  const pool = mismoBm.length ? mismoBm : libres;
  if (!pool.length) return null;
  const pagina = pool[Math.floor(Math.random() * pool.length)];
  return { pagina, otroBm: !mismoBm.length && Boolean(bmCuenta) };
}

/** Busca por nombre o por ID (también un trozo del ID). */
export function coincide(p: Fanpage, texto: string): boolean {
  const t = texto.trim().toLowerCase();
  if (!t) return true;
  return p.name.toLowerCase().includes(t) || p.id.includes(t);
}
