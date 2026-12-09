"use client";

import { useEffect } from "react";

/**
 * Favicon animado: la W de la pantalla de carga da un pequeño salto, gira en
 * el aire y cae convertida en M (una W girada 180° es una M); al rato, vuelta
 * a la W.
 *
 * Los navegadores no animan un SVG usado como favicon (Chrome enseña solo el
 * primer fotograma), así que los fotogramas se dibujan una vez en un canvas y
 * se van poniendo en el <link rel="icon">. `app/icon.svg` queda como icono
 * fijo antes de que cargue el JS y para quien prefiere menos movimiento.
 *
 * Con la pestaña en segundo plano el navegador frena los temporizadores a uno
 * por segundo: ahí el salto se ve a saltos, pero la letra sigue cambiando.
 */

const LADO = 64;
const FOTOGRAMAS = 18;
const SALTO_MS = 650;
const PAUSA_MS = 2600;

// Mismo dibujo que components/split-loader.tsx: viewBox centrado en (60,50).
const PUNTOS: [number, number][] = [[4, -10], [36, 86], [60, 36], [84, 86], [116, -10]];

function dibujar(ctx: CanvasRenderingContext2D, giro: number, alto: number, aplaste: number) {
  const escala = LADO / 160;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, LADO, LADO);
  ctx.setTransform(escala, 0, 0, escala, 20 * escala, 30 * escala);

  // Fondo: cuadrado redondeado oscuro con brillo azul, como la pantalla de carga.
  ctx.beginPath();
  ctx.roundRect(-20, -30, 160, 160, 34);
  ctx.fillStyle = "#04070e";
  ctx.fill();
  const brillo = ctx.createRadialGradient(60, 50, 0, 60, 50, 70);
  brillo.addColorStop(0, "rgba(86,116,255,0.45)");
  brillo.addColorStop(0.6, "rgba(76,107,255,0.08)");
  brillo.addColorStop(1, "rgba(76,107,255,0)");
  ctx.fillStyle = brillo;
  ctx.fill();

  // Letra: sube `alto`, gira `giro` sobre su centro y al caer se aplasta un poco.
  ctx.save();
  ctx.translate(60, 50 - alto);
  ctx.rotate(giro);
  ctx.scale(1 + aplaste * 0.5, 1 - aplaste);
  ctx.translate(-60, -50);
  ctx.beginPath();
  ctx.rect(-20, 14, 160, 72);
  ctx.clip();
  const grad = ctx.createLinearGradient(0, 14, 0, 86);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(1, "#c3cdff");
  ctx.strokeStyle = grad;
  ctx.lineWidth = 16;
  ctx.lineJoin = "miter";
  ctx.miterLimit = 10;
  ctx.beginPath();
  PUNTOS.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.restore();
}

/** Fotogramas del salto: de `desde` a `desde + 180°`. */
function salto(ctx: CanvasRenderingContext2D, desde: number): string[] {
  const salida: string[] = [];
  for (let i = 0; i <= FOTOGRAMAS; i++) {
    const t = i / FOTOGRAMAS;
    // Giro con aceleración y frenada; salto en parábola; aplaste al aterrizar.
    const giro = desde + Math.PI * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
    const alto = Math.sin(Math.PI * Math.min(t / 0.85, 1)) * 16;
    const aplaste = t > 0.85 ? Math.sin(((t - 0.85) / 0.15) * Math.PI) * 0.12 : 0;
    dibujar(ctx, giro, alto, aplaste);
    salida.push(ctx.canvas.toDataURL("image/png"));
  }
  return salida;
}

export function FaviconAnimado() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = LADO;
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.roundRect !== "function") return;

    const aM = salto(ctx, 0);
    const aW = salto(ctx, Math.PI);

    // Un <link> propio, el último del <head>: es el que usa el navegador.
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    link.href = aM[0];
    document.head.appendChild(link);

    let vivo = true;
    let espera: ReturnType<typeof setTimeout>;
    let enM = false;

    function animar() {
      const marcos = enM ? aW : aM;
      const inicio = performance.now();
      const paso = () => {
        if (!vivo) return;
        const t = Math.min((performance.now() - inicio) / SALTO_MS, 1);
        link.href = marcos[Math.round(t * FOTOGRAMAS)];
        if (t < 1) espera = setTimeout(paso, SALTO_MS / FOTOGRAMAS);
        else {
          enM = !enM;
          espera = setTimeout(animar, PAUSA_MS);
        }
      };
      paso();
    }
    espera = setTimeout(animar, PAUSA_MS);

    return () => {
      vivo = false;
      clearTimeout(espera);
      link.remove();
    };
  }, []);

  return null;
}
