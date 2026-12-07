"""High-quality music providers for Telegram Mini App: Hi-Fi (FLAC/320k), PromoDJ (320k), SomaFM (256-320k/AAC), World Radio (HQ)."""

from __future__ import annotations

import os
import re
import time
import urllib.parse
from dataclasses import dataclass, asdict
from typing import Any

import httpx
from bs4 import BeautifulSoup

USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36"

_CACHE: dict[str, tuple[float, Any]] = {}
CACHE_TTL = 240.0


def _cache_get(key: str) -> Any | None:
    item = _CACHE.get(key)
    if not item:
        return None
    expires_at, data = item
    if time.time() > expires_at:
        _CACHE.pop(key, None)
        return None
    return data


def _cache_set(key: str, data: Any, ttl: float = CACHE_TTL) -> Any:
    _CACHE[key] = (time.time() + ttl, data)
    return data


@dataclass
class StationItem:
    id: str
    title: str
    subtitle: str
    genre: str
    image: str
    stream_url: str
    source: str
    quality: str = "HQ"
    needs_proxy: bool = False


SOURCES_META = [
    {
        "id": "hearthis",
        "name": "Hearthis EU",
        "region": "DE Сеты",
        "description": "Европейские свежие DJ-сеты и миксы (Германия, автообновление)",
        "modes": [
            {"id": "cat:ambient", "label": "Ambient"},
            {"id": "cat:chillout", "label": "Chillout"},
            {"id": "cat:deephouse", "label": "Deep House"},
            {"id": "cat:downtempo", "label": "Downtempo"},
            {"id": "cat:lounge", "label": "Lounge"},
            {"id": "cat:electronic", "label": "Electronic"},
            {"id": "cat:techno", "label": "Techno"},
            {"id": "cat:trance", "label": "Trance"},
            {"id": "feed:new", "label": "Свежее (New)"},
            {"id": "feed:popular", "label": "Топ (Popular)"},
        ],
    },
    {
        "id": "eu_live",
        "name": "Европа Live",
        "region": "EU HQ",
        "description": "Топовые эфиры без рекламы: FR · CH · DE · UK · ES",
        "modes": [
            {"id": "all", "label": "Вся Европа"},
            {"id": "chill", "label": "Chill & Ambient"},
            {"id": "electronic", "label": "Electronic & Club"},
            {"id": "jazz", "label": "Jazz & Groove"},
            {"id": "classic", "label": "Classic & World"},
        ],
    },
    {
        "id": "promodj",
        "name": "PromoDJ",
        "region": "320k Сеты",
        "description": "Сеты, радиошоу и миксы 320 kbps",
        "modes": [
            {"id": "mixes:ambient", "label": "Миксы Ambient"},
            {"id": "mixes:chillout", "label": "Миксы Chillout"},
            {"id": "mixes:deep_house", "label": "Миксы Deep House"},
            {"id": "mixes:downtempo", "label": "Миксы Downtempo"},
            {"id": "mixes:lounge", "label": "Миксы Lounge"},
            {"id": "mixes:techno", "label": "Миксы Techno"},
            {"id": "mixes:trance", "label": "Миксы Trance"},
            {"id": "radio", "label": "Радиошоу"},
            {"id": "music:ambient", "label": "Треки Ambient"},
        ],
    },
    {
        "id": "somafm",
        "name": "SomaFM",
        "region": "US HQ",
        "description": "Независимое радио 256-320k / AAC",
        "modes": [
            {"id": "all", "label": "Все каналы"},
            {"id": "ambient", "label": "Ambient & Space"},
            {"id": "electronic", "label": "Electronic & Chill"},
            {"id": "lounge", "label": "Lounge & Jazz"},
            {"id": "rock", "label": "Indie & Rock"},
        ],
    },
    {
        "id": "radiobrowser",
        "name": "World Radio",
        "region": "EU/US Live",
        "description": "Живой каталог станций 192-320k / FLAC",
        "modes": [
            {"id": "ambient", "label": "Ambient & Meditation"},
            {"id": "chillout", "label": "Chillout EU"},
            {"id": "downtempo", "label": "Downtempo"},
            {"id": "lofi", "label": "Lo-Fi & Beats"},
            {"id": "jazz", "label": "Jazz & Soul"},
            {"id": "electronic", "label": "Electronic EU"},
            {"id": "deephouse", "label": "Deep House"},
            {"id": "classical", "label": "Classical"},
        ],
    },
    {
        "id": "hifi",
        "name": "Hi-Fi FLAC",
        "region": "FLAC / 320k",
        "description": "Аудиофильские эфиры без рекламы",
        "modes": [
            {"id": "all", "label": "Все Hi-Fi"},
            {"id": "aac", "label": "320k / 192k AAC"},
            {"id": "flac", "label": "FLAC Lossless"},
        ],
    },
]


EU_LIVE_STATIONS: list[StationItem] = [
    StationItem(
        id="eu:flux-lounge",
        title="FluxLounge (Berlin)",
        subtitle="Берлинский эмбиент, чиллаут и мягкая электроника (DE)",
        genre="chill · ambient · lounge",
        image="",
        stream_url="http://streams.fluxfm.de/lounge/mp3-320/audio/",
        source="eu_live",
        quality="320k MP3",
        needs_proxy=True,
    ),
    StationItem(
        id="eu:flux-elektro",
        title="ElektroFlux (Berlin)",
        subtitle="Независимая берлинская электроника 24/7 (DE)",
        genre="electronic · club · indie",
        image="",
        stream_url="http://streams.fluxfm.de/elektro/mp3-320/audio/",
        source="eu_live",
        quality="320k MP3",
        needs_proxy=True,
    ),
    StationItem(
        id="eu:flux-main",
        title="FluxFM Main (Berlin)",
        subtitle="Альтернатива, инди и современная сцена Берлина (DE)",
        genre="electronic · indie · chill",
        image="",
        stream_url="https://channels.fluxfm.de/FluxFM/externalembedflxhp/stream.mp3",
        source="eu_live",
        quality="320k MP3",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:dlf-nova",
        title="Deutschlandfunk Nova",
        subtitle="Немецкая музыкальная и культурная волна без рекламы (DE)",
        genre="chill · electronic · indie",
        image="",
        stream_url="https://st03.sslstream.dlf.de/dlf/03/128/mp3/stream.mp3",
        source="eu_live",
        quality="128k MP3",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:fip-electro",
        title="FIP Electro (Radio France)",
        subtitle="Парижская электроника и эмбиент без рекламы (FR)",
        genre="electronic · chill · ambient",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/67527f50-f449-45a8-b55c-844340a16b0c/400x400_rf_fip_electro_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipelectro-hifi.aac",
        source="eu_live",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:fip-live",
        title="FIP Live (Radio France)",
        subtitle="Культовый европейский кураторский эфир (FR)",
        genre="classic · world · jazz",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/80c24192-45e0-446c-a23e-1f497810207e/400x400_rf_fip_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fip-hifi.aac",
        source="eu_live",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:fip-jazz",
        title="FIP Jazz (Radio France)",
        subtitle="Живой джаз, соул и мягкий вечерний грув (FR)",
        genre="jazz · groove · lounge",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/5402026f-3695-45e0-83ec-227a8286b249/400x400_rf_fip_jazz_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipjazz-hifi.aac",
        source="eu_live",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:fip-groove",
        title="FIP Groove (Radio France)",
        subtitle="Фанк, соул, трип-хоп и глубокий чилл (FR)",
        genre="jazz · groove · chill",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/58a15685-6359-4a34-b08d-4902b6088022/400x400_rf_fip_groove_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipgroove-hifi.aac",
        source="eu_live",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:fip-monde",
        title="FIP Monde (Radio France)",
        subtitle="Музыка мира, этника и акустика без рекламы (FR)",
        genre="classic · world · chill",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/c0f22a87-d8e0-4c9a-9456-e33c2a17f5e1/400x400_rf_fip_monde_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipworld-hifi.aac",
        source="eu_live",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:swiss-jazz",
        title="Radio Swiss Jazz",
        subtitle="Швейцарский джаз и соул без рекламы 24/7 (CH)",
        genre="jazz · groove · chill",
        image="",
        stream_url="https://stream.srg-ssr.ch/srgssr/rsj/mp3/128",
        source="eu_live",
        quality="128k MP3",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:swiss-classic",
        title="Radio Swiss Classic",
        subtitle="Швейцарская классика без ведущих и рекламы (CH)",
        genre="classic · world · chill",
        image="",
        stream_url="https://stream.srg-ssr.ch/srgssr/rsc_de/mp3/128",
        source="eu_live",
        quality="128k MP3",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:swiss-pop",
        title="Radio Swiss Pop",
        subtitle="Мягкий европейский поп и акустика без рекламы (CH)",
        genre="chill · classic",
        image="",
        stream_url="https://stream.srg-ssr.ch/srgssr/rsp/mp3/128",
        source="eu_live",
        quality="128k MP3",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:nts-1",
        title="NTS Radio 1 (London)",
        subtitle="Живые авторские DJ-сеты из Лондона 24/7 (UK)",
        genre="electronic · club · chill",
        image="",
        stream_url="https://stream-relay-geo.ntslive.net/stream?client=direct",
        source="eu_live",
        quality="Live HQ",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:nts-2",
        title="NTS Radio 2 (London)",
        subtitle="Второй поток Лондона: эмбиент, эклектика, электроника (UK)",
        genre="electronic · chill · ambient",
        image="",
        stream_url="https://stream-relay-geo.ntslive.net/stream2?client=direct",
        source="eu_live",
        quality="Live HQ",
        needs_proxy=False,
    ),
    StationItem(
        id="eu:ibiza-global",
        title="Ibiza Global Radio",
        subtitle="Глубокий хаус и электроника с Ибицы (ES)",
        genre="electronic · club",
        image="",
        stream_url="https://stream.rcast.net/253459",
        source="eu_live",
        quality="Live MP3",
        needs_proxy=False,
    ),
]


async def fetch_eu_live(mode: str = "all") -> list[dict[str, Any]]:
    items = EU_LIVE_STATIONS
    if mode != "all":
        m = mode.lower()
        items = [s for s in items if m in s.genre.lower()]
    return [asdict(s) for s in items]


async def fetch_hearthis(mode: str = "cat:ambient") -> list[dict[str, Any]]:
    """Fetch constantly updating European DJ mixes & tracks from Hearthis.at (Germany, public API v2)."""
    allowed_cats = {
        "ambient", "chillout", "deephouse", "downtempo", "lounge",
        "electronic", "techno", "trance", "acoustic", "house",
    }
    if mode == "feed:new":
        api_url = "https://api-v2.hearthis.at/feed/?type=new&page=1&count=24"
        fallback_genre = "new mix"
    elif mode == "feed:popular":
        api_url = "https://api-v2.hearthis.at/feed/?type=popular&page=1&count=24"
        fallback_genre = "popular mix"
    else:
        slug = mode.split(":", 1)[1] if ":" in mode else mode
        if slug not in allowed_cats:
            slug = "ambient"
        api_url = f"https://api-v2.hearthis.at/categories/{slug}/?page=1&count=24"
        fallback_genre = slug

    cache_key = f"hearthis_v2:{api_url}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    async with httpx.AsyncClient(timeout=14.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        resp = await client.get(api_url)
        resp.raise_for_status()
        payload = resp.json()

    rows = payload if isinstance(payload, list) else []
    items: list[dict[str, Any]] = []
    for idx, tr in enumerate(rows):
        if not isinstance(tr, dict):
            continue
        stream_url = str(tr.get("stream_url") or "").strip()
        if not stream_url:
            continue
        title = str(tr.get("title") or "Untitled Mix").strip()
        user_obj = tr.get("user") if isinstance(tr.get("user"), dict) else {}
        artist = str(user_obj.get("username") or "Hearthis EU").strip()
        genre = str(tr.get("genre") or fallback_genre).strip()
        art = str(tr.get("artwork_url") or user_obj.get("avatar_url") or "").strip()
        dur_sec = 0
        try:
            dur_sec = int(float(tr.get("duration") or 0))
        except Exception:
            dur_sec = 0
        dur_label = f"{dur_sec // 60} мин" if dur_sec >= 60 else "EU Mix"
        items.append(
            asdict(
                StationItem(
                    id=f"hearthis:{tr.get('id', idx)}",
                    title=title,
                    subtitle=f"{artist} · {dur_label}",
                    genre=genre,
                    image=art,
                    stream_url=stream_url,
                    source="hearthis",
                    quality="EU Mix",
                    needs_proxy=True,
                )
            )
        )
        if len(items) >= 24:
            break

    return _cache_set(cache_key, items, ttl=180.0)


HIFI_STATIONS: list[StationItem] = [
    StationItem(
        id="hifi:rp-mellow-320",
        title="Radio Paradise — Mellow Mix",
        subtitle="Спокойный аудиофильский микс без рекламы (US)",
        genre="mellow · ambient · acoustic",
        image="https://img.radioparadise.com/channels/1/logo.png",
        stream_url="https://stream.radioparadise.com/mellow-320",
        source="hifi",
        quality="320k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-main-320",
        title="Radio Paradise — Main Mix",
        subtitle="Легендарный эклектичный эфир (US)",
        genre="eclectic · indie · world",
        image="https://img.radioparadise.com/channels/0/logo.png",
        stream_url="https://stream.radioparadise.com/aac-320",
        source="hifi",
        quality="320k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-global-320",
        title="Radio Paradise — Global Mix",
        subtitle="Этника, мировая музыка и глубокий звук (US)",
        genre="world · ethnic · chill",
        image="https://img.radioparadise.com/channels/3/logo.png",
        stream_url="https://stream.radioparadise.com/global-320",
        source="hifi",
        quality="320k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-rock-320",
        title="Radio Paradise — Rock Mix",
        subtitle="Классический и современный рок в Hi-Fi (US)",
        genre="rock · progressive",
        image="https://img.radioparadise.com/channels/2/logo.png",
        stream_url="https://stream.radioparadise.com/rock-320",
        source="hifi",
        quality="320k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:fip-electro",
        title="FIP Electro (Radio France)",
        subtitle="Французская электроника и эмбиент без рекламы (FR)",
        genre="electronic · ambient · downtempo",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/67527f50-f449-45a8-b55c-844340a16b0c/400x400_rf_fip_electro_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipelectro-hifi.aac",
        source="hifi",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:fip-main",
        title="FIP Live (Radio France)",
        subtitle="Культовый европейский кураторский эфир (FR)",
        genre="eclectic · groove · world",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/80c24192-45e0-446c-a23e-1f497810207e/400x400_rf_fip_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fip-hifi.aac",
        source="hifi",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:fip-jazz",
        title="FIP Jazz (Radio France)",
        subtitle="Живой джаз, соул и мягкий грув (FR)",
        genre="jazz · soul · lounge",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/5402026f-3695-45e0-83ec-227a8286b249/400x400_rf_fip_jazz_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipjazz-hifi.aac",
        source="hifi",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:fip-groove",
        title="FIP Groove (Radio France)",
        subtitle="Фанк, соул, трип-хоп и чилл (FR)",
        genre="groove · funk · triphop",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/58a15685-6359-4a34-b08d-4902b6088022/400x400_rf_fip_groove_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipgroove-hifi.aac",
        source="hifi",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:fip-world",
        title="FIP Monde (Radio France)",
        subtitle="Музыка мира и акустика без рекламы (FR)",
        genre="world · acoustic",
        image="https://www.radiofrance.fr/s3/cruiser-production/2022/05/c0f22a87-d8e0-4c9a-9456-e33c2a17f5e1/400x400_rf_fip_monde_carre.jpg",
        stream_url="https://icecast.radiofrance.fr/fipworld-hifi.aac",
        source="hifi",
        quality="192k AAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-mellow-flac",
        title="Radio Paradise Mellow (FLAC)",
        subtitle="Lossless 1441 kbps · Android / Desktop",
        genre="lossless · mellow · flac",
        image="https://img.radioparadise.com/channels/1/logo.png",
        stream_url="https://stream.radioparadise.com/mellow-flac",
        source="hifi",
        quality="FLAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-main-flac",
        title="Radio Paradise Main (FLAC)",
        subtitle="Lossless 1441 kbps · Android / Desktop",
        genre="lossless · eclectic · flac",
        image="https://img.radioparadise.com/channels/0/logo.png",
        stream_url="https://stream.radioparadise.com/flac",
        source="hifi",
        quality="FLAC",
        needs_proxy=False,
    ),
    StationItem(
        id="hifi:rp-global-flac",
        title="Radio Paradise Global (FLAC)",
        subtitle="Lossless 1441 kbps · Android / Desktop",
        genre="lossless · world · flac",
        image="https://img.radioparadise.com/channels/3/logo.png",
        stream_url="https://stream.radioparadise.com/global-flac",
        source="hifi",
        quality="FLAC",
        needs_proxy=False,
    ),
]


async def fetch_hifi(mode: str = "all") -> list[dict[str, Any]]:
    items = HIFI_STATIONS
    if mode == "flac":
        items = [s for s in items if s.quality == "FLAC"]
    elif mode == "aac":
        items = [s for s in items if "AAC" in s.quality]
    return [asdict(s) for s in items]


def _pick_somafm_best_stream(ch: dict[str, Any]) -> tuple[str, str]:
    """Select the highest quality SomaFM stream (320k MP3 > 256k MP3 > 128k AAC)."""
    ch_id = ch.get("id", "")
    playlists = ch.get("playlists") or []
    urls = " ".join(p.get("url", "") for p in playlists)

    if f"{ch_id}320.pls" in urls:
        return f"https://ice2.somafm.com/{ch_id}-320-mp3", "320k MP3"
    if f"{ch_id}256.pls" in urls:
        return f"https://ice2.somafm.com/{ch_id}-256-mp3", "256k MP3"
    if f"{ch_id}130.pls" in urls:
        return f"https://ice2.somafm.com/{ch_id}-128-aac", "128k AAC"
    return f"https://ice2.somafm.com/{ch_id}-128-mp3", "128k MP3"


async def fetch_somafm(mode: str = "all") -> list[dict[str, Any]]:
    cache_key = f"somafm_hq:{mode}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    async with httpx.AsyncClient(timeout=10.0, headers={"User-Agent": USER_AGENT}) as client:
        resp = await client.get("https://somafm.com/channels.json")
        resp.raise_for_status()
        channels = resp.json().get("channels", [])

    items: list[dict[str, Any]] = []
    for ch in channels:
        ch_id = ch.get("id", "")
        genre_raw = (ch.get("genre") or "").lower()
        title = ch.get("title", ch_id)
        desc = ch.get("description", "")
        last_playing = ch.get("lastPlaying", "")

        if mode != "all":
            haystack = f"{genre_raw} {title.lower()} {desc.lower()}"
            if mode == "ambient" and not any(k in haystack for k in ("ambient", "space", "drone", "sleep", "meditat")):
                continue
            elif mode == "electronic" and not any(k in haystack for k in ("electronic", "chill", "groove", "house", "trip", "downtempo")):
                continue
            elif mode == "lounge" and not any(k in haystack for k in ("lounge", "jazz", "bossa", "retro", "tiki")):
                continue
            elif mode == "rock" and not any(k in haystack for k in ("rock", "indie", "pop", "folk", "metal")):
                continue

        image = ch.get("xlimage") or ch.get("largeimage") or ch.get("image") or ""
        stream_url, quality = _pick_somafm_best_stream(ch)
        items.append(
            asdict(
                StationItem(
                    id=f"somafm:{ch_id}",
                    title=title,
                    subtitle=last_playing or desc,
                    genre=ch.get("genre", "radio"),
                    image=image,
                    stream_url=stream_url,
                    source="somafm",
                    quality=quality,
                    needs_proxy=False,
                )
            )
        )

    # Sort highest quality streams (320k, 256k) to the top
    def q_rank(it: dict[str, Any]) -> int:
        q = it.get("quality", "")
        if "320" in q:
            return 0
        if "256" in q:
            return 1
        if "AAC" in q:
            return 2
        return 3

    items.sort(key=q_rank)
    return _cache_set(cache_key, items)


async def fetch_promodj(mode: str = "mixes:ambient") -> list[dict[str, Any]]:
    allowed_genres = {"ambient", "chillout", "deep_house", "downtempo", "lounge", "techno", "trance"}
    if mode == "radio":
        url = "https://promodj.com/radio"
        genre_label = "radio show"
    elif ":" in mode:
        section, slug = mode.split(":", 1)
        if section not in ("mixes", "music"):
            section = "mixes"
        if slug not in allowed_genres:
            slug = "ambient"
        url = f"https://promodj.com/{section}/{slug}"
        genre_label = slug.replace("_", " ")
    else:
        slug = mode if mode in allowed_genres else "ambient"
        url = f"https://promodj.com/mixes/{slug}"
        genre_label = slug.replace("_", " ")

    cache_key = f"promodj_v2:{url}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    async with httpx.AsyncClient(timeout=14.0, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        html = resp.text

    soup = BeautifulSoup(html, "html.parser")
    items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    for block in soup.select("div.track2"):
        # Prefer /source/ (original bitrate, typically 320 kbps) over /download/
        source_link = block.find("a", href=re.compile(r"https?://promodj\.com/source/\d+/.*\.mp3"))
        dl_link = block.find("a", href=re.compile(r"https?://promodj\.com/download/\d+/.*\.mp3"))
        link = source_link or dl_link
        if not link:
            continue
        mp3_url = link.get("href", "")
        if not mp3_url or mp3_url in seen_urls:
            continue
        seen_urls.add(mp3_url)

        # Bitrate badge from PromoDJ DOM
        br_el = block.select_one(".player_standard_tool__bitrate")
        br_text = br_el.get_text(strip=True) if br_el else ""
        quality = f"{br_text}k MP3" if br_text.isdigit() else "320k MP3"

        # Styles
        styles_el = block.select_one(".player_standard_tool__styles")
        styles = styles_el.get_text(strip=True) if styles_el else genre_label

        # Clean title / artist
        filename = urllib.parse.unquote(mp3_url.split("/")[-1])
        clean_name = re.sub(r"\s*\(promodj\.com\)\.mp3$", "", filename, flags=re.IGNORECASE).strip()
        if " - " in clean_name:
            artist, title = clean_name.split(" - ", 1)
        else:
            artist, title = "PromoDJ", clean_name

        # Cover image from background-image CSS or <img> inside track block
        block_html = str(block)
        image = ""
        m_cover = re.search(r"https://cdn\.promodj\.com/afs/[^\"\'\)\s;]+", block_html)
        if m_cover:
            image = m_cover.group(0)
            # Upgrade tiny 100x100 resize to higher resolution if possible
            image = image.replace("100x100", "300x300")

        items.append(
            asdict(
                StationItem(
                    id=f"promodj:{mode}:{len(items)}",
                    title=title.strip(),
                    subtitle=artist.strip(),
                    genre=styles,
                    image=image,
                    stream_url=mp3_url,
                    source="promodj",
                    quality=quality,
                    needs_proxy=True,
                )
            )
        )
        if len(items) >= 30:
            break

    return _cache_set(cache_key, items)


async def fetch_radiobrowser(mode: str = "ambient") -> list[dict[str, Any]]:
    tag_map = {
        "ambient": "ambient",
        "chillout": "chillout",
        "downtempo": "downtempo",
        "lofi": "lofi",
        "jazz": "jazz",
        "electronic": "electronic",
        "deephouse": "deep house",
        "classical": "classical",
    }
    tag = tag_map.get(mode, "ambient")
    cache_key = f"rb_hq:{tag}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    params = {
        "tag": tag,
        "limit": 80,
        "hidebroken": "true",
        "order": "bitrate",
        "reverse": "true",
    }
    async with httpx.AsyncClient(timeout=10.0, headers={"User-Agent": USER_AGENT}) as client:
        resp = await client.get("https://de1.api.radio-browser.info/json/stations/search", params=params)
        resp.raise_for_status()
        stations = resp.json()

    eu_us = {
        "US", "GB", "DE", "FR", "NL", "CH", "SE", "NO", "FI", "DK",
        "AT", "BE", "IT", "ES", "PL", "CA", "IE", "CZ", "PT",
    }

    items: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for st in stations:
        stream_url = st.get("url_resolved") or st.get("url") or ""
        if not stream_url or stream_url.endswith(".m3u8"):
            continue
        codec = (st.get("codec") or "").upper()
        bitrate = int(st.get("bitrate") or 0)
        # Filter strictly for high quality: FLAC or >= 192 kbps (ignore bogus huge numbers like 80000)
        if codec != "FLAC" and not (192 <= bitrate <= 1500):
            continue

        country = (st.get("countrycode") or "").upper()
        if country and country not in eu_us:
            continue

        name = (st.get("name") or "Radio").strip()
        if name.lower() in seen_names:
            continue
        seen_names.add(name.lower())

        favicon = st.get("favicon") or ""
        if favicon.startswith("http://"):
            favicon = ""

        quality = "FLAC" if codec == "FLAC" else f"{bitrate}k {codec or 'MP3'}"
        items.append(
            asdict(
                StationItem(
                    id=f"rb:{st.get('stationuuid', len(items))}",
                    title=name,
                    subtitle=f"{country or 'EU/US'} · {quality}",
                    genre=tag,
                    image=favicon,
                    stream_url=stream_url,
                    source="radiobrowser",
                    quality=quality,
                    needs_proxy=stream_url.startswith("http://"),
                )
            )
        )
        if len(items) >= 28:
            break

    return _cache_set(cache_key, items)


async def fetch_yandex(mode: str = "calm") -> dict[str, Any]:
    token = os.getenv("YANDEX_MUSIC_TOKEN", "").strip()
    if not token:
        return {
            "configured": False,
            "message": "Токен Яндекс.Музыки не задан (YANDEX_MUSIC_TOKEN). PromoDJ 320k, Hi-Fi EU/US и SomaFM работают без токена.",
            "items": [],
        }
    return {
        "configured": True,
        "message": "Яндекс.Музыка подключена",
        "items": [],
    }
