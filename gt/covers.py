"""Descarga de portadas de IGDB a covers/.

Las portadas se guardan TAL CUAL las entrega IGDB (WebP de t_cover_big,
264×374, ~15-25 KB). Antes se recortaban y recodificaban a PNG con Pillow,
lo que multiplicaba por ~8 el peso de cada fichero sin ganar calidad.

Pillow ya no es necesario. Si está instalado, sólo se usa para el ZIP de
portadas exportadas (recorte a 264×352 PNG para herramientas externas).
"""
import io
import os
import re
import ssl
import urllib.request

from .config import COVER_DPI, COVER_H, COVER_W, COVERS_DIR
from .log import log

_ssl_ctx = ssl.create_default_context()
_PIL = None

COVER_EXT = '.webp'
LEGACY_EXTS = ('.png', '.jpg', '.jpeg')


def _pil():
    """Importa Pillow bajo demanda; None si no está instalado."""
    global _PIL
    if _PIL is None:
        try:
            from PIL import Image
            _PIL = Image
        except ImportError:
            _PIL = False
    return _PIL or None


def sniff_ext(raw_bytes):
    """Extensión según la firma del fichero (para el ZIP)."""
    b = raw_bytes[:12]
    if b[:4] == b'RIFF' and b[8:12] == b'WEBP':
        return '.webp'
    if b[:8] == b'\x89PNG\r\n\x1a\n':
        return '.png'
    if b[:3] == b'\xff\xd8\xff':
        return '.jpg'
    return '.img'


def normalize(raw_bytes):
    """Recorta y escala a 264×352 PNG (sólo para exportar).

    Devuelve (bytes, extensión). Sin Pillow devuelve el original con la
    extensión que le corresponde por su firma.
    """
    Image = _pil()
    if not Image:
        return raw_bytes, sniff_ext(raw_bytes)
    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert('RGBA')
        target_ratio = COVER_W / COVER_H
        src_ratio = img.width / img.height
        if src_ratio > target_ratio:
            new_h, new_w = COVER_H, int(img.width * COVER_H / img.height)
        else:
            new_w, new_h = COVER_W, int(img.height * COVER_W / img.width)
        img = img.resize((new_w, new_h), Image.LANCZOS)
        left = (new_w - COVER_W) // 2
        top = (new_h - COVER_H) // 2
        img = img.crop((left, top, left + COVER_W, top + COVER_H))
        out = io.BytesIO()
        img.save(out, format='PNG', dpi=(COVER_DPI, COVER_DPI))
        return out.getvalue(), '.png'
    except Exception as e:
        log(f'no se pudo normalizar: {e}', 'COVER')
        return raw_bytes, sniff_ext(raw_bytes)


def _safe(image_id):
    return re.sub(r'[^A-Za-z0-9_-]', '', str(image_id or ''))


def local_path(image_id):
    """Ruta (nueva, WebP) donde se guarda la portada."""
    safe = _safe(image_id)
    return os.path.join(COVERS_DIR, f'{safe}{COVER_EXT}') if safe else None


def existing_path(image_id):
    """Ruta del fichero que ya existe para este id (WebP o PNG heredado)."""
    safe = _safe(image_id)
    if not safe:
        return None
    for ext in (COVER_EXT,) + LEGACY_EXTS:
        p = os.path.join(COVERS_DIR, safe + ext)
        if os.path.exists(p):
            return p
    return None


def has_local(image_id):
    return bool(existing_path(image_id))


def public_url(image_id):
    """URL /covers/… del fichero local, o None si no está en disco."""
    p = existing_path(image_id)
    return f'/covers/{os.path.basename(p)}' if p else None


def download(image_id):
    """Descarga la portada si falta y la deja en covers/. Devuelve la ruta o None."""
    path = local_path(image_id)
    if not path:
        return None
    found = existing_path(image_id)
    if found:
        return found
    for size in ('t_cover_big', 't_original'):
        url = f'https://images.igdb.com/igdb/image/upload/{size}/{image_id}.webp'
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, context=_ssl_ctx, timeout=15) as r:
                raw = r.read()
            if len(raw) > 1000:
                tmp = path + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(raw)
                os.replace(tmp, path)
                log(f'{image_id} guardada ({len(raw) // 1024} KB)', 'COVER')
                return path
        except Exception as e:
            log(f'{size}/{image_id}: {e}', 'COVER')
    return None


def cdn_url(image_id, size='t_cover_big'):
    return f'https://images.igdb.com/igdb/image/upload/{size}/{image_id}.webp' if image_id else None


def cleanup_orphans(keep_ids):
    """Borra de covers/ las portadas cuyo id NO esté en `keep_ids`.

    Un `keep_ids` vacío se ignora por seguridad (evita vaciar la carpeta si la
    biblioteca aún no cargó). Devuelve (nº borradas, bytes liberados).
    """
    keep = {str(k) for k in (keep_ids or set()) if k}
    if not keep:
        return 0, 0
    removed, freed = 0, 0
    try:
        for f in os.listdir(COVERS_DIR):
            if not f.lower().endswith(('.png', '.webp', '.jpg', '.jpeg')):
                continue
            if os.path.splitext(f)[0] in keep:
                continue
            p = os.path.join(COVERS_DIR, f)
            try:
                size = os.path.getsize(p)
                os.remove(p)
                removed += 1
                freed += size
            except OSError:
                continue
    except OSError:
        pass
    if removed:
        log(f'{removed} portadas huérfanas eliminadas ({freed // 1024} KB)', 'COVER')
    return removed, freed


def safe_filename(name):
    return re.sub(r'[\\/:*?"<>|]', '', str(name or 'juego')).strip().replace(' ', '_')[:80]
