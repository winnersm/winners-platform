"""Anuncios hechos con una publicación existente, y regresiones del presupuesto.

  python3 -m unittest src.test_publicaciones
"""

from __future__ import annotations

import os
import unittest
from unittest import mock

os.environ.setdefault("CLONER_ENGINE_TOKEN", "test")
os.environ.setdefault("DATABASE_URL", "postgresql://test/test")
os.environ.setdefault("ENCRYPTION_KEY", "a" * 64)

from . import clonado  # noqa: E402
from .api import _revisor, _sin_anuncios  # noqa: E402
from .fbapi import ApiError  # noqa: E402

POST = "100_200"
TOKENS = mock.Mock(side_effect=lambda token, version: token)


def adj(**k):
    base = {"media": {"image": {"src": "https://cdn/img.jpg"}}}
    base.update(k)
    return base


def post(adjunto, **k):
    return {"id": POST, "message": "Hola", "attachments": {"data": [adjunto]}, **k}


FOTO = post(adj(type="photo", media_type="photo", description="Hola",
                url="https://www.facebook.com/photo.php?fbid=7", target={"id": "7"}))
VIDEO = post(adj(type="video_inline", media_type="video", title="T",
                 url="https://www.facebook.com/reel/555/"))
ENLACE = post(adj(type="share", media_type="link", title="Oferta", description="Ya",
                  unshimmed_url="https://tienda.com/p"),
              call_to_action={"type": "SHOP_NOW", "value": {"link": "https://tienda.com/p"}})
CARRUSEL = post(
    adj(type="multi_share_no_end_card", media_type="link", url="https://facebook.com/100",
        subattachments={"data": [
            adj(type="share", media_type="link", title="A", url="https://tienda.com/a"),
            adj(type="share", media_type="link", title="B", url="https://tienda.com/b")]}),
    call_to_action={"type": "LEARN_MORE", "value": {"link": "https://www.facebook.com/100"}})
ALBUM = post(adj(type="album", media_type="album", subattachments={"data": [adj(), adj()]}))


class Falso:
    """Graph de mentira: responde lecturas y apunta lo que se crea."""

    base = "https://graph.facebook.com/v23.0"

    def __init__(self, publicacion=None, creative=None, fallar_audiencia=False):
        self.publicacion = publicacion
        self.creative = creative or {"id": "c", "object_story_id": POST,
                                     "effective_object_story_id": POST}
        self.creados, self.subidas = [], []
        self.fallar_audiencia = fallar_audiencia

    def get(self, path, **p):
        if path == POST:
            return self.publicacion
        if path == "7":
            return {"images": [{"source": "https://cdn/grande.jpg"}]}
        if p.get("fields") == "access_token":
            return {"access_token": self}
        if path.endswith("/adimages"):
            return {"data": [{"hash": "h", "url": "https://cdn/h.jpg", "name": "h.jpg"}]}
        return {"id": path, "name": "Origen", "account_id": "1", "objective": "OUTCOME_SALES"}

    def get_all(self, path, **_):
        if path.endswith("/adsets"):
            return [{"id": "as", "name": "AS", "daily_budget": "500",
                     "promoted_object": {"pixel_id": "px_origen"},
                     "targeting": {"custom_audiences": [{"id": "1"}]}}]
        if path.endswith("/ads"):
            return [{"id": "ad", "name": "AD", "adset_id": "as", "creative": self.creative}]
        return [{"id": "ig_destino"}]

    def post(self, path, **d):
        if path.endswith("/adsets") and self.fallar_audiencia and \
                d["targeting"].get("custom_audiences"):
            raise ApiError({"message": "Custom audience not available"}, path)
        self.creados.append((path.split("/")[-1], d))
        return {"id": "n{}".format(len(self.creados))}

    def post_files(self, path, files, **_):
        self.subidas.append(path)
        return {"images": {"x": {"hash": "hash_destino"}}}

    def de(self, tipo):
        return [d for t, d in self.creados if t == tipo]


def clonar(g, **kw):
    cfg = {"SRC_CAMPAIGN_ID": "camp", "DST_ACCOUNT_ID": "act_2", "DST_PAGE_ID": "900",
           "DST_PIXEL_ID": "px_destino"}
    motor = clonado.Clonador(cfg, g, g, **kw)
    descargas = []

    def bajar(url, **_):
        descargas.append(url)
        return mock.Mock(content=b"x")

    with mock.patch.object(clonado, "Graph", TOKENS), \
            mock.patch.object(clonado.requests, "get", bajar), \
            mock.patch.object(clonado.Clonador, "_mapear_video", lambda s, v: "v_" + v):
        res = motor.ejecutar()
    res["descargas"] = descargas
    return res


class PublicacionExistente(unittest.TestCase):
    def spec(self, publicacion, creative=None):
        g = Falso(publicacion, creative)
        self.res = clonar(g)
        self.assertEqual(self.res["fallos"], [])
        self.assertEqual(self.res["creados"]["ads"], 1)
        self.payload = g.de("adcreatives")[0]
        self.assertNotIn("object_story_id", self.payload)
        s = self.payload["object_story_spec"]
        self.assertEqual((s["page_id"], s["instagram_user_id"]), ("900", "ig_destino"))
        return s

    def test_foto_sube_la_imagen_a_tamano_completo(self):
        s = self.spec(FOTO)
        self.assertEqual(s["photo_data"], {"image_hash": "hash_destino", "caption": "Hola"})
        self.assertEqual(self.res["descargas"], ["https://cdn/grande.jpg"])

    def test_video_de_un_reel(self):
        v = self.spec(VIDEO)["video_data"]
        self.assertEqual((v["video_id"], v["image_hash"], v["message"]),
                         ("v_555", "hash_destino", "Hola"))

    def test_enlace_conserva_url_y_boton(self):
        creative = {"id": "c", "object_story_id": POST, "call_to_action_type": "SHOP_NOW",
                    "url_tags": "utm=1"}
        ld = self.spec(ENLACE, creative)["link_data"]
        self.assertEqual(ld["link"], "https://tienda.com/p")
        self.assertEqual(ld["call_to_action"],
                         {"type": "SHOP_NOW", "value": {"link": "https://tienda.com/p"}})
        self.assertEqual(self.payload["url_tags"], "utm=1")
        self.assertNotIn("call_to_action_type", self.payload)

    def test_carrusel_y_aviso_de_enlace_a_la_pagina_de_origen(self):
        ld = self.spec(CARRUSEL)["link_data"]
        self.assertEqual([h["link"] for h in ld["child_attachments"]],
                         ["https://tienda.com/a", "https://tienda.com/b"])
        self.assertIs(ld["multi_share_end_card"], False)
        self.assertTrue(any("pagina de origen" in a for a in self.res["avisos"]))

    def test_spec_solo_con_la_pagina_tambien_se_rehace(self):
        self.assertIn("photo_data", self.spec(
            FOTO, {"object_story_id": POST, "object_story_spec": {"page_id": "100"}}))

    def test_lo_que_no_se_puede_rehacer_se_explica_y_se_avisa_antes(self):
        mensajes = post(adj(type="photo", media_type="photo"),
                        call_to_action={"type": "MESSAGE_PAGE", "value": {}})
        for p, texto in ((ALBUM, "album"), (mensajes, "MESSAGE_PAGE")):
            g = Falso(p)
            res = clonar(g)
            self.assertEqual(res["creados"]["ads"], 0)
            self.assertIn(texto, res["fallos"][0])
            with mock.patch.object(clonado, "Graph", TOKENS):
                self.assertIn(texto, _revisor(Falso(p))(g.creative))

    def test_revisar_no_escribe_nada_en_meta(self):
        g = Falso(FOTO)
        with mock.patch.object(clonado, "Graph", TOKENS):
            self.assertEqual(_revisor(g)(g.creative), "")
        self.assertEqual((g.creados, g.subidas), ([], []))


class AnunciosQueYaFuncionaban(unittest.TestCase):
    def test_con_contenido_propio_no_lee_publicacion_y_cambia_el_pixel(self):
        g = Falso(None, {"effective_object_story_id": POST, "call_to_action_type": "SHOP_NOW",
                         "object_story_spec": {"page_id": "100", "link_data": {
                             "link": "https://x.com", "image_hash": "h"}}})
        res = clonar(g)
        self.assertEqual(res["fallos"], [])
        c = g.de("adcreatives")[0]
        self.assertEqual(c["object_story_spec"]["link_data"]["image_hash"], "hash_destino")
        self.assertEqual(c["call_to_action_type"], "SHOP_NOW")
        self.assertEqual(g.de("adsets")[0]["promoted_object"]["pixel_id"], "px_destino")

    def test_dinamico_recrea_el_feed(self):
        g = Falso(None, {"effective_object_story_id": POST, "object_story_spec": {"page_id": "100"},
                         "asset_feed_spec": {"images": [{"hash": "h"}], "bodies": [{"text": "a"}]}})
        res = clonar(g)
        self.assertEqual(res["fallos"], [])
        self.assertEqual(g.de("adcreatives")[0]["asset_feed_spec"]["images"],
                         [{"hash": "hash_destino"}])

    def test_foto_con_contenido_propio_resube_la_imagen(self):
        g = Falso(None, {"object_story_spec": {"page_id": "100", "photo_data": {
            "image_hash": "h", "url": "https://cdn/origen.jpg"}}})
        clonar(g)
        self.assertEqual(g.de("adcreatives")[0]["object_story_spec"]["photo_data"],
                         {"image_hash": "hash_destino"})


class PresupuestoDelAdset(unittest.TestCase):
    def test_adset_anadido_con_su_presupuesto(self):
        g = Falso(FOTO)
        res = clonar(g, adsets_extra=[{"base": "as", "nombre": "Extra", "presupuesto": "900"}])
        self.assertEqual(res["fallos"], [])
        self.assertEqual([a["daily_budget"] for a in g.de("adsets")], ["500", "900"])

    def test_reintento_sin_audiencias_conserva_el_presupuesto(self):
        g = Falso(FOTO, fallar_audiencia=True)
        res = clonar(g, adsets_extra=[{"base": "as", "nombre": "Extra", "presupuesto": "900"}])
        self.assertEqual(res["creados"]["ads"], 2)
        self.assertEqual([a["daily_budget"] for a in g.de("adsets")], ["500", "900"])
        self.assertTrue(all("custom_audiences" not in a["targeting"] for a in g.de("adsets")))


class TrabajoSinAnuncios(unittest.TestCase):
    def test_cero_anuncios_con_fallos_es_error(self):
        self.assertIn("motivo", _sin_anuncios([{"creados": {"ads": 0}, "fallos": ["motivo"]}]))
        self.assertIn("caida", _sin_anuncios([{"error": "caida"}]))

    def test_con_algun_anuncio_o_sin_fallos_no_lo_es(self):
        self.assertEqual(_sin_anuncios([{"error": "x"}, {"creados": {"ads": 1}}]), "")
        self.assertEqual(_sin_anuncios([{"creados": {"ads": 0}, "fallos": []}]), "")


if __name__ == "__main__":
    unittest.main()
