// Aviso de «trabajo completado» (sonido + notificación del navegador). Lo dispara el panel flotante de Trabajos,
// que está montado en toda la plataforma.
//
// Archivo: confirmation_002.ogg del pack Interface Sounds de Kenney (kenney.nl),
// licencia CC0: no requiere atribución.
import { openJobsDock } from "@/lib/jobs-dock-events";

const SRC = "/sounds/job-done.ogg";
const LAST_KEY = "jobs_done_sound_at";
// Varias pestañas abiertas consultan lo mismo: suena solo en la primera.
const DEDUPE_MS = 4_000;

let audio: HTMLAudioElement | null = null;

const canNotify = () => typeof window !== "undefined" && "Notification" in window;

/**
 * Pide permiso para las notificaciones del navegador. Llamarlo desde un clic
 * (abrir el panel, encolar un trabajo): algunos navegadores ignoran la
 * petición si no viene de una acción del usuario. Si ya respondió, no hace nada.
 */
export function askJobNotifications() {
  if (!canNotify() || Notification.permission !== "default") return;
  void Notification.requestPermission().catch(() => { });
}

/**
 * Trabajo terminado: suena el sonido de siempre y, si la plataforma no está a la vista
 * (otra pestaña, otra ventana), además sale una notificación del navegador.
 * La notificación va en silencio (ya suena el nuestro). Al pulsarla se vuelve
 * a la pestaña con el panel de Trabajos abierto.
 */
export function notifyJobDone({ title, body }: { title: string; body?: string }) {
  try {
    const now = Date.now();
    const last = Number(localStorage.getItem(LAST_KEY) ?? 0);
    if (now - last < DEDUPE_MS) return;
    localStorage.setItem(LAST_KEY, String(now));
  } catch { /* sin almacenamiento: avisa igual */ }

  playSound();

  const away = document.visibilityState !== "visible" || !document.hasFocus();
  if (!away || !canNotify() || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, icon: "/icon.svg", tag: "winners-job-done", silent: true });
    n.onclick = () => { window.focus(); openJobsDock(); n.close(); };
  } catch { /* p. ej. Android exige service worker: queda el sonido */ }
}

function playSound() {
  audio ??= new Audio(SRC);
  audio.volume = 0.6;
  audio.currentTime = 0;
  // El navegador lo bloquea si aún no se ha interactuado con la página: se ignora.
  void audio.play().catch(() => { });
}
