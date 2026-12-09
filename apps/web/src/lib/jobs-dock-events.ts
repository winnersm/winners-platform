// Comunicación con el panel flotante de Trabajos desde cualquier pantalla.
const OPEN = "jobs-dock:open";
const CHANGED = "jobs-dock:changed";

export type JobsDockSeccion = "meta" | "clonaciones";

/**
 * Abre el panel sin salir de la pantalla actual. Con `seccion`, en esa pestaña
 * (sin ella se queda en la última). Se tipa aparte porque también se pasa
 * directo como `onClick`, que mandaría el evento del ratón.
 */
export function openJobsDock(seccion?: JobsDockSeccion | unknown) {
  const detail = seccion === "meta" || seccion === "clonaciones" ? seccion : undefined;
  window.dispatchEvent(new CustomEvent(OPEN, { detail }));
}

/** Avisa de que se encoló algo: el panel se actualiza sin esperar a su próxima consulta. */
export function notifyJobsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

export const JOBS_DOCK_EVENTS = { OPEN, CHANGED };
