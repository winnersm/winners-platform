"""Anuncios hechos con una publicacion existente («Usar publicacion existente»).

Su creative solo trae `object_story_id`: el contenido (texto, imagen, enlace,
boton) vive en la publicacion. El clonador no reutiliza publicaciones entre
cuentas, asi que se lee la original y se arma con ella un `object_story_spec`
nuevo, que Meta publica en la pagina de destino.

Es el equivalente de `specFromPost` en apps/web/src/lib/meta-api.ts. Aqui los
medios no se reutilizan: se resuben a la cuenta destino con las dos funciones
que recibe `spec_de_publicacion`.
"""

import re
from typing import Any, Callable, Dict, List, Optional

from .fbapi import ApiError

_ADJUNTO = "media_type,type,title,description,url,unshimmed_url,media,target"
POST_FIELDS = "message,call_to_action,attachments{{{0},subattachments.limit(10){{{0}}}}}".format(_ADJUNTO)

_CLAVES_CONTENIDO = ("link_data", "video_data", "photo_data", "template_data", "text_data")


def tiene_contenido(spec: Optional[Dict[str, Any]]) -> bool:
    """¿El spec trae el anuncio, o solo la pagina y la cuenta de Instagram?"""
    return any((spec or {}).get(k) for k in _CLAVES_CONTENIDO)


def publicacion_a_rehacer(creative: Dict[str, Any]) -> Optional[str]:
    """Id de la publicacion si es lo unico que describe el anuncio; si no, None."""
    if creative.get("asset_feed_spec") or tiene_contenido(creative.get("object_story_spec")):
        return None
    return creative.get("effective_object_story_id") or creative.get("object_story_id") or None


def _datos(nodo: Optional[Dict[str, Any]], edge: str) -> List[Dict[str, Any]]:
    return ((nodo or {}).get(edge) or {}).get("data") or []


def _imagen(adj: Dict[str, Any]) -> str:
    return ((adj.get("media") or {}).get("image") or {}).get("src") or ""


def _enlace(adj: Dict[str, Any]) -> str:
    return adj.get("unshimmed_url") or adj.get("url") or ""


def _es_video(adj: Dict[str, Any]) -> bool:
    return (adj.get("media_type") or "").lower() == "video"


def _id_video(adj: Dict[str, Any]) -> str:
    """El id viene en target o, en los reels, solo en la URL (/reel/ID o /videos/ID)."""
    en_url = re.search(r"/(?:reel|videos)/(\d+)", adj.get("url") or "")
    return (adj.get("target") or {}).get("id") or (en_url.group(1) if en_url else "")


def _sin_vacios(d: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in d.items() if v not in (None, "")}


def spec_de_publicacion(post_id: str, post: Dict[str, Any], creative: Dict[str, Any],
                        subir_imagen: Callable[[str, str], str],
                        subir_video: Callable[[str], str]) -> Dict[str, Any]:
    """`object_story_spec` con el contenido de la publicacion y medios del destino.

    `subir_imagen(url, id_de_foto)` devuelve el hash en la cuenta destino y
    `subir_video(video_id)` el id alli; las dos lanzan ApiError si no pueden.
    Lo que no se puede recrear fielmente tambien lanza: mejor sin anuncio y con
    el motivo a la vista que un anuncio distinto del original.
    """
    def error(motivo: str) -> ApiError:
        return ApiError({"message": "no se puede rehacer la publicacion {}: {}".format(
            post_id, motivo)}, "creative")

    mensaje = post.get("message") or ""
    adjunto = (_datos(post, "attachments") or [{}])[0]
    tarjetas = _datos(adjunto, "subattachments")
    tipo = adjunto.get("type") or ""
    es_carrusel = tipo.startswith("multi_share")   # multi_share, multi_share_no_end_card

    boton = post.get("call_to_action") or {}
    # En fotos y videos la URL del adjunto es la propia foto o reel, no un destino:
    # solo las publicaciones de enlace y los carruseles la usan como link.
    link = (boton.get("value") or {}).get("link") or (
        _enlace(adjunto) if tipo == "share" or es_carrusel else "")
    tipo_boton = boton.get("type") or creative.get("call_to_action_type") or ""
    if tipo_boton == "NO_BUTTON":
        tipo_boton = ""
    if tipo_boton and not link:
        raise error("su boton «{}» no lleva a un enlace y se perderia al copiarlo".format(tipo_boton))

    def cta(destino: str) -> Optional[Dict[str, Any]]:
        return {"type": tipo_boton, "value": {"link": destino}} if tipo_boton and destino else None

    def descripcion(adj: Dict[str, Any]) -> str:
        # En las fotos Meta repite ahi el texto de la publicacion.
        d = adj.get("description") or ""
        return "" if d == mensaje else d

    def imagen(adj: Dict[str, Any]) -> str:
        url = _imagen(adj)
        if not url:
            return ""
        foto = (adj.get("target") or {}).get("id") if adj.get("media_type") == "photo" else ""
        return subir_imagen(url, foto or "")

    spec: Dict[str, Any] = {"page_id": post_id.split("_")[0]}
    base = creative.get("object_story_spec") or {}
    ig = base.get("instagram_user_id") or creative.get("instagram_user_id")
    if ig:
        spec["instagram_user_id"] = ig

    if len(tarjetas) > 1 and not es_carrusel:
        raise error("el formato «{}» no se puede recrear como anuncio".format(tipo or "album"))

    if len(tarjetas) > 1:
        # Se comprueba antes de subir nada: sin su imagen, la tarjeta saldria distinta.
        for i, t in enumerate(tarjetas, 1):
            if not _imagen(t) and not (_es_video(t) and _id_video(t)):
                raise error("Meta no devuelve la imagen de la tarjeta {} del carrusel".format(i))
        hijos = []
        for t in tarjetas:
            destino = _enlace(t) or link
            hijos.append(_sin_vacios({
                "link": destino, "name": t.get("title"), "description": t.get("description"),
                "image_hash": imagen(t),
                "video_id": subir_video(_id_video(t)) if _es_video(t) and _id_video(t) else "",
                "call_to_action": cta(destino),
            }))
        spec["link_data"] = _sin_vacios({
            "link": link or _enlace(tarjetas[0]), "message": mensaje,
            "child_attachments": hijos, "call_to_action": cta(link),
        })
        if tipo.endswith("no_end_card"):
            spec["link_data"]["multi_share_end_card"] = False
    elif _es_video(adjunto):
        video = _id_video(adjunto) or creative.get("video_id") or ""
        if not video:
            raise error("no se encontro el video de la publicacion")
        spec["video_data"] = _sin_vacios({
            "video_id": subir_video(video), "message": mensaje, "title": adjunto.get("title"),
            "link_description": descripcion(adjunto), "image_hash": imagen(adjunto),
            "call_to_action": cta(link),
        })
    elif link:
        spec["link_data"] = _sin_vacios({
            "link": link, "message": mensaje, "name": adjunto.get("title"),
            "description": descripcion(adjunto), "image_hash": imagen(adjunto),
            "call_to_action": cta(link),
        })
    elif _imagen(adjunto):
        spec["photo_data"] = _sin_vacios({"image_hash": imagen(adjunto), "caption": mensaje})
    elif mensaje and not adjunto:
        spec["text_data"] = {"message": mensaje}
    else:
        raise error("el formato «{}» no se puede recrear como anuncio".format(tipo or "desconocido"))
    return spec


def enlaces_a_la_pagina(spec: Dict[str, Any], page_id: str) -> bool:
    """¿Algun enlace del anuncio lleva a la pagina de origen?"""
    ld = spec.get("link_data") or {}
    nodos = [ld, spec.get("video_data") or {}] + (ld.get("child_attachments") or [])
    urls = [n.get("link") or ((n.get("call_to_action") or {}).get("value") or {}).get("link") or ""
            for n in nodos]
    return any(re.search(r"facebook\.com/(?:profile\.php\?id=)?{}\b".format(re.escape(page_id)), u)
               for u in urls)
