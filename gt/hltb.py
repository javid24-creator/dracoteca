"""Cliente de HowLongToBeat (envoltorio sobre howlongtobeatpy)."""
import asyncio

from .log import log
from .matching import hltb_base_name, hltb_score


class HLTBUnavailable(RuntimeError):
    """howlongtobeatpy no está instalado."""


def _lib():
    try:
        from howlongtobeatpy import HowLongToBeat, SearchModifiers
        return HowLongToBeat, SearchModifiers
    except ImportError:
        raise HLTBUnavailable(
            'Falta howlongtobeatpy. Instálalo con: pip install -r requirements.txt')


def _hours(v):
    if v is None or v <= 0:
        return None
    return round(v, 1) if (v % 1) else int(v)


def entry_to_dict(e):
    img = getattr(e, 'game_image_url', None) or ''
    if img and not img.startswith('http'):
        img = f'https://howlongtobeat.com/games/{img}'
    return {
        'id':            e.game_id,
        'name':          e.game_name,
        'imageUrl':      img or None,
        'mainStory':     _hours(e.main_story),
        'mainExtra':     _hours(e.main_extra),
        'completionist': _hours(e.completionist),
    }


def search(name, force_id=None):
    """Busca un juego. Devuelve (mejor, ranked) o (None, None) si no hay nada."""
    HowLongToBeat, SearchModifiers = _lib()
    base_name = hltb_base_name(name)
    log(f'"{base_name}"' + (f' ID:{force_id}' if force_id else ''), 'HLTB')

    def score(e):
        return hltb_score(base_name, e.game_name, e.main_story)

    async def run():
        if force_id:
            res = await HowLongToBeat(0.0).async_search_from_id(int(force_id))
            if res:
                return [res], res
        results = await HowLongToBeat(0.0).async_search(base_name, SearchModifiers.HIDE_DLC)
        if not results:
            results = await HowLongToBeat(0.0).async_search(name, SearchModifiers.HIDE_DLC)
        if not results:
            return None, None
        if force_id:
            match = next((r for r in results if str(r.game_id) == str(force_id)), None)
            best = match or max(results, key=score)
        else:
            best = max(results, key=score)
        return sorted(results, key=lambda r: -score(r)), best

    loop = asyncio.new_event_loop()
    try:
        ranked, best = loop.run_until_complete(run())
    finally:
        loop.close()

    if not best:
        return None, None, base_name
    log(f'{best.game_name} — {_hours(best.main_story)}h', 'HLTB')
    return best, ranked, base_name
