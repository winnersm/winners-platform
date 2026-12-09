"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import styles from "./split-loader.module.css";

/**
 * Pantalla de carga W/M al cambiar de sección desde el menú lateral.
 *
 * La pantalla se corta por una línea que hace de espejo (una W girada 180° es
 * una M). Mientras carga la sección, W y M giran juntas como una sola pieza
 * alrededor del centro, con estela. Cuando la página está completamente
 * cargada, se completa el giro en curso, el par queda quieto en el medio y
 * cada mitad de la pantalla se lleva su letra, dejando ver la sección pedida.
 *
 * "Completamente cargada" = la ruta cambió, no hay peticiones fetch en curso,
 * hubo QUIET_MS de calma y en <main> no quedan esqueletos, spinners visibles
 * ni imágenes a medio cargar. La animación ajusta su ritmo a lo que tardó:
 * si la página llega rápido, acelera y se salta los giros; si tarda, sigue
 * girando hasta que esté lista (con un tope de MAX_WAIT).
 *
 * Prototipo y parámetros: experimentos/splash-wm/index.html.
 */

type SplitLoaderContextValue = { start: (href: string) => void };

const SplitLoaderContext = createContext<SplitLoaderContextValue>({ start: () => {} });

export const useSplitLoader = () => useContext(SplitLoaderContext);

/** Tope (s reales): si la página no termina de cargar, la animación termina igual. */
const MAX_WAIT = 12;
/** Cada cuánto (ms) se comprueba si la página terminó (lee el DOM: no hacerlo en cada fotograma). */
const CHECK_EVERY_MS = 120;
/** Calma (ms) sin peticiones antes de dar la página por cargada. */
const QUIET_MS = 300;
/** Una petición que lleva más de esto (ms) no se espera (sincronizaciones largas, etc.). */
const STALE_REQUEST_MS = 8000;
/** Indicadores de carga que usan las vistas dentro de <main>. */
const BUSY_SELECTOR = ".animate-pulse, .animate-spin, [aria-busy='true']";

interface LoadTracker {
  startedAt: number;
  from: string;
  target: string;
  /** Momento en que cambió la ruta (la página nueva ya está montada). */
  routeAt: number | null;
  /** Peticiones en curso: id → inicio. */
  pending: Map<number, number>;
  total: number;
  done: number;
  lastActivity: number;
}

export function SplitLoaderProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [runId, setRunId] = useState<number | null>(null);
  const trackerRef = useRef<LoadTracker | null>(null);

  // Cuenta las peticiones fetch hechas mientras la pantalla de carga está activa.
  useEffect(() => {
    const original = window.fetch;
    let seq = 0;
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const tr = trackerRef.current;
      if (!tr) return original.call(window, input, init);
      const id = ++seq;
      tr.pending.set(id, performance.now());
      tr.total++;
      tr.lastActivity = performance.now();
      const end = () => {
        tr.pending.delete(id);
        tr.done++;
        tr.lastActivity = performance.now();
      };
      return original.call(window, input, init).then(
        (res) => { end(); return res; },
        (err) => { end(); throw err; },
      );
    }) as typeof fetch;
    return () => { window.fetch = original; };
  }, []);

  const start = useCallback(
    (href: string) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const now = performance.now();
      trackerRef.current = {
        startedAt: now, from: pathname, target: href, routeAt: null,
        pending: new Map(), total: 0, done: 0, lastActivity: now,
      };
      setRunId((id) => (id ?? 0) + 1);
    },
    [pathname],
  );

  // La página nueva ya está montada cuando cambia la ruta.
  useEffect(() => {
    const tr = trackerRef.current;
    if (tr && tr.routeAt === null && (pathname === tr.target || pathname !== tr.from)) {
      tr.routeAt = performance.now();
      tr.lastActivity = tr.routeAt;
    }
  }, [pathname, runId]);

  const isLoaded = useCallback(() => {
    const tr = trackerRef.current;
    if (!tr || tr.routeAt === null) return false;
    const now = performance.now();
    for (const t of tr.pending.values()) if (now - t < STALE_REQUEST_MS) return false;
    if (now - tr.lastActivity < QUIET_MS) return false;
    const main = document.querySelector("main");
    if (main) {
      for (const el of Array.from(main.querySelectorAll<HTMLElement>(BUSY_SELECTOR))) {
        if (el.getClientRects().length > 0) return false; // indicador visible: sigue cargando
      }
      for (const img of Array.from(main.querySelectorAll("img"))) if (!img.complete) return false;
    }
    return true;
  }, []);

  // Progreso estimado para la línea: hasta el cambio de ruta ~50 %, luego según peticiones.
  const progress = useCallback(() => {
    const tr = trackerRef.current;
    if (!tr) return 0;
    if (tr.routeAt === null) return 0.5 * (1 - Math.exp(-(performance.now() - tr.startedAt) / 1200));
    return 0.6 + 0.32 * (tr.total ? tr.done / tr.total : 1);
  }, []);

  const done = useCallback(() => {
    trackerRef.current = null;
    setRunId(null);
  }, []);

  return (
    <SplitLoaderContext.Provider value={{ start }}>
      {children}
      {runId !== null &&
        createPortal(
          <SplitLoaderOverlay key={runId} isLoaded={isLoaded} progress={progress} onDone={done} />,
          document.body,
        )}
    </SplitLoaderContext.Provider>
  );
}

interface EngineHooks {
  isLoaded: () => boolean;
  progress: () => number;
  onDone: () => void;
}

function SplitLoaderOverlay(props: EngineHooks) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hooksRef = useRef(props);

  useEffect(() => {
    hooksRef.current = props;
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const q = (name: string) => root.querySelector<HTMLDivElement>(`[data-part="${name}"]`)!;
    const engine = createEngine(
      {
        root,
        top: q("top"),
        bottom: q("bottom"),
        seam: q("seam"),
        fill: q("fill"),
        glow: q("glow"),
        backdrop: q("backdrop"),
        clips: [q("clipA"), q("clipB")],
        layers: [q("layerA"), q("layerB")],
      },
      {
        isLoaded: () => hooksRef.current.isLoaded(),
        progress: () => hooksRef.current.progress(),
        onDone: () => hooksRef.current.onDone(),
      },
    );
    return engine.destroy;
  }, []);

  return (
    <div ref={rootRef} className={styles.root} role="progressbar" aria-label="Cargando sección" aria-busy="true">
      <svg className={styles.defs} aria-hidden="true" focusable="false">
        <defs>
          {/* recorta las puntas: la letra queda entre y=14 y y=86, simétrica respecto a (60,50) */}
          <clipPath id="splitLoaderClip" clipPathUnits="userSpaceOnUse">
            <rect x="-10" y="14" width="140" height="72" />
          </clipPath>
          <linearGradient id="splitLoaderGrad" gradientUnits="userSpaceOnUse" x1="0" y1="14" x2="0" y2="86">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="1" stopColor="#c3cdff" />
          </linearGradient>
        </defs>
      </svg>
      <div className={styles.backdrop} data-part="backdrop" />
      <div className={`${styles.half} ${styles.top}`} data-part="top" />
      <div className={`${styles.half} ${styles.bottom}`} data-part="bottom" />
      <div className={styles.glow} data-part="glow" />
      <div className={styles.seam} data-part="seam">
        <div className={styles.seamFill} data-part="fill" />
      </div>
      <div className={`${styles.clip} ${styles.clipA}`} data-part="clipA">
        <div className={styles.layer} data-part="layerA" />
      </div>
      <div className={`${styles.clip} ${styles.clipB}`} data-part="clipB">
        <div className={styles.layer} data-part="layerB" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Motor de la animación
//
// Mientras la sección carga, el hilo principal está ocupado montando la página
// (tablas, gráficas, datos), así que una animación movida desde JS fotograma a
// fotograma se congela justo entonces. Por eso todo lo que pasa antes de la
// salida (entrada + giros) se calcula una vez como fotogramas clave y se
// entrega al navegador con la Web Animations API: transform y opacity los
// anima el compositor (GPU) aunque JS esté bloqueado. JS solo vigila cuándo
// terminó la carga, ajusta la velocidad y, ya con la página lista, dibuja la
// salida.
// ---------------------------------------------------------------------------

/** Parámetros elegidos en el prototipo. */
const P = {
  hop: 1.1, // s por giro
  turns: 1, // vueltas extra por giro (cada giro = ½ + turns vueltas)
  anticipation: 0.8, // impulso hacia atrás antes de girar
  spread: 0.35, // apertura al girar (W sube, M baja)
  trail: 0.75, // intensidad de la estela
  trailLength: 110, // ms
  trailBlur: 6, // px
  colors: ["#a9bbff", "#2f4ef0"] as const,
};

const INTRO = 1.6; // s: corte de pantalla + aparición de las letras
const CLIP_END = INTRO + 0.1; // s: hasta aquí cada letra solo existe en su mitad
const SWAP = 0.7; // s: W y M intercambian posición antes de abrir
const OUTRO = SWAP + 1.15; // s: intercambio + sellado + separación
const GAP = 1.5; // px: media abertura de la grieta mientras carga
const TRAVEL = 0.8; // fracción de cada giro en movimiento (el resto, pausa en W sobre M)
const LOOP = 2 * P.hop; // s: tras dos giros el par vuelve a la misma posición
const KF_PER_S = 50; // fotogramas clave por segundo (el navegador interpola entre ellos)
// unidades del dibujo (viewBox 140×120, letra de 112×72 centrada en 60,50)
const U = { halfH: 36, nearGap: 6, spreadMax: 40, swapBulge: 26 };

/** Modo ligero (equipos con poca CPU/GPU): estela corta sin desenfoque, sin fusión de capas. */
const LITE_KEY = "splitLoader:lite";
function prefersLite(): boolean {
  try {
    if (localStorage.getItem(LITE_KEY) === "1") return true;
  } catch {
    /* sin almacenamiento */
  }
  // En móvil (pantalla táctil) la GPU no da para 24 copias desenfocadas a 3× de densidad.
  if (window.matchMedia("(pointer: coarse)").matches) return true;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
}
function rememberLite() {
  try {
    localStorage.setItem(LITE_KEY, "1");
  } catch {
    /* sin almacenamiento */
  }
}

const POINTS = "4,-10 36,86 60,36 84,86 116,-10";
const glyphSVG = (stroke: string) =>
  `<svg viewBox="-10 -10 140 120" aria-hidden="true"><g clip-path="url(#splitLoaderClip)"><polyline points="${POINTS}" fill="none" stroke="${stroke}" stroke-width="16" stroke-linejoin="miter" stroke-miterlimit="10"/></g></svg>`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const remap = (v: number, a: number, b: number) => clamp((v - a) / (b - a), 0, 1);
const easeInCubic = (t: number) => t * t * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeOutBack = (t: number, c = 1.70158) => 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
// con c > 0 primero retrocede (anticipación) y al final se pasa (rebote)
const easeInOutBack = (t: number, c = 1.70158) => {
  const c2 = c * 1.525;
  return t < 0.5
    ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
    : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
};
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const A = hex(a), B = hex(b);
  return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], t))).join(",")})`;
};

/** Pose cartesiana (centro de la letra, giro, escala). */
interface Pose { x: number; y: number; r: number; s: number }
/** Pose polar alrededor del centro de la pantalla: interpolarla da arcos exactos. */
interface Polar { a: number; R: number; s: number }

interface Elements {
  root: HTMLDivElement;
  top: HTMLDivElement;
  bottom: HTMLDivElement;
  seam: HTMLDivElement;
  fill: HTMLDivElement;
  glow: HTMLDivElement;
  backdrop: HTMLDivElement;
  clips: [HTMLDivElement, HTMLDivElement];
  layers: [HTMLDivElement, HTMLDivElement];
}

/**
 * Velocidad de la animación una vez cargada la página, según lo que tardó (ms reales):
 * cuanto más rápido llegó, más rápido se completa y se abre.
 */
const exitSpeed = (ms: number) => (ms < 700 ? 2.2 : ms < 1600 ? 1.8 : ms < 3000 ? 1.45 : 1.2);

function createEngine(els: Elements, hooks: EngineHooks) {
  const { root, top, bottom, seam, fill, glow, backdrop, clips, layers } = els;
  const lite = prefersLite();
  if (lite) root.classList.add(styles.lite);

  // --- letras: la principal y N copias para la estela ---
  const trailLength = lite ? 80 : P.trailLength;
  const n = lite ? 4 : Math.round(clamp(P.trailLength / 9, 4, 24));
  const step = trailLength / 1000 / n;
  const mains: HTMLDivElement[] = [];
  const ghosts: HTMLDivElement[][] = [[], []];
  const ghostBase: number[] = [];
  layers.forEach((layer, i) => {
    layer.textContent = "";
    for (let k = n; k >= 1; k--) {
      const el = document.createElement("div");
      el.className = `${styles.glyph} ${styles.ghost}`;
      el.innerHTML = glyphSVG("currentColor");
      layer.appendChild(el);
      ghosts[i][k - 1] = el;
    }
    const m = document.createElement("div");
    m.className = `${styles.glyph} ${styles.main}`;
    m.innerHTML = glyphSVG("url(#splitLoaderGrad)");
    layer.appendChild(m);
    mains[i] = m;
  });
  for (let k = 1; k <= n; k++) {
    const f = k / n;
    ghostBase[k - 1] = Math.pow(1 - k / (n + 1), 1.2);
    const color = mix(P.colors[0], P.colors[1], Math.pow(f, 0.7));
    for (const arr of ghosts) {
      // el desenfoque es lo más caro de dibujar: en modo ligero la estela va nítida
      if (!lite) arr[k - 1].style.filter = `blur(${(P.trailBlur * Math.pow(f, 0.8) + 0.4).toFixed(2)}px)`;
      arr[k - 1].style.color = color;
    }
  }

  // --- medidas ---
  let cx = 0, cy = 0, H = 0, u = 1, gw = 0, gh = 0;
  const measure = () => {
    const W = root.clientWidth;
    H = root.clientHeight;
    cx = W / 2;
    cy = H / 2;
    gw = clamp(W * 0.3, 84, 150);
    u = gw / 140;
    gh = (gw * 120) / 140;
    for (const layer of layers)
      for (const el of Array.from(layer.children) as HTMLElement[]) {
        el.style.width = `${gw}px`;
        el.style.height = `${gh}px`;
      }
  };
  measure();

  // Momento (tiempo de animación) en que empieza la salida; null mientras carga.
  let tEnd: number | null = null;

  // --- poses (funciones puras del tiempo) ---
  // A empieza como W arriba; B es siempre A girada 180° alrededor del centro:
  // por eso giran juntas, como una sola pieza.
  const restR = () => (U.halfH + U.nearGap) * u;

  const toPose = (p: Polar): Pose => {
    const rad = (p.a * Math.PI) / 180;
    return { x: cx + p.R * Math.sin(rad), y: cy - p.R * Math.cos(rad), r: p.a, s: p.s };
  };

  const introPolar = (t: number): Polar => {
    const e = remap(t, 0.7, 1.45);
    return { a: 0, R: lerp(-(U.halfH + 12) * u, restR(), easeOutBack(e, 1.3)), s: lerp(0.82, 1, easeOutCubic(e)) };
  };

  // Un giro: la W sube y la M baja (se abren), giran juntas y vuelven a cerrarse.
  const hopPolar = (i: number, p: number): Polar => {
    const c = 1.70158 * P.anticipation;
    const q = remap(p, 0, TRAVEL);
    const D = 180 + 360 * P.turns;
    const open = easeOutCubic(remap(q, 0, 0.32)) * (1 - easeInOutCubic(remap(q, 0.62, 1)));
    return { a: i * D + D * easeInOutBack(q, c * 0.5), R: restR() + P.spread * U.spreadMax * u * open, s: 1 + 0.06 * open };
  };

  /** Pose de A antes de la salida (entrada + giros). */
  const preA = (t: number): Polar => {
    if (t < INTRO) return introPolar(t);
    const lt = (t - INTRO) / P.hop, i = Math.floor(lt);
    return hopPolar(i, lt - i);
  };

  const pulseAt = (a: Pose) => Math.exp(-Math.pow(Math.abs(a.y - cy) / (16 * u), 2));

  const panelOffsetAt = (t: number): number => {
    if (t < INTRO) {
      const a = easeOutCubic(remap(t, 0.42, 0.56));
      const relax = easeInOutCubic(remap(t, 0.56, 1.05));
      return GAP * a + 9 * a * (1 - relax); // golpe del corte y se asienta
    }
    if (tEnd === null || t < tEnd) return GAP + 1.4 * pulseAt(toPose(preA(t)));
    const o = t - tEnd - SWAP; // negativo mientras se intercambian
    const seal = easeInOutCubic(remap(o, 0.1, 0.26));
    const open = easeInOutCubic(remap(o, 0.3, OUTRO - SWAP));
    return GAP * (1 - seal) + open * (H / 2 + 24);
  };

  // Salida: primero W y M se intercambian (la de abajo sube, la de arriba baja)
  // rodeándose en semicírculo sin girar sobre sí mismas; luego se aprietan contra
  // la línea y cada mitad de la pantalla se lleva su letra (M arriba, W abajo).
  const outroPose = (t: number): Pose => {
    const iLast = Math.round(((tEnd as number) - INTRO) / P.hop) - 1;
    const st = toPose(iLast >= 0 ? hopPolar(iLast, 1) : introPolar(INTRO));
    const side = st.y <= cy ? -1 : 1;
    if (t < SWAP) {
      const k = easeInOutCubic(t / SWAP);
      const phi = Math.PI * k;
      // se abren al pasar de lado para no chocarse
      const R = restR() + U.swapBulge * u * Math.sin(Math.PI * k);
      return { ...st, x: cx - side * R * Math.sin(phi), y: cy + side * R * Math.cos(phi), s: 1 + 0.05 * Math.sin(Math.PI * k) };
    }
    const o = t - SWAP;
    const press = 4 * u * Math.sin(Math.PI * remap(o, 0, 0.42));
    const ride = Math.max(0, panelOffsetAt((tEnd as number) + t) - GAP);
    return { ...st, x: cx, y: cy - side * (restR() - press + ride) };
  };

  const poseA = (t: number): Pose =>
    tEnd === null || t < tEnd ? toPose(preA(t)) : outroPose(t - tEnd);

  const mirror = (a: Pose): Pose => ({ x: 2 * cx - a.x, y: 2 * cy - a.y, r: a.r + 180, s: a.s });

  const sliceAt = (t: number) => {
    const a = easeOutCubic(remap(t, 0.42, 0.52));
    return 12 * a * (1 - easeInOutCubic(remap(t, 0.52, 1.1)));
  };

  // transform de una letra: antes de la salida en forma polar (el navegador
  // interpola ángulo y radio → arcos limpios); en la salida, cartesiana.
  const polarTf = (p: Polar) =>
    `translate3d(${(cx - gw / 2).toFixed(2)}px,${(cy - gh / 2).toFixed(2)}px,0) rotate(${p.a.toFixed(2)}deg) translateY(${(-p.R).toFixed(2)}px) scale(${p.s.toFixed(3)})`;
  const placeTf = (p: Pose) =>
    `translate3d(${(p.x - gw / 2).toFixed(2)}px,${(p.y - gh / 2).toFixed(2)}px,0) rotate(${p.r.toFixed(2)}deg) scale(${p.s.toFixed(3)})`;

  /** Todo lo visible en el instante t (sin la línea de progreso, que va aparte). */
  const visuals = (t: number) => {
    const pre = tEnd === null || t < tEnd;
    const phase = t < INTRO ? "intro" : pre ? "loop" : "outro";
    const a = poseA(t);
    const glyph = (tt: number, m: boolean) => {
      if (pre) {
        const p = preA(tt);
        return polarTf(m ? { ...p, a: p.a + 180 } : p);
      }
      const p = poseA(tt);
      return placeTf(m ? mirror(p) : p);
    };

    // estela: la misma letra en instantes anteriores; se suaviza al abrirse
    const trailK = P.trail * (!pre ? 1 - 0.7 * remap(t - (tEnd as number) - SWAP, 0.3, 0.58) : 1);
    const ghostTf: [string[], string[]] = [[], []];
    const ghostOp: string[] = [];
    for (let k = 1; k <= n; k++) {
      const tk = t - k * step;
      const ga = poseA(tk);
      const moved = clamp(Math.abs(a.r - ga.r) / 22 + Math.hypot(a.x - ga.x, a.y - ga.y) / 14, 0, 1);
      ghostOp[k - 1] = (trailK * ghostBase[k - 1] * moved).toFixed(3);
      ghostTf[0][k - 1] = glyph(tk, false);
      ghostTf[1][k - 1] = glyph(tk, true);
    }

    // mitades de la pantalla
    const off = panelOffsetAt(t), slice = t < INTRO ? sliceAt(t) : 0;

    // línea + brillo
    const draw = easeOutExpo(remap(t, 0.1, 0.62));
    let g = 0, alpha = 1, scaleY = 1;
    if (phase === "intro") {
      g = 0.25 * draw + 0.55 * Math.sin(Math.PI * remap(t, 0.42, 0.95));
    } else if (phase === "loop") {
      g = 0.25 + 0.75 * pulseAt(a);
    } else {
      const o = t - (tEnd as number) - SWAP;
      const flash = Math.sin(Math.PI * remap(o, 0.08, 0.5));
      alpha = 1 - easeInCubic(remap(o, 0.3, 0.58));
      scaleY = 1 + 2.4 * flash;
      g = o < 0
        ? 0.25 + 0.75 * pulseAt(a) // la línea brilla cuando pasan por ella al intercambiarse
        : (0.3 + 1.1 * flash) * (1 - remap(o, 0.45, 0.8));
    }

    // aparece la sección pedida
    const reveal = !pre ? easeOutCubic(remap(t - (tEnd as number) - SWAP, 0.36, 1.08)) : 0;

    return {
      main: [glyph(t, false), glyph(t, true)],
      ghostTf,
      ghostOp,
      top: `translate3d(${(-slice).toFixed(2)}px,${(-off).toFixed(2)}px,0)`,
      bottom: `translate3d(${slice.toFixed(2)}px,${off.toFixed(2)}px,0)`,
      seamTf: `scale(${draw.toFixed(4)},${scaleY.toFixed(3)})`,
      seamOp: alpha.toFixed(3),
      glowOp: clamp(g, 0, 1).toFixed(3),
      glowTf: `translateY(-50%) scale(${(0.6 + 0.4 * draw).toFixed(3)},${(0.8 + 0.5 * clamp(g, 0, 1.4)).toFixed(3)})`,
      reveal,
    };
  };
  type Visuals = ReturnType<typeof visuals>;

  // Recorte de la entrada: cada letra vive en un contenedor con overflow oculto
  // cuyo borde sigue a la grieta. Se mueve con transform (compositor) en vez de
  // clip-path (que obliga a repintar en el hilo principal). Al terminar la
  // entrada, el borde se lleva fuera de la pantalla.
  const ty = (v: number) => `translate3d(0,${v.toFixed(2)}px,0)`;
  /** [clipA, layerA, clipB, layerB]; t = null → sin recorte. */
  const clipTf = (t: number | null): string[] => {
    if (t === null) return [ty(H), ty(-H), ty(-H), ty(H)];
    const off = panelOffsetAt(t);
    return [ty(-off), ty(off), ty(off), ty(-off)];
  };
  const clipTargets = [clips[0], layers[0], clips[1], layers[1]];

  // --- animaciones del navegador para la parte previa a la salida ---
  let anims: Animation[] = [];
  let loopAnims: Animation[] = [];
  let clock: Animation | null = null;
  let loopIterations = Infinity;
  let rate = 1;

  const sample = <T,>(t0: number, t1: number, fn: (t: number) => T) => {
    const N = Math.max(2, Math.ceil((t1 - t0) * KF_PER_S));
    return Array.from({ length: N + 1 }, (_, j) => ({ offset: j / N, v: fn(t0 + ((t1 - t0) * j) / N) }));
  };

  const build = (atMs: number) => {
    for (const a of anims) a.cancel();
    anims = [];
    loopAnims = [];
    // los fotogramas clave describen la entrada y los giros sin final (la
    // detención en tEnd la hace `iterations`), aunque se reconstruyan tras cargar
    const savedEnd = tEnd;
    tEnd = null;
    const intro = sample(0, INTRO, visuals);
    const loop = sample(INTRO, INTRO + LOOP, visuals);
    const clipKF = sample(0, CLIP_END, clipTf);
    tEnd = savedEnd;
    const add = (el: HTMLElement, frames: Keyframe[], timing: KeyframeEffectOptions, isLoop = false) => {
      const a = el.animate(frames, timing);
      a.currentTime = atMs;
      a.playbackRate = rate;
      anims.push(a);
      if (isLoop) loopAnims.push(a);
      return a;
    };
    const both = (el: HTMLElement, pick: (v: Visuals) => Keyframe) => {
      const map = (kf: typeof intro): Keyframe[] => kf.map(({ offset, v }) => ({ ...pick(v), offset }));
      add(el, map(intro), { duration: INTRO * 1000, fill: "forwards" });
      return add(
        el,
        map(loop),
        { duration: LOOP * 1000, delay: INTRO * 1000, iterations: loopIterations, fill: "forwards" },
        true,
      );
    };

    clock = both(mains[0], (v) => ({ transform: v.main[0] }));
    both(mains[1], (v) => ({ transform: v.main[1] }));
    for (let k = 0; k < n; k++)
      for (let i = 0; i < 2; i++)
        both(ghosts[i][k], (v) => ({ transform: v.ghostTf[i][k], opacity: v.ghostOp[k] }));
    both(top, (v) => ({ transform: v.top }));
    both(bottom, (v) => ({ transform: v.bottom }));
    both(seam, (v) => ({ transform: v.seamTf, opacity: v.seamOp }));
    both(glow, (v) => ({ transform: v.glowTf, opacity: v.glowOp }));

    // recorte de la entrada, con salto final a "sin recorte"
    const free = clipTf(null);
    clipTargets.forEach((el, j) => {
      const frames: Keyframe[] = clipKF.map(({ offset, v }) => ({ transform: v[j], offset: offset * 0.9999 }));
      frames.push({ transform: free[j], offset: 1 });
      add(el, frames, { duration: CLIP_END * 1000, fill: "forwards" });
    });
  };

  // Un solo cambio de velocidad: cada cambio obliga a resincronizar las ~60
  // animaciones con el compositor desde el hilo principal, y si se hace en cada
  // fotograma mientras la página se monta, las letras dan saltos.
  // updatePlaybackRate conserva la posición actual sin salto.
  const setRate = (r: number) => {
    rate = r;
    for (const a of anims) a.updatePlaybackRate(r);
  };

  // --- salida: la dibuja JS (la página ya cargó, el hilo principal está libre) ---
  const applyInline = (t: number) => {
    const v = visuals(t);
    mains[0].style.transform = v.main[0];
    mains[1].style.transform = v.main[1];
    for (let k = 0; k < n; k++)
      for (let i = 0; i < 2; i++) {
        ghosts[i][k].style.transform = v.ghostTf[i][k];
        ghosts[i][k].style.opacity = v.ghostOp[k];
      }
    top.style.transform = v.top;
    bottom.style.transform = v.bottom;
    seam.style.transform = v.seamTf;
    seam.style.opacity = v.seamOp;
    glow.style.transform = v.glowTf;
    glow.style.opacity = v.glowOp;
    backdrop.style.opacity = (1 - v.reveal).toFixed(3);
    // a mitad de la apertura ya se puede usar la página
    root.style.pointerEvents = v.reveal > 0.5 ? "none" : "auto";
  };

  const startOutro = () => {
    const free = clipTf(null);
    clipTargets.forEach((el, j) => (el.style.transform = free[j]));
    applyInline(tEnd as number); // estilos en línea antes de soltar las animaciones: sin parpadeo
    for (const a of anims) a.cancel();
    anims = [];
    loopAnims = [];
    clock = null;
  };

  // --- bucle de control ---
  const startedAt = performance.now();
  let last = startedAt, raf = 0, lastCheck = -Infinity;
  let speed = 1, outroT: number | null = null;
  let shownFill = -1;
  const intervals: number[] = [];

  const finish = () => {
    raf = 0;
    // si este equipo no llega a ~35 fps de forma sostenida, las próximas veces
    // usa el modo ligero (los bloqueos largos de la página no cuentan: son de
    // la sección que carga, no de la GPU)
    if (!lite && intervals.length >= 30) {
      const sorted = [...intervals].sort((x, y) => x - y);
      if (sorted[Math.floor(sorted.length / 2)] > 28) rememberLite();
    }
    hooks.onDone();
  };

  const frame = (now: number) => {
    const rawDt = Math.max(0, now - last);
    const dt = Math.min(0.05, rawDt / 1000);
    last = now;

    if (outroT === null) {
      if (rawDt > 0 && rawDt < 200 && !document.hidden) intervals.push(rawDt);
      const tau = clock ? Number(clock.currentTime ?? 0) / 1000 : 0;
      const waited = now - startedAt;
      if (tEnd === null && now - lastCheck >= CHECK_EVERY_MS) {
        lastCheck = now;
        if (hooks.isLoaded() || waited >= MAX_WAIT * 1000) {
          speed = exitSpeed(waited);
          // Si llegó durante la entrada, sale directo (sin giros); si no, termina el giro en curso.
          tEnd = tau <= INTRO ? INTRO : INTRO + Math.ceil((tau - INTRO) / P.hop - 1e-6) * P.hop;
          // los giros se detienen solos en tEnd (y quedan quietos si JS llega tarde)
          loopIterations = (tEnd - INTRO) / LOOP;
          for (const a of loopAnims) a.effect?.updateTiming({ iterations: loopIterations });
          setRate(speed);
        }
      }
      if (tEnd !== null && tau >= tEnd - 1e-3) {
        outroT = 0;
        startOutro();
      }
      // progreso dentro de la línea (una transición CSS lo suaviza en el compositor)
      const target = tEnd !== null ? 1 : clamp(hooks.progress(), 0, 0.95);
      if (Math.abs(target - shownFill) > 0.005) {
        shownFill = target;
        fill.style.transform = `scaleX(${target.toFixed(4)})`;
      }
    } else {
      outroT += dt * speed;
      if (outroT >= OUTRO) return finish();
      applyInline((tEnd as number) + outroT);
    }
    raf = requestAnimationFrame(frame);
  };

  build(0);
  raf = requestAnimationFrame(frame);

  const onResize = () => {
    measure();
    if (outroT === null && clock) build(Number(clock.currentTime ?? 0));
  };
  window.addEventListener("resize", onResize);

  return {
    destroy: () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      for (const a of anims) a.cancel();
    },
  };
}

