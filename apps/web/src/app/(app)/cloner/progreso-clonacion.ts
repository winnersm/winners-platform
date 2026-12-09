// Lee el registro que va escribiendo el motor de clonado y lo traduce a algo
// que se entienda: qué está haciendo ahora, cuánto lleva y qué ha fallado.
//
// El motor escribe texto libre, pero con una forma fija (ver
// services/cloner-engine/src/clonado.py y api.py): «DESTINO act_…»,
// «A copiar: N adsets, M ads», «[i/N] ADSET: …», «ad ok -> …», «FALLO …»,
// «! rate limit … esperando Ns [intento a/b]». Si un día cambia, lo peor que
// pasa es que la fase se queda en «Trabajando…»: el progreso no se inventa.

export interface Esperando {
  segundos: number;
  intento: number;
  de: number;
}

export interface ProgresoClonacion {
  /** Qué está haciendo ahora, en palabras. */
  fase: string;
  /** Meta está limitando y el motor espera para reintentar. */
  esperando: Esperando | null;
  /** Cuenta destino en curso (1-based) sobre el total. */
  cuenta: { actual: number; total: number; id: string | null };
  /** Anuncios de la cuenta en curso. */
  ads: { hechos: number; total: number } | null;
  /** Errores y avisos que hay que enseñar; lo demás del registro no. */
  errores: string[];
  avisos: string[];
}

const RE_DESTINO = /DESTINO (act_\d+)/;
const RE_A_COPIAR = /A copiar: (\d+) adsets?, (\d+) ads?/;
const RE_ADSET = /\[(\d+)\/(\d+)\] ADSET: (.*)$/;
const RE_AD_OK = /^\s*ad ok ->/;
const RE_FALLO_AD = /^\s*FALLO ad\b/;
const RE_FALLO = /^\s*(FALLO\b|ERROR\b)/;
const RE_ESPERA = /rate limit \(code \d+\)\s*\S*\s*esperando (\d+)s \[intento (\d+)\/(\d+)\]/;
const RE_VIDEO_COPIADO = /^\s*video \S+ -> \S+/;
const RE_VIDEO = /^\s*video \S+/;
const RE_IMAGEN = /^\s*imagen\b/i;
const RE_AVISO = /^\s*!\s*(?!rate limit)(.+)$/;

function minutos(segundos: number): string {
  return segundos >= 60 ? `${Math.round(segundos / 60)} min` : `${segundos} s`;
}

export function textoEspera(e: Esperando): string {
  return `Meta está limitando las peticiones: espera ${minutos(e.segundos)} y reintenta (${e.intento} de ${e.de})`;
}

export function leerProgreso(lineas: string[], totalCuentas: number): ProgresoClonacion {
  let cuentaActual = 0;
  let cuentaId: string | null = null;
  let adsTotal: number | null = null;
  let adsHechos = 0;
  let adset: { i: number; n: number } | null = null;
  let videosAd = 0;
  let fase = "Preparando la copia";
  let esperando: Esperando | null = null;
  const errores: string[] = [];
  const avisos: string[] = [];
  let enIncidencias = false;
  let enTraza = false;

  const adActual = () =>
    adsTotal != null ? `${Math.min(adsHechos + 1, adsTotal)} de ${adsTotal}` : `${adsHechos + 1}`;

  for (const linea of lineas) {
    const l = linea.trimEnd();
    if (!l.trim()) continue;

    // El resumen final repite los fallos ya vistos, y la traza de Python
    // tras un ERROR no le dice nada a quien clona.
    if (/^INCIDENCIAS/.test(l.trim())) { enIncidencias = true; continue; }
    if (/^Traceback/.test(l.trim())) { enTraza = true; continue; }
    if (enTraza) continue;

    const espera = RE_ESPERA.exec(l);
    if (espera) {
      esperando = { segundos: Number(espera[1]), intento: Number(espera[2]), de: Number(espera[3]) };
      continue;
    }
    // Cualquier otra línea quiere decir que la espera ya pasó.
    esperando = null;

    let m: RegExpExecArray | null;
    if (/^En cola/.test(l.trim())) { fase = "Esperando turno"; continue; }
    if ((m = RE_DESTINO.exec(l))) {
      cuentaActual += 1;
      cuentaId = m[1];
      adsTotal = null; adsHechos = 0; adset = null; videosAd = 0; enIncidencias = false;
      fase = "Leyendo la campaña de origen";
      continue;
    }
    if ((m = RE_A_COPIAR.exec(l))) { adsTotal = Number(m[2]); fase = "Creando la campaña"; continue; }
    if (/^\s*CAMPANA:/.test(l)) { fase = "Creando la campaña"; continue; }
    if ((m = RE_ADSET.exec(l))) {
      adset = { i: Number(m[1]), n: Number(m[2]) };
      fase = `Creando el adset ${adset.i} de ${adset.n}`;
      continue;
    }
    if (RE_AD_OK.test(l)) {
      adsHechos += 1; videosAd = 0;
      fase = adsTotal != null && adsHechos >= adsTotal ? "Terminando la cuenta" : `Preparando el anuncio ${adActual()}`;
      continue;
    }
    if (RE_FALLO_AD.test(l)) {
      adsHechos += 1; videosAd = 0;
      errores.push(l.trim().replace(/^FALLO ad /, "Anuncio "));
      continue;
    }
    if (RE_FALLO.test(l)) {
      if (!enIncidencias) errores.push(l.trim().replace(/^FALLO adset: /, "Adset: ").replace(/^FALLO /, ""));
      continue;
    }
    if (RE_VIDEO_COPIADO.test(l)) {
      videosAd += 1;
      fase = `Copiando los vídeos del anuncio ${adActual()} (${videosAd} listo${videosAd > 1 ? "s" : ""})`;
      continue;
    }
    if (RE_VIDEO.test(l)) {
      fase = `Copiando los vídeos del anuncio ${adActual()}${videosAd ? ` (${videosAd} listo${videosAd > 1 ? "s" : ""})` : ""}`;
      continue;
    }
    if (RE_IMAGEN.test(l)) { fase = `Copiando las imágenes del anuncio ${adActual()}`; continue; }
    if (/^\s*RESULTADO:/.test(l)) { fase = "Terminando la cuenta"; continue; }
    if (/^Cancelado/.test(l.trim())) { fase = "Cancelada"; continue; }
    if ((m = RE_AVISO.exec(l))) { avisos.push(m[1].trim()); continue; }
  }

  if (esperando) fase = textoEspera(esperando);

  return {
    fase,
    esperando,
    cuenta: { actual: Math.max(cuentaActual, 1), total: Math.max(totalCuentas, cuentaActual, 1), id: cuentaId },
    ads: adsTotal != null ? { hechos: Math.min(adsHechos, adsTotal), total: adsTotal } : null,
    errores,
    avisos,
  };
}

// ─── Horas ──────────────────────────────────────────────────────────────────

/**
 * El motor guarda las fechas en UTC pero sin zona («2026-12-09T18:52:19»), y
 * el navegador las leía como hora local: salían cinco horas adelantadas.
 */
export function fechaMotor(s: string | null | undefined): Date | null {
  if (!s) return null;
  const conZona = /([zZ]|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`;
  const d = new Date(conZona);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const ZONA_COLOMBIA = "America/Bogota";

export function horaColombia(d: Date | null, conDia = false): string {
  if (!d) return "";
  return d.toLocaleString("es-CO", {
    timeZone: ZONA_COLOMBIA,
    hour: "2-digit",
    minute: "2-digit",
    ...(conDia ? { month: "short", day: "numeric" } : {}),
  });
}
