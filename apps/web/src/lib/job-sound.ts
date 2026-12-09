// Sonido de «trabajo completado». Lo dispara el panel flotante de Trabajos,
// que está montado en toda la plataforma.
//
// Archivo: confirmation_002.ogg del pack Interface Sounds de Kenney (kenney.nl),
// licencia CC0: no requiere atribución.
const SRC = "/sounds/job-done.ogg";
const LAST_KEY = "jobs_done_sound_at";
// Varias pestañas abiertas consultan lo mismo: suena solo en la primera.
const DEDUPE_MS = 4_000;

let audio: HTMLAudioElement | null = null;

export function playJobDone() {
  try {
    const now = Date.now();
    const last = Number(localStorage.getItem(LAST_KEY) ?? 0);
    if (now - last < DEDUPE_MS) return;
    localStorage.setItem(LAST_KEY, String(now));
  } catch { /* sin almacenamiento: suena igual */ }

  audio ??= new Audio(SRC);
  audio.volume = 0.6;
  audio.currentTime = 0;
  // El navegador lo bloquea si aún no se ha interactuado con la página: se ignora.
  void audio.play().catch(() => { });
}
