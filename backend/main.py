"""FastAPI server for 3D Mine (@KOTEHOKbot) — 3D Marketplace, Multiplayer Room, Arcade Relay & CRM."""

from __future__ import annotations

import asyncio
import base64
import datetime
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import urllib.parse
from pathlib import Path

import httpx
from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from providers import (
    SOURCES_META,
    USER_AGENT,
    fetch_eu_live,
    fetch_hearthis,
    fetch_hifi,
    fetch_promodj,
    fetch_radiobrowser,
    fetch_somafm,
    fetch_yandex,
)

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    for env_path in (BASE_DIR / ".env", BASE_DIR / "bot" / ".env"):
        if not env_path.exists():
            continue
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


_load_dotenv()

_default_front = BASE_DIR / "frontend"
if (_default_front / "dist" / "3dmine.html").exists():
    _default_front = _default_front / "dist"
FRONTEND_DIST = Path(os.getenv("FRONTEND_DIR", str(_default_front))).resolve()

BOT_USERNAME = os.getenv("BOT_USERNAME", "KOTEHOKbot").strip().lstrip("@") or "KOTEHOKbot"
OWNER_CHAT_ID = int(os.getenv("OWNER_CHAT_ID", "0").strip() or "0")
OWNER_USERNAME = os.getenv("OWNER_USERNAME", "").strip().lstrip("@").lower()
OWNER_NAME = os.getenv("OWNER_NAME", "Admin").strip() or "Admin"
OWNER_CITY = os.getenv("OWNER_CITY", "Moscow").strip() or "Moscow"

app = FastAPI(title="3D Mine Mini App")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _sanitize_telemetry_text(text: str, max_len: int = 120) -> str:
    s = " ".join(str(text or "").split())
    s = re.sub(r"\b(?:gsk_|sk-|AIza)[A-Za-z0-9_\-]{12,}\b", "[***]", s)
    s = re.sub(r"\b\d{8,12}:[A-Za-z0-9_\-]{25,}\b", "[***]", s)
    if len(s) > max_len:
        s = s[: max_len - 1].rstrip() + "…"
    return s


def _read_groq_key() -> str:
    return os.getenv("GROQ_API_KEY", "").strip()


def _get_groq_key() -> str:
    return _read_groq_key()


def _read_bot_token() -> str:
    return (os.getenv("BOT_TOKEN", "").strip() or os.getenv("TELEGRAM_BOT_TOKEN", "").strip())


def _read_all_bot_tokens() -> list[tuple[str, str]]:
    tok = _read_bot_token()
    return [(BOT_USERNAME, tok)] if tok else []


def _get_allowed_owner_id() -> int:
    return OWNER_CHAT_ID


def _verify_tg_user(request: Request | None = None, body_init_data: str = "") -> dict:
    """Verify Telegram WebApp initData (HMAC-SHA256) and identify owner vs guest."""
    hdr = (request.headers.get("x-tg-init-data") if request is not None else "") or ""
    init_data = (hdr or body_init_data or "").strip()
    if not init_data:
        raise HTTPException(
            status_code=401,
            detail=f"Открой 3D Mine из Telegram-бота @{BOT_USERNAME}.",
        )

    bot_tokens = _read_all_bot_tokens()
    if not bot_tokens:
        raise HTTPException(status_code=500, detail="BOT_TOKEN is missing on server (.env)")

    pairs = urllib.parse.parse_qsl(init_data, keep_blank_values=True)
    data_map = dict(pairs)
    provided_hash = data_map.pop("hash", "")
    if not provided_hash:
        raise HTTPException(status_code=401, detail="Неполные данные авторизации Telegram")

    check_str = "\n".join(f"{k}={v}" for k, v in sorted(data_map.items()))
    matched_bot = ""
    for bot_name, bt in bot_tokens:
        secret_key = hmac.new(b"WebAppData", bt.encode("utf-8"), hashlib.sha256).digest()
        expected_hash = hmac.new(secret_key, check_str.encode("utf-8"), hashlib.sha256).hexdigest()
        if hmac.compare_digest(expected_hash, provided_hash):
            matched_bot = bot_name
            break
    if not matched_bot:
        raise HTTPException(status_code=401, detail="Подпись Telegram не прошла проверку")

    try:
        auth_date = int(data_map.get("auth_date", "0"))
    except ValueError:
        auth_date = 0
    if auth_date and (time.time() - auth_date) > 7 * 86400:
        raise HTTPException(status_code=401, detail="Сессия Telegram устарела — переоткрой мини-апп")

    user_info: dict = {}
    if "user" in data_map:
        try:
            user_info = json.loads(data_map["user"])
        except Exception:
            user_info = {}

    uid = int(user_info.get("id") or 0)
    uname = str(user_info.get("username") or "").lower()
    fname = str(user_info.get("first_name") or "").strip()
    lname = str(user_info.get("last_name") or "").strip()
    display_name = " ".join(p for p in (fname, lname) if p).strip() or (f"@{uname}" if uname else f"Гость {uid % 1000}")
    allowed_id = _get_allowed_owner_id()
    is_owner = bool((allowed_id > 0 and uid == allowed_id) or (OWNER_USERNAME and uname == OWNER_USERNAME))
    return {
        "id": uid,
        "username": uname,
        "first_name": fname,
        "name": display_name,
        "is_owner": is_owner,
        "source_bot": matched_bot,
    }


def _verify_tg_owner(request: Request, body_init_data: str = "") -> dict:
    """Verify Telegram WebApp initData (HMAC-SHA256) and restrict to configured owner."""
    u = _verify_tg_user(request, body_init_data)
    if not u["is_owner"]:
        raise HTTPException(status_code=403, detail="Доступ разрешён только администратору")
    return u


_3D_ZONE_ANCHORS: list[tuple[str, float, float]] = [
    ("⚡ Центральный зал", 0.0, 0.0),
    ("🕹️ Аркадный зал", 0.0, 11.0),
    ("🏛️ Торговый бульвар 3D", 14.8, 21.1),
    ("🛍️ Главный магазин #4", 23.6, 33.7),
    ("✈️ Портал", -8.8, 4.4),
]

_AELITA_3D_BUBBLE: dict = {"text": "", "ts": 0.0}


def _nearest_3d_zone(x: float, z: float) -> str:
    best_name = "Центральный зал"
    best_d = 999.0
    for nm, zx, zz in _3D_ZONE_ANCHORS:
        d = ((x - zx) ** 2 + (z - zz) ** 2) ** 0.5
        if d < best_d:
            best_d = d
            best_name = nm
    return best_name if best_d <= 9.5 else "Прогулка по миру"


def _append_room_perception_event(kind: str, summary: str, meta: dict | None = None) -> None:
    return None


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/sources")
async def get_sources() -> dict:
    return {"sources": SOURCES_META}


@app.get("/api/stations")
async def get_stations(
    source: str = Query("promodj"),
    mode: str = Query("mixes:ambient"),
) -> dict:
    try:
        if source == "hearthis":
            items = await fetch_hearthis(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "eu_live":
            items = await fetch_eu_live(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "hifi":
            items = await fetch_hifi(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "somafm":
            items = await fetch_somafm(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "promodj":
            items = await fetch_promodj(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "radiobrowser":
            items = await fetch_radiobrowser(mode)
            return {"source": source, "mode": mode, "configured": True, "items": items}
        if source == "yandex":
            return await fetch_yandex(mode)
        raise HTTPException(status_code=400, detail=f"Unknown source: {source}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/stream")
async def proxy_stream(request: Request, url: str = Query(..., min_length=8)):
    """Proxy HTTP/HTTPS audio streams with Range support (206 Partial Content) for instant seeking."""
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="Invalid stream URL")

    headers = {"User-Agent": USER_AGENT}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]
    if "promodj.com" in url:
        headers["Referer"] = "https://promodj.com/"
    elif "hearthis.at" in url or "hearthis.app" in url:
        headers["Referer"] = "https://hearthis.at/"

    client = httpx.AsyncClient(timeout=httpx.Timeout(20.0, read=None), follow_redirects=True)
    req = client.build_request("GET", url, headers=headers)
    resp = await client.send(req, stream=True)

    if resp.status_code >= 400:
        await resp.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"Upstream returned {resp.status_code}")

    content_type = resp.headers.get("content-type", "audio/mpeg")
    resp_headers = {}
    for h in ("content-length", "content-range", "accept-ranges"):
        if h in resp.headers:
            resp_headers[h] = resp.headers[h]

    async def iter_bytes():
        try:
            async for chunk in resp.aiter_bytes(chunk_size=32768):
                yield chunk
        finally:
            await resp.aclose()
            await client.aclose()

    return StreamingResponse(
        iter_bytes(),
        status_code=resp.status_code,
        media_type=content_type,
        headers=resp_headers,
    )



_ROOM_KNOCKS: dict[str, dict] = {}
_ROOM_GUEST_TOKENS: dict[str, dict] = {}
_ROOM_PLAYERS: dict[str, dict] = {}
_ROOM_VOICES: list[dict] = []
_ROOM_VOICE_TTL_SEC = 900  # 15 minutes in RAM only
_ROOM_VOICE_MAX_BYTES = 2_600_000
_ROOM_GUEST_TTL_SEC = 6 * 3600
_ROOM_FULL_ACCESS_TTL_SEC = 10 * 60  # Full media/txt view expires after 10 min -> falls back to guest (games stay always open)
_GUEST_COLORS = ["#38bdf8", "#c084fc", "#8be29a", "#f0c475", "#f472b6", "#2dd4bf"]
_GUEST_HIDDEN_DIRS = {"node_modules", "__pycache__", ".venv", ".git"}


def _prune_room_state() -> None:
    now = time.time()
    for kid in [k for k, v in _ROOM_KNOCKS.items() if now - float(v.get("created_at", 0)) > 1800]:
        _ROOM_KNOCKS.pop(kid, None)
    for tok in [k for k, v in _ROOM_GUEST_TOKENS.items() if now > float(v.get("exp", 0))]:
        _ROOM_GUEST_TOKENS.pop(tok, None)
    for pid in [
        k for k, v in _ROOM_PLAYERS.items()
        if v.get("ws") is None and now - float(v.get("last_seen", 0)) > 12.0
    ]:
        _ROOM_PLAYERS.pop(pid, None)
    if _ROOM_VOICES:
        _ROOM_VOICES[:] = [v for v in _ROOM_VOICES if now - float(v.get("ts", 0)) <= _ROOM_VOICE_TTL_SEC][-20:]


def _bot_local_secret() -> str:
    bt = _read_bot_token()
    return hashlib.sha256(f"room-local:{bt}".encode("utf-8")).hexdigest()[:32] if bt else ""


def _verify_guest_token(token: str) -> dict | None:
    _prune_room_state()
    t = (token or "").strip()
    if not t:
        return None
    g = _ROOM_GUEST_TOKENS.get(t)
    if g and g.get("access_level") == "full":
        full_exp = float(g.get("full_exp") or 0)
        if full_exp > 0 and time.time() > full_exp:
            g["access_level"] = "guest"
            g["full_exp"] = 0.0
    return g


def _verify_owner_or_guest(request: Request, body_init_data: str = "", body_guest_token: str = "") -> dict:
    gt = (request.headers.get("x-guest-token") or request.query_params.get("guest_token") or body_guest_token or "").strip()
    if gt:
        g = _verify_guest_token(gt)
        if g:
            return {"role": "guest", "access_level": g.get("access_level", "guest"), "user": g}
    u = _verify_tg_owner(request, body_init_data)
    return {"role": "owner", "access_level": "owner", "user": u}


async def _tg_api_call(method: str, payload: dict) -> dict:
    bot_token = _read_bot_token()
    if not bot_token:
        return {}
    url = f"https://api.telegram.org/bot{bot_token}/{method}"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            return resp.json() if resp.status_code == 200 else {}
    except Exception:
        return {}


async def _room_broadcast(payload: dict, exclude_pid: str = "", owner_only: bool = False) -> None:
    dead: list[str] = []
    for pid, p in list(_ROOM_PLAYERS.items()):
        if exclude_pid and pid == exclude_pid:
            continue
        if owner_only and p.get("role") != "owner":
            continue
        ws = p.get("ws")
        if ws is None:
            continue
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(pid)
    for pid in dead:
        _ROOM_PLAYERS.pop(pid, None)


def _public_player_snapshot(p: dict) -> dict:
    return {
        "pid": p["pid"],
        "user_id": p["user_id"],
        "name": p["name"],
        "username": p.get("username", ""),
        "role": p["role"],
        "color": p["color"],
        "x": p.get("x", 0.0),
        "y": p.get("y", -0.22),
        "z": p.get("z", 5.9),
        "yaw": p.get("yaw", 3.14),
        "moving": bool(p.get("moving", False)),
        "grounded": bool(p.get("grounded", True)),
        "bubble": p.get("bubble", ""),
        "bubble_ts": p.get("bubble_ts", 0.0),
    }


@app.post("/api/inner-world/room/knock")
async def room_guest_knock(request: Request) -> dict:
    """Guest knocks on the 3D room door; owner receives live Telegram + 3D Yes/No approval prompt."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    u = _verify_tg_user(request, str(body.get("initData") or ""))
    if u["is_owner"]:
        return {"ok": True, "role": "owner", "status": "approved", "user": u}

    _prune_room_state()
    _mine_record_visitor(u, zone="3D Mine")

    # Режим сбора посетителей (День открытых дверей): мгновенный вход без ручного стука + авто-учёт в CRM
    if _mine_get_setting("visitor_collect_mode", "0") == "1":
        tok = secrets.token_urlsafe(24)
        color = _GUEST_COLORS[int(u["id"]) % len(_GUEST_COLORS)]
        _ROOM_GUEST_TOKENS[tok] = {
            "token": tok,
            "user_id": u["id"],
            "username": u["username"],
            "name": u["name"],
            "color": color,
            "access_level": "guest",
            "full_exp": 0.0,
            "created_at": time.time(),
            "exp": time.time() + _ROOM_GUEST_TTL_SEC,
        }
        await _room_broadcast(
            {
                "type": "visitor_joined",
                "visitor": {
                    "user_id": u["id"],
                    "username": u["username"],
                    "name": u["name"],
                    "source_bot": u.get("source_bot", ""),
                },
            },
            owner_only=True,
        )
        return {
            "ok": True,
            "role": "guest",
            "status": "approved",
            "guest_token": tok,
            "access_level": "guest",
            "visitor_mode": True,
            "user": u,
        }

    knock_id = secrets.token_urlsafe(9)
    knock = {
        "knock_id": knock_id,
        "user_id": u["id"],
        "username": u["username"],
        "name": u["name"],
        "status": "pending",
        "guest_token": "",
        "created_at": round(time.time(), 2),
        "tg_msg_id": 0,
    }
    _ROOM_KNOCKS[knock_id] = knock

    uname_tag = f" (@{u['username']})" if u["username"] else ""
    owner_cid = _get_allowed_owner_id()
    tg_res = await _tg_api_call(
        "sendMessage",
        {
            "chat_id": owner_cid,
            "text": (
                f"🚪 В 3D-комнату стучится гость:\n"
                f"👤 {u['name']}{uname_tag}\n"
                f"🆔 ID: {u['id']}\n\n"
                f"Выбери уровень доступа:\n"
                f"🟢 Гость — прогулка, чат, игры, HTML/PDF/фото\n"
                f"👑 Полный (10 мин) — + mp3, mp4, просмотр txt, потом авто-гость (игры всегда)"
            ),
            "reply_markup": {
                "inline_keyboard": [
                    [
                        {"text": "🟢 Гость", "callback_data": f"room:allow:{knock_id}"},
                        {"text": "👑 Полный доступ", "callback_data": f"room:full:{knock_id}"},
                    ],
                    [
                        {"text": "❌ Отклонить", "callback_data": f"room:deny:{knock_id}"},
                    ],
                ]
            },
        },
    )
    msg_id = int((tg_res.get("result") or {}).get("message_id") or 0)
    knock["tg_msg_id"] = msg_id

    await _room_broadcast(
        {
            "type": "room_knock",
            "knock": {
                "knock_id": knock_id,
                "user_id": u["id"],
                "username": u["username"],
                "name": u["name"],
                "created_at": knock["created_at"],
            },
        },
        owner_only=True,
    )
    return {"ok": True, "role": "guest", "status": "pending", "knock_id": knock_id, "user": u}


@app.get("/api/inner-world/room/knock-status")
async def room_knock_status(request: Request, knock_id: str = Query(...)) -> dict:
    u = _verify_tg_user(request)
    if u["is_owner"]:
        return {"ok": True, "role": "owner", "status": "approved"}
    _prune_room_state()
    knock = _ROOM_KNOCKS.get(knock_id)
    if not knock or knock["user_id"] != u["id"]:
        return {"ok": True, "role": "guest", "status": "expired"}
    out = {"ok": True, "role": "guest", "status": knock["status"]}
    if knock["status"] == "approved":
        out["guest_token"] = knock["guest_token"]
        out["access_level"] = knock.get("access_level", "guest")
    return out


@app.get("/api/inner-world/room/pending")
async def room_pending_knocks(request: Request) -> dict:
    _verify_tg_owner(request)
    _prune_room_state()
    pending = [
        {
            "knock_id": k["knock_id"],
            "user_id": k["user_id"],
            "username": k["username"],
            "name": k["name"],
            "created_at": k["created_at"],
        }
        for k in _ROOM_KNOCKS.values()
        if k.get("status") == "pending"
    ]
    return {"ok": True, "pending": pending}


@app.post("/api/inner-world/room/decide")
async def room_decide_knock(request: Request) -> dict:
    """Owner approves or denies a guest knock (callable from 3D Mini App or local Telegram bot)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    local_sec = (request.headers.get("x-bot-local-secret") or "").strip()
    expected_sec = _bot_local_secret()
    via_bot = bool(local_sec and expected_sec and hmac.compare_digest(local_sec, expected_sec))
    if not via_bot:
        _verify_tg_owner(request, str(body.get("initData") or ""))

    knock_id = str(body.get("knock_id") or "").strip()
    allow = bool(body.get("allow"))
    req_level = str(body.get("access_level") or "guest").strip().lower()
    access_level = "full" if (allow and req_level == "full") else "guest"
    _prune_room_state()
    knock = _ROOM_KNOCKS.get(knock_id)
    if not knock:
        raise HTTPException(status_code=404, detail="Запрос на вход не найден или истёк")

    if allow:
        tok = secrets.token_urlsafe(24)
        color = _GUEST_COLORS[int(knock["user_id"]) % len(_GUEST_COLORS)]
        _ROOM_GUEST_TOKENS[tok] = {
            "token": tok,
            "user_id": knock["user_id"],
            "username": knock["username"],
            "name": knock["name"],
            "color": color,
            "access_level": access_level,
            "full_exp": (time.time() + _ROOM_FULL_ACCESS_TTL_SEC) if access_level == "full" else 0.0,
            "created_at": time.time(),
            "exp": time.time() + _ROOM_GUEST_TTL_SEC,
        }
        knock["status"] = "approved"
        knock["access_level"] = access_level
        knock["guest_token"] = tok
    else:
        knock["status"] = "denied"
        knock["access_level"] = "guest"
        knock["guest_token"] = ""

    if not via_bot and knock.get("tg_msg_id"):
        uname_tag = f" (@{knock['username']})" if knock.get("username") else ""
        if not allow:
            verdict = "❌ Вход отклонён"
        elif access_level == "full":
            verdict = "👑 Пущен (Полный доступ: фото/видео/музыка/txt просмотр)"
        else:
            verdict = "🟢 Пущен в режиме Гость"
        await _tg_api_call(
            "editMessageText",
            {
                "chat_id": _get_allowed_owner_id(),
                "message_id": knock["tg_msg_id"],
                "text": f"🚪 Гость: {knock['name']}{uname_tag}\n{verdict}",
                "reply_markup": {"inline_keyboard": []},
            },
        )

    await _room_broadcast(
        {"type": "knock_resolved", "knock_id": knock_id, "allow": allow, "access_level": access_level},
        owner_only=True,
    )
    return {
        "ok": True,
        "knock_id": knock_id,
        "status": knock["status"],
        "access_level": access_level,
        "name": knock["name"],
    }


@app.post("/api/inner-world/room/sync")
async def room_http_sync(request: Request) -> dict:
    """Zero-dependency real-time 3D room sync (positions, overhead speech bubbles, pending knocks)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(request, str(body.get("initData") or ""), str(body.get("guest_token") or ""))
    _prune_room_state()
    now = time.time()
    role = auth["role"]
    u = auth["user"]
    uid = int(u.get("user_id") or u.get("id") or 0)
    pid = str(body.get("pid") or "").strip()
    if not pid or not pid.startswith(("own_", "gst_")):
        pid = f"{'own' if role == 'owner' else 'gst'}_{uid}"

    p = _ROOM_PLAYERS.get(pid)
    if p is None:
        spawn_x = 0.0 if role == "owner" else round(((uid % 5) - 2) * 1.15, 2)
        spawn_z = 5.9 if role == "owner" else 7.6
        p = {
            "pid": pid,
            "ws": None,
            "user_id": uid,
            "username": str(u.get("username") or ""),
            "name": OWNER_NAME if role == "owner" else str(u.get("name") or "Гость"),
            "role": role,
            "color": "#d97757" if role == "owner" else str(u.get("color") or _GUEST_COLORS[uid % len(_GUEST_COLORS)]),
            "x": spawn_x,
            "y": -0.22,
            "z": spawn_z,
            "yaw": 3.14,
            "moving": False,
            "grounded": True,
            "bubble": "",
            "bubble_ts": 0.0,
            "last_seen": now,
        }
        _ROOM_PLAYERS[pid] = p
        is_new = True
    else:
        is_new = False

    p["last_seen"] = now
    if not is_new and "x" in body:
        p["x"] = max(-55.0, min(55.0, float(body.get("x", p["x"]))))
        p["y"] = max(-1.0, min(8.0, float(body.get("y", p["y"]))))
        p["z"] = max(-55.0, min(55.0, float(body.get("z", p["z"]))))
        p["yaw"] = float(body.get("yaw", p["yaw"]))
        p["moving"] = bool(body.get("moving", False))
        p["grounded"] = bool(body.get("grounded", True))

    chat_text = _sanitize_telemetry_text(str(body.get("chat_text") or ""), 140)
    if chat_text:
        p["bubble"] = chat_text
        p["bubble_ts"] = round(now, 2)
        _append_room_perception_event(
            "chat",
            f"{p['name']} ({_nearest_3d_zone(p['x'], p['z'])}): «{chat_text}»",
            {"pid": pid, "name": p["name"], "text": chat_text, "x": round(p["x"], 2), "z": round(p["z"], 2)},
        )

    # Track zone transitions
    cur_zone = _nearest_3d_zone(p["x"], p["z"])
    if p.get("last_zone") != cur_zone:
        p["last_zone"] = cur_zone
        _append_room_perception_event(
            "move",
            f"{p['name']} перешёл в зону: {cur_zone}",
            {"pid": pid, "name": p["name"], "zone": cur_zone, "x": round(p["x"], 2), "z": round(p["z"], 2)},
        )

    others = [_public_player_snapshot(pl) for k, pl in _ROOM_PLAYERS.items() if k != pid]
    pending = []
    if role == "owner":
        pending = [
            {
                "knock_id": k["knock_id"],
                "user_id": k["user_id"],
                "username": k["username"],
                "name": k["name"],
                "created_at": k["created_at"],
            }
            for k in _ROOM_KNOCKS.values()
            if k.get("status") == "pending"
        ]
    voices_meta = [
        {
            "id": v["id"],
            "pid": v["pid"],
            "name": v["name"],
            "color": v["color"],
            "duration": v["duration"],
            "ts": v["ts"],
        }
        for v in _ROOM_VOICES[-12:]
    ]
    full_rem_sec = 0
    if role == "guest" and auth.get("access_level") == "full":
        full_rem_sec = max(0, int(round(float(u.get("full_exp") or 0) - now)))
    return {
        "ok": True,
        "self": _public_player_snapshot(p),
        "is_new": is_new,
        "access_level": auth.get("access_level", "owner"),
        "full_rem_sec": full_rem_sec,
        "players": others,
        "pending_knocks": pending,
        "voices": voices_meta,
        "aelita_bubble": {
            "text": _AELITA_3D_BUBBLE["text"],
            "ts": _AELITA_3D_BUBBLE["ts"],
        } if (now - float(_AELITA_3D_BUBBLE["ts"] or 0.0)) < 9.5 else None,
    }


@app.post("/api/inner-world/room/voice")
async def room_upload_voice(request: Request) -> dict:
    """Upload a short voice message into 3D room RAM (shared with all room participants)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(request, str(body.get("initData") or ""), str(body.get("guest_token") or ""))
    _prune_room_state()

    raw_b64 = str(body.get("audio_b64") or "").strip()
    if not raw_b64:
        raise HTTPException(status_code=400, detail="Пустая голосовая запись")
    if "," in raw_b64 and raw_b64.startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1]
    try:
        audio_bytes = base64.b64decode(raw_b64, validate=False)
    except Exception:
        raise HTTPException(status_code=400, detail="Неверный формат аудио")
    if len(audio_bytes) < 200:
        raise HTTPException(status_code=400, detail="Запись слишком короткая")
    if len(audio_bytes) > _ROOM_VOICE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Голосовое больше 2.5 МБ")

    raw_mime = str(body.get("mime") or "audio/webm").split(";", 1)[0].strip().lower()
    allowed_mimes = {"audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/aac", "audio/x-m4a"}
    mime = raw_mime if raw_mime in allowed_mimes else "audio/webm"
    try:
        dur = max(1, min(60, int(round(float(body.get("duration") or 1)))))
    except Exception:
        dur = 1

    now = time.time()
    role = auth["role"]
    u = auth["user"]
    uid = int(u.get("user_id") or u.get("id") or 0)
    pid = str(body.get("pid") or "").strip()
    if not pid or not pid.startswith(("own_", "gst_")):
        pid = f"{'own' if role == 'owner' else 'gst'}_{uid}"

    sender_name = OWNER_NAME if role == "owner" else str(u.get("name") or "Гость")
    sender_color = "#d97757" if role == "owner" else str(u.get("color") or _GUEST_COLORS[uid % len(_GUEST_COLORS)])
    vid = f"v_{int(now * 1000)}_{secrets.token_hex(4)}"

    entry = {
        "id": vid,
        "pid": pid,
        "name": sender_name,
        "role": role,
        "color": sender_color,
        "mime": mime,
        "duration": dur,
        "ts": round(now, 2),
        "data": audio_bytes,
    }
    _ROOM_VOICES.append(entry)
    if len(_ROOM_VOICES) > 20:
        del _ROOM_VOICES[:-20]

    # Show overhead voice bubble on speaker's 3D avatar
    p = _ROOM_PLAYERS.get(pid)
    dur_lbl = f"{dur // 60}:{dur % 60:02d}"
    if p is not None:
        p["bubble"] = f"🎙️ Голосовое ({dur_lbl})"
        p["bubble_ts"] = round(now, 2)
        p["last_seen"] = now
    _append_room_perception_event(
        "voice",
        f"{sender_name} отправил голосовое ({dur_lbl})",
        {"pid": pid, "name": sender_name, "duration": dur},
    )

    return {
        "ok": True,
        "voice": {
            "id": vid,
            "pid": pid,
            "name": sender_name,
            "color": sender_color,
            "duration": dur,
            "ts": entry["ts"],
        },
    }


@app.get("/api/inner-world/room/voice/{voice_id}")
async def room_get_voice(request: Request, voice_id: str):
    """Stream a voice message from RAM for owner or approved room guest."""
    _verify_owner_or_guest(
        request,
        str(request.query_params.get("init_data") or ""),
        str(request.query_params.get("guest_token") or ""),
    )
    _prune_room_state()
    v = next((item for item in _ROOM_VOICES if item["id"] == voice_id), None)
    if not v:
        raise HTTPException(status_code=404, detail="Голосовое сообщение истекло")
    return Response(
        content=v["data"],
        media_type=v["mime"],
        headers={
            "Cache-Control": "no-store",
            "Accept-Ranges": "bytes",
        },
    )


@app.websocket("/api/inner-world/room/ws")
async def room_websocket(websocket: WebSocket):
    """Real-time 3D multiplayer presence (positions + overhead speech bubbles) for owner & approved guests."""
    init_data = (websocket.query_params.get("init_data") or "").strip()
    guest_token = (websocket.query_params.get("guest_token") or "").strip()

    role = ""
    user_info: dict | None = None
    if guest_token:
        g = _verify_guest_token(guest_token)
        if g:
            role = "guest"
            user_info = g
    if not user_info and init_data:
        try:
            u = _verify_tg_user(None, init_data)
            if u["is_owner"]:
                role = "owner"
                user_info = {
                    "user_id": u["id"],
                    "username": u["username"],
                    "name": OWNER_NAME,
                    "color": "#d97757",
                }
        except HTTPException:
            user_info = None

    if not user_info:
        await websocket.close(code=4403)
        return

    await websocket.accept()
    pid = f"{'own' if role == 'owner' else 'gst'}_{user_info['user_id']}_{secrets.token_hex(3)}"
    spawn_x = 0.0 if role == "owner" else round(((int(user_info["user_id"]) % 5) - 2) * 1.15, 2)
    spawn_z = 5.9 if role == "owner" else 7.6
    player = {
        "pid": pid,
        "ws": websocket,
        "user_id": user_info["user_id"],
        "username": user_info.get("username", ""),
        "name": user_info.get("name", "Гость"),
        "role": role,
        "color": user_info.get("color", "#38bdf8"),
        "x": spawn_x,
        "y": -0.22,
        "z": spawn_z,
        "yaw": 3.14,
        "moving": False,
        "grounded": True,
        "bubble": "",
        "bubble_ts": 0.0,
    }
    _ROOM_PLAYERS[pid] = player

    others = [_public_player_snapshot(p) for k, p in _ROOM_PLAYERS.items() if k != pid]
    pending = []
    if role == "owner":
        _prune_room_state()
        pending = [
            {
                "knock_id": k["knock_id"],
                "user_id": k["user_id"],
                "username": k["username"],
                "name": k["name"],
                "created_at": k["created_at"],
            }
            for k in _ROOM_KNOCKS.values()
            if k.get("status") == "pending"
        ]

    await websocket.send_json({
        "type": "welcome",
        "self": _public_player_snapshot(player),
        "players": others,
        "pending_knocks": pending,
    })
    await _room_broadcast({"type": "player_join", "player": _public_player_snapshot(player)}, exclude_pid=pid)

    try:
        while True:
            msg = await websocket.receive_json()
            if not isinstance(msg, dict):
                continue
            mtype = str(msg.get("type") or "")
            if mtype == "move":
                player["x"] = max(-12.5, min(12.5, float(msg.get("x", player["x"]))))
                player["y"] = max(-1.0, min(6.0, float(msg.get("y", player["y"]))))
                player["z"] = max(-12.5, min(12.5, float(msg.get("z", player["z"]))))
                player["yaw"] = float(msg.get("yaw", player["yaw"]))
                player["moving"] = bool(msg.get("moving", False))
                player["grounded"] = bool(msg.get("grounded", True))
                await _room_broadcast(
                    {
                        "type": "player_move",
                        "pid": pid,
                        "x": round(player["x"], 3),
                        "y": round(player["y"], 3),
                        "z": round(player["z"], 3),
                        "yaw": round(player["yaw"], 3),
                        "moving": player["moving"],
                        "grounded": player["grounded"],
                    },
                    exclude_pid=pid,
                )
            elif mtype == "chat":
                raw_txt = _sanitize_telemetry_text(str(msg.get("text") or ""), 140)
                if raw_txt:
                    now_ts = round(time.time(), 2)
                    player["bubble"] = raw_txt
                    player["bubble_ts"] = now_ts
                    await _room_broadcast(
                        {
                            "type": "room_chat",
                            "pid": pid,
                            "name": player["name"],
                            "role": role,
                            "color": player["color"],
                            "text": raw_txt,
                            "ts": now_ts,
                        }
                    )
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        _ROOM_PLAYERS.pop(pid, None)
        await _room_broadcast({"type": "player_leave", "pid": pid}, exclude_pid=pid)




# ── 🛍️ 3D Hologram Shop / Marketplace (SQLite + Photos + Groq AI Cards) ────
SHOP_DATA_DIR = BASE_DIR / "shop_data"
SHOP_PHOTOS_DIR = SHOP_DATA_DIR / "photos"
SHOP_DB_PATH = Path(os.getenv("SHOP_DB_PATH", str(SHOP_DATA_DIR / "shop.db")))
SHOP_BAN_LOG_FILE = SHOP_DATA_DIR / ".banned_users.jsonl"
SHOP_CATEGORIES = [
    {"id": "auto_parts", "icon": "🚗", "name": "Авто / Запчасти / Жестянка"},
    {"id": "handmade", "icon": "🎨", "name": "Ярмарка мастеров"},
    {"id": "goods", "icon": "🛍️", "name": "Товары и вещи"},
    {"id": "services", "icon": "🛠️", "name": "Услуги"},
    {"id": "tools", "icon": "🔧", "name": "Инструменты"},
    {"id": "food", "icon": "🍯", "name": "Еда и продукты"},
    {"id": "apps", "icon": "💻", "name": "Программы / ИИ"},
    {"id": "sound_3d", "icon": "🔔", "name": "Звук / Атмосфера"},
    {"id": "realty", "icon": "🏠", "name": "Недвижимость / Авто"},
    {"id": "items_3d", "icon": "✨", "name": "Вещи 3D"},
    {"id": "services_3d", "icon": "⚡", "name": "Услуги 3D"},
    {"id": "games_3d", "icon": "🎮", "name": "Игры / Ивенты"},
    {"id": "other_3d", "icon": "📦", "name": "Прочее"},
]
MARKET_DEPT_TYPES = [
    {"id": "goods", "icon": "🛍️", "name": "Отдел товаров"},
    {"id": "services", "icon": "🛠️", "name": "Отдел услуг"},
    {"id": "office", "icon": "🏢", "name": "Офис компании"},
    {"id": "consult", "icon": "💬", "name": "Отдел консультаций"},
    {"id": "warehouse", "icon": "📦", "name": "Склад / Спецпредложения"},
    {"id": "vip", "icon": "💎", "name": "VIP-зал / Шоурум"},
]
_MARKET_DEPT_IDS = {d["id"] for d in MARKET_DEPT_TYPES}
MARKET_MIN_FLOOR = -10
MARKET_MAX_FLOOR = 10
MARKET_FLOORS = [
    {
        "id": fl,
        "icon": "⬇️" if fl < 0 else ("⬆️" if fl > 0 else "🔹"),
        "name": f"Ярус {fl:+d}" if fl != 0 else "Ярус 0 · Главный уровень",
        "short": f"{fl:+d}" if fl != 0 else "0",
    }
    for fl in range(MARKET_MIN_FLOOR, MARKET_MAX_FLOOR + 1)
]
MARKET_REGIONS = [
    {"id": "all", "icon": "🌍", "name": "Весь мир"},
    {"id": "russia", "icon": "🇷🇺", "name": "Россия"},
    {"id": "europe", "icon": "🇪🇺", "name": "Европа"},
    {"id": "china", "icon": "🇨🇳", "name": "Китай"},
    {"id": "asia", "icon": "🌏", "name": "Азия"},
    {"id": "americas", "icon": "🌎", "name": "Америка"},
]
_SHOP_CAT_IDS = {c["id"] for c in SHOP_CATEGORIES}
_MARKET_REGION_IDS = {r["id"] for r in MARKET_REGIONS}
MAIN_SHOP_SLOT = 4
_SHOP_DB_READY = False


def _infer_region_from_city(city: str) -> str:
    c = (city or "").strip().lower()
    if not c:
        return "russia"
    china_kw = ("китай", "china", "пекин", "beijing", "шанхай", "shanghai", "гуанчжоу", "guangzhou", "шэньчжэнь", "shenzhen", "гонконг", "hong kong")
    if any(k in c for k in china_kw):
        return "china"
    eu_kw = ("герман", "germany", "берлин", "berlin", "мюнхен", "munich", "франкфурт", "frankfurt", "париж", "paris", "лондон", "london", "прага", "prague", "варшав", "warsaw", "вена", "vienna", "рим", "rome", "мадрид", "madrid", "амстердам", "amsterdam", "европ", "europe", "милан", "milan")
    if any(k in c for k in eu_kw):
        return "europe"
    asia_kw = ("токио", "tokyo", "сеул", "seoul", "бангкок", "bangkok", "дубай", "dubai", "бали", "bali", "сингапур", "singapore", "алмат", "астан", "ташкент", "азия", "asia")
    if any(k in c for k in asia_kw):
        return "asia"
    am_kw = ("нью-йорк", "new york", "лос-анджелес", "los angeles", "майами", "miami", "торонто", "toronto", "сша", "usa", "америк", "america")
    if any(k in c for k in am_kw):
        return "americas"
    return "russia"


def _shop_conn() -> sqlite3.Connection:
    global _SHOP_DB_READY
    SHOP_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(SHOP_DB_PATH), timeout=10.0)
    conn.row_factory = sqlite3.Row
    if not _SHOP_DB_READY:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS shop_users (
                user_id INTEGER PRIMARY KEY,
                username TEXT DEFAULT '',
                display_name TEXT NOT NULL,
                city TEXT DEFAULT '',
                contact TEXT DEFAULT '',
                registered_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS shop_items (
                id TEXT PRIMARY KEY,
                seller_id INTEGER NOT NULL,
                seller_name TEXT NOT NULL,
                seller_username TEXT DEFAULT '',
                seller_contact TEXT DEFAULT '',
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                tags_json TEXT DEFAULT '[]',
                price TEXT DEFAULT '',
                currency TEXT DEFAULT '€',
                city TEXT DEFAULT '',
                photo_filename TEXT DEFAULT '',
                status TEXT DEFAULT 'active',
                buyer_id INTEGER DEFAULT 0,
                buyer_name TEXT DEFAULT '',
                ai_generated INTEGER DEFAULT 0,
                shop_id TEXT DEFAULT 'main',
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS shop_orders (
                id TEXT PRIMARY KEY,
                item_id TEXT NOT NULL,
                item_title TEXT NOT NULL,
                price_label TEXT DEFAULT '',
                seller_id INTEGER NOT NULL,
                buyer_id INTEGER NOT NULL,
                buyer_name TEXT NOT NULL,
                buyer_username TEXT DEFAULT '',
                buyer_contact TEXT DEFAULT '',
                note TEXT DEFAULT '',
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS shop_pavilions (
                slot INTEGER PRIMARY KEY,
                owner_id INTEGER DEFAULT 0,
                owner_name TEXT DEFAULT '',
                owner_username TEXT DEFAULT '',
                title TEXT DEFAULT '',
                city TEXT DEFAULT '',
                region TEXT DEFAULT 'russia',
                category TEXT DEFAULT 'all',
                floor INTEGER DEFAULT 0,
                delivery_city INTEGER DEFAULT 1,
                is_flagship INTEGER DEFAULT 0,
                claimed_at REAL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS shop_pavilion_floors (
                slot INTEGER NOT NULL,
                floor INTEGER NOT NULL,
                dept_type TEXT DEFAULT 'goods',
                title TEXT DEFAULT '',
                description TEXT DEFAULT '',
                contact TEXT DEFAULT '',
                updated_at REAL DEFAULT 0,
                PRIMARY KEY (slot, floor)
            );
            CREATE TABLE IF NOT EXISTS mine_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mine_visitors (
                user_id INTEGER PRIMARY KEY,
                username TEXT DEFAULT '',
                display_name TEXT NOT NULL,
                source_bot TEXT DEFAULT '',
                visits_count INTEGER DEFAULT 1,
                first_seen REAL NOT NULL,
                last_seen REAL NOT NULL,
                last_zone TEXT DEFAULT '3D Mine',
                notes TEXT DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS mine_leads (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                username TEXT DEFAULT '',
                display_name TEXT NOT NULL,
                slot INTEGER NOT NULL,
                floor INTEGER DEFAULT 0,
                message TEXT DEFAULT '',
                contact TEXT DEFAULT '',
                status TEXT DEFAULT 'new',
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS shop_bans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                username TEXT DEFAULT '',
                display_name TEXT DEFAULT '',
                category TEXT NOT NULL,
                reason TEXT NOT NULL,
                matched_rule TEXT DEFAULT '',
                offending_text TEXT DEFAULT '',
                source_endpoint TEXT DEFAULT '',
                active INTEGER DEFAULT 1,
                banned_at REAL NOT NULL,
                unbanned_at REAL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_shop_bans_uid ON shop_bans(user_id, active);
            """
        )
        for sl in range(1, 25):
            conn.execute("INSERT OR IGNORE INTO shop_pavilions (slot) VALUES (?)", (sl,))
        conn.commit()
        # Safe schema migrations for existing shop.db
        try:
            cols = {r[1] for r in conn.execute("PRAGMA table_info(shop_items)").fetchall()}
            if "shop_id" not in cols:
                conn.execute("ALTER TABLE shop_items ADD COLUMN shop_id TEXT DEFAULT 'main'")
            if "floor" not in cols:
                conn.execute("ALTER TABLE shop_items ADD COLUMN floor INTEGER DEFAULT 0")
            pcols = {r[1] for r in conn.execute("PRAGMA table_info(shop_pavilions)").fetchall()}
            if "city" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN city TEXT DEFAULT ''")
            if "region" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN region TEXT DEFAULT 'russia'")
            if "category" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN category TEXT DEFAULT 'all'")
            if "floor" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN floor INTEGER DEFAULT 0")
            if "delivery_city" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN delivery_city INTEGER DEFAULT 1")
            if "is_flagship" not in pcols:
                conn.execute("ALTER TABLE shop_pavilions ADD COLUMN is_flagship INTEGER DEFAULT 0")
            # Anchor owner's flagship store at slot #4 if unclaimed
            sl4 = conn.execute("SELECT * FROM shop_pavilions WHERE slot = ?", (MAIN_SHOP_SLOT,)).fetchone()
            owner_u = conn.execute("SELECT * FROM shop_users WHERE user_id = ?", (OWNER_CHAT_ID,)).fetchone()
            owner_city = (owner_u["city"] if owner_u and owner_u["city"] else OWNER_CITY)
            owner_name = (owner_u["display_name"] if owner_u and owner_u["display_name"] else OWNER_NAME)
            owner_reg = _infer_region_from_city(owner_city)
            if OWNER_CHAT_ID > 0 and sl4 and int(sl4["owner_id"] or 0) in (0, OWNER_CHAT_ID):
                conn.execute(
                    """
                    UPDATE shop_pavilions
                    SET owner_id = ?, owner_name = ?, owner_username = ?,
                        title = CASE WHEN title = '' THEN 'Главный магазин #4' ELSE title END,
                        city = CASE WHEN city = '' THEN ? ELSE city END,
                        region = CASE WHEN region = '' THEN ? ELSE region END,
                        category = CASE WHEN category = '' THEN 'items_3d' ELSE category END,
                        is_flagship = 1,
                        claimed_at = CASE WHEN claimed_at = 0 THEN ? ELSE claimed_at END
                    WHERE slot = ?
                    """,
                    (OWNER_CHAT_ID, owner_name, OWNER_USERNAME, owner_city, owner_reg, time.time(), MAIN_SHOP_SLOT),
                )
            # Seed starter departments on flagship #4 (-1, +1, +5) if absent
            default_fl4 = [
                (MAIN_SHOP_SLOT, -1, "warehouse", "Склад и Спецпредложения", "Архивные позиции, скидки и оптовые предложения владельца.", (f"@{OWNER_USERNAME}" if OWNER_USERNAME else "")),
                (MAIN_SHOP_SLOT, 1, "services", "Отдел Услуг", "Услуги, индивидуальные заказы и сервисные предложения.", (f"@{OWNER_USERNAME}" if OWNER_USERNAME else "") if OWNER_USERNAME else ""),
                (MAIN_SHOP_SLOT, 5, "consult", "Офис и Отдел Консультаций", "Личный офис владельца на +5 этаже: консультации, партнёрство и запуск проектов.", (f"@{OWNER_USERNAME}" if OWNER_USERNAME else "")),
            ]
            for d_sl, d_fl, d_tp, d_tt, d_ds, d_ct in default_fl4:
                conn.execute(
                    "INSERT OR IGNORE INTO shop_pavilion_floors (slot, floor, dept_type, title, description, contact, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (d_sl, d_fl, d_tp, d_tt, d_ds, d_ct, time.time()),
                )
            conn.commit()
        except Exception:
            pass
        _SHOP_DB_READY = True
    return conn


def _shop_caller(auth: dict) -> dict:
    is_owner = auth.get("role") == "owner"
    u = auth.get("user") or {}
    uid = int(u.get("user_id") or u.get("id") or (OWNER_CHAT_ID if is_owner else 0))
    uname = str(u.get("username") or "").lstrip("@").strip()
    default_name = OWNER_NAME if is_owner else str(u.get("name") or (f"@{uname}" if uname else f"Гость {uid % 1000}"))
    return {
        "user_id": uid,
        "username": uname,
        "default_name": default_name,
        "is_owner": is_owner,
    }


def _shop_row_to_item(row: sqlite3.Row) -> dict:
    try:
        tags = json.loads(row["tags_json"] or "[]")
        if not isinstance(tags, list):
            tags = []
    except Exception:
        tags = []
    pfn = str(row["photo_filename"] or "").strip()
    return {
        "id": row["id"],
        "seller_id": int(row["seller_id"]),
        "seller_name": row["seller_name"],
        "seller_username": row["seller_username"] or "",
        "seller_contact": row["seller_contact"] or "",
        "category": row["category"],
        "title": row["title"],
        "description": row["description"],
        "tags": [str(t)[:24] for t in tags[:6]],
        "price": row["price"] or "",
        "currency": row["currency"] or "€",
        "city": row["city"] or "",
        "photo_url": f"/api/shop/photo/{pfn}" if pfn else "",
        "status": row["status"] or "active",
        "buyer_id": int(row["buyer_id"] or 0),
        "buyer_name": row["buyer_name"] or "",
        "ai_generated": bool(row["ai_generated"]),
        "shop_id": (row["shop_id"] if "shop_id" in row.keys() else "main") or "main",
        "floor": int((row["floor"] if "floor" in row.keys() else 0) or 0),
        "created_at": float(row["created_at"]),
    }



# ── 🛡️ Marketplace Auto-Moderation, Auto-Ban & Hidden Ban Log ───────────────
_HOMOGLYPH_MAP = str.maketrans({
    "ё": "е",
    "a": "а", "c": "с", "e": "е", "k": "к", "m": "м",
    "o": "о", "p": "р", "t": "т", "x": "х", "y": "у",
    "h": "н", "b": "в",
})

_MODERATION_RULES: list[tuple[str, str, re.Pattern]] = [
    (
        "drugs",
        "Запрещённые вещества / ПАВ",
        re.compile(
            r"(?<![а-яa-z0-9])("
            r"наркот\w*|мефедрон\w*|мефчик\w*|гашиш\w*|марихуан\w*|амфетамин\w*|кокаин\w*|"
            r"героин\w*|метадон\w*|экстази|мдма|mdma|альфа[\s\-]*пвп|a[\s\-]*pvp|спайс\w*|"
            r"закладк\w*|кладмен\w*|каннабис\w*|псилоцибин\w*|лсд|lsd|курительн\w*\s+смес\w*|"
            r"соли\s+для\s+курен\w*|шишк\w*\s+(?:тгк|дурь|курить)|бошк\w*\s+(?:тгк|курить)|"
            r"травк\w*\s+(?:курить|продам|закладк)"
            r")(?![а-яa-z0-9])",
            re.IGNORECASE,
        ),
    ),
    (
        "weapons_illegal",
        "Запрещённые предметы / оружие / нелегал",
        re.compile(
            r"(?<![а-яa-z0-9])("
            r"огнестрел\w*|боевой\s+пистолет\w*|боевые\s+патрон\w*|патроны\s+боев\w*|"
            r"автомат\s+калашник\w*|взрывчат\w*|тротил\w*|гексоген\w*|гранат\w*\s+боев\w*|"
            r"кастет\w*|электрошокер\w*|глушител\w*\s+(?:для|на)\s+(?:пистолет|оружи|ствол)|"
            r"фальшив\w*\s+купюр\w*|поддельн\w*\s+(?:документ\w*|паспорт\w*|прав\w*|купюр\w*)|"
            r"куплю\s+паспорт|продам\s+паспорт|скиммер\w*|дамп\w*\s+карт\w*"
            r")(?![а-яa-z0-9])",
            re.IGNORECASE,
        ),
    ),
    (
        "adult_sex",
        "Интим-товары / секс-игрушки / 18+",
        re.compile(
            r"(?<![а-яa-z0-9])("
            r"секс[\s\-]*игруш\w*|интим[\s\-]*товар\w*|секс[\s\-]*шоп\w*|секс[\s\-]*кукл\w*|"
            r"вибратор\w*|дилдо\w*|фаллоимитат\w*|фаллос\w*|мастурбат\w*|страпон\w*|"
            r"анальн\w*\s+пробк\w*|вагинальн\w*\s+(?:шарик\w*|тренажер\w*|игруш\w*)|"
            r"клиторальн\w*|бдсм\w*|bdsm|эскорт\w*|интим[\s\-]*услуг\w*|интимн\w*\s+услуг\w*|"
            r"порно\w*|эротическ\w*\s+(?:игруш\w*|услуг\w*|белье\s+18|массаж\w*)|"
            r"лубрикант\w*\s+(?:интим|секс|анальн)|наручник\w*\s+(?:для\s+секс|бдсм|интим)|"
            r"игрушк\w*\s+для\s+(?:секс\w*|взрослых|интим\w*)|секс\s+услуг\w*"
            r")(?![а-яa-z0-9])",
            re.IGNORECASE,
        ),
    ),
    (
        "profanity_abuse",
        "Хамские слова / нецензурная брань / оскорбления",
        re.compile(
            r"(?<![а-яa-z0-9])("
            r"хуй\w*|хуя\w*|хуе\w*|хуи\w*|нахуй\w*|похуй\w*|охуе\w*|ахуе\w*|нехуй|"
            r"пизд\w*|ебат\w*|ебан\w*|ебл\w*|ебуч\w*|заеб\w*|уеб\w*|выеб\w*|долбоеб\w*|"
            r"бляд\w*|блять|блят\w*|сука|сучк\w*|мудак\w*|мудил\w*|пидор\w*|пидар\w*|"
            r"гандон\w*|гондон\w*|ублюд\w*|мраз\w*|твар\w*|шлюх\w*|шалав\w*|дебил\w*|"
            r"идиот\w*|придурк\w*|скотин\w*|урод\w*|чмо\w*|заткнис\w*|пошел\s+на\s*х\w*|"
            r"иди\s+на\s*х\w*|соси\s+х\w*|отсос\w*"
            r")(?![а-яa-z0-9])",
            re.IGNORECASE,
        ),
    ),
]


def _normalize_for_moderation(text: str) -> tuple[str, str]:
    raw = (text or "").strip().lower()
    norm = raw.translate(_HOMOGLYPH_MAP)
    norm_spaces = re.sub(r"[\.\,\_\-\*\|\~\/\\]+", " ", norm)
    # Compact obfuscated single-letter spacing like "с е к с" or "н.а.р.к.о"
    collapsed = re.sub(r"(?<=\b[а-я])[\s\.\_\-\*]+(?=[а-я]\b)", "", norm)
    return norm_spaces, collapsed


def _check_shop_moderation_rules(text: str) -> tuple[bool, str, str, str]:
    """Return (violated, category, reason, matched_snippet)."""
    if not text or not text.strip():
        return False, "", "", ""
    norm_spaces, collapsed = _normalize_for_moderation(text)
    for cat, reason, pat in _MODERATION_RULES:
        m = pat.search(norm_spaces) or pat.search(collapsed)
        if m:
            return True, cat, reason, m.group(0)[:48]
    return False, "", "", ""


async def _ai_check_shop_moderation(text: str) -> tuple[bool, str, str, str]:
    """Optional fast Groq AI guard for disguised/euphemistic violations (fail-open on network errors)."""
    groq_key = _get_groq_key()
    if not groq_key or len((text or "").strip()) < 8:
        return False, "", "", ""
    prompt = (
        "Ты строгий модератор доски объявлений. Проверь текст на 4 запрещённые категории:\n"
        "1) drugs — наркотики, ПАВ, закладки, запрещённые вещества;\n"
        "2) weapons_illegal — оружие, боеприпасы, взрывчатка, поддельные документы/купюры;\n"
        "3) adult_sex — секс-игрушки, интим-товары, вибраторы, эскорт, 18+ услуги (включая завуалированные описания);\n"
        "4) profanity_abuse — мат, хамство, оскорбления.\n"
        "Обычные товары (одежда, еда, инструменты, товары для дома, услуги, программы, игры) — РАЗРЕШЕНЫ.\n"
        'Верни СТРОГО валидный JSON: {"violation": false, "category": "", "reason": ""}'
    )
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            r = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {groq_key}", "Content-Type": "application/json"},
                json={
                    "model": "llama-3.1-8b-instant",
                    "messages": [
                        {"role": "system", "content": prompt},
                        {"role": "user", "content": text[:900]},
                    ],
                    "temperature": 0.0,
                    "max_tokens": 110,
                    "response_format": {"type": "json_object"},
                },
            )
            if r.status_code != 200:
                return False, "", "", ""
            content = r.json()["choices"][0]["message"]["content"]
            parsed = json.loads(content)
            if parsed.get("violation") is True:
                cat = str(parsed.get("category") or "policy")[:32]
                reason = str(parsed.get("reason") or "Нарушение правил площадки")[:120]
                return True, cat, reason, "ai_guard"
    except Exception:
        pass
    return False, "", "", ""


def _append_hidden_ban_log(entry: dict) -> None:
    try:
        SHOP_DATA_DIR.mkdir(parents=True, exist_ok=True)
        with SHOP_BAN_LOG_FILE.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
        os.chmod(SHOP_BAN_LOG_FILE, 0o600)
    except Exception:
        pass


def _is_user_banned(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    if user_id <= 0 or user_id == OWNER_CHAT_ID:
        return None
    return conn.execute(
        "SELECT * FROM shop_bans WHERE user_id = ? AND active = 1 ORDER BY banned_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()


def _ensure_not_banned(caller: dict) -> None:
    if caller.get("is_owner"):
        return
    uid = int(caller.get("user_id") or 0)
    if uid <= 0:
        return
    conn = _shop_conn()
    try:
        row = _is_user_banned(conn, uid)
        if row:
            raise HTTPException(
                status_code=403,
                detail=f"⛔ Доступ на Рынок заблокирован модерацией ({row['reason']})",
            )
    finally:
        conn.close()


async def _enforce_shop_moderation(
    caller: dict,
    text: str,
    endpoint: str,
    use_ai: bool = True,
) -> None:
    """Check banned status + moderate text; auto-ban violators and write hidden ban log."""
    _ensure_not_banned(caller)
    violated, cat, reason, matched = _check_shop_moderation_rules(text)
    if not violated and use_ai:
        violated, cat, reason, matched = await _ai_check_shop_moderation(text)
    if not violated:
        return

    uid = int(caller.get("user_id") or 0)
    uname = str(caller.get("username") or "")
    dname = str(caller.get("default_name") or "")
    now = time.time()
    snippet = (text or "").strip()[:500]

    # Never lock out admin during testing; still record diagnostic test entry and block bad content
    if caller.get("is_owner"):
        raise HTTPException(
            status_code=400,
            detail=f"⚠️ Модерация сработала [{cat}: {reason}] (триггер: {matched}). Владелец не банится.",
        )

    conn = _shop_conn()
    try:
        urow = conn.execute("SELECT display_name, username FROM shop_users WHERE user_id = ?", (uid,)).fetchone()
        if urow:
            dname = urow["display_name"] or dname
            uname = urow["username"] or uname
        conn.execute(
            """
            INSERT INTO shop_bans (user_id, username, display_name, category, reason, matched_rule, offending_text, source_endpoint, active, banned_at, unbanned_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0)
            """,
            (uid, uname, dname, cat, reason, matched, snippet, endpoint, now),
        )
        # Hide all listings of banned user & release their non-flagship pavilion
        conn.execute("UPDATE shop_items SET status = 'banned' WHERE seller_id = ?", (uid,))
        conn.execute(
            "UPDATE shop_pavilions SET owner_id=0, owner_name='', owner_username='', title='', claimed_at=0 WHERE owner_id = ? AND is_flagship = 0",
            (uid,),
        )
        conn.commit()
    finally:
        conn.close()

    _append_hidden_ban_log({
        "event": "ban",
        "ts": now,
        "iso": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "user_id": uid,
        "username": uname,
        "display_name": dname,
        "category": cat,
        "reason": reason,
        "matched_rule": matched,
        "endpoint": endpoint,
        "offending_text": snippet,
    })

    raise HTTPException(
        status_code=403,
        detail=f"⛔ Пользователь заблокирован модерацией Рынка: {reason}",
    )


@app.get("/api/shop/items")
async def shop_list_items(
    request: Request,
    category: str = Query(default="all"),
    q: str = Query(default=""),
    city: str = Query(default=""),
    region: str = Query(default="all"),
    floor: int = Query(default=0),
) -> dict:
    auth = _verify_owner_or_guest(request)
    caller = _shop_caller(auth)
    cat = (category or "all").strip().lower()
    query_txt = (q or "").strip().lower()
    city_filter = (city or "").strip()
    city_filter_lc = "" if city_filter.lower() in ("", "all", "все", "все города") else city_filter.lower()
    region_filter = (region or "all").strip().lower()
    if region_filter not in _MARKET_REGION_IDS:
        region_filter = "all"

    conn = _shop_conn()
    try:
        cur = conn.execute("SELECT * FROM shop_users WHERE user_id = ?", (caller["user_id"],))
        urow = cur.fetchone()
        if urow:
            me = {
                "user_id": int(urow["user_id"]),
                "username": urow["username"] or caller["username"],
                "display_name": urow["display_name"],
                "city": urow["city"] or "",
                "contact": urow["contact"] or (f"@{caller['username']}" if caller["username"] else ""),
                "registered": True,
                "is_owner": caller["is_owner"],
            }
        else:
            me = {
                "user_id": caller["user_id"],
                "username": caller["username"],
                "display_name": caller["default_name"],
                "city": "",
                "contact": f"@{caller['username']}" if caller["username"] else "",
                "registered": False,
                "is_owner": caller["is_owner"],
            }

        rows = conn.execute(
            """
            SELECT * FROM shop_items
            WHERE status != 'banned'
            ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'reserved' THEN 1 ELSE 2 END, created_at DESC
            LIMIT 240
            """
        ).fetchall()
        all_items = [_shop_row_to_item(r) for r in rows]

        # Build sorted city directory from users, items and pavilions
        city_set: set[str] = set()
        if me["city"]:
            city_set.add(me["city"].strip())
        for it in all_items:
            if it["city"].strip():
                city_set.add(it["city"].strip())
        for ur in conn.execute("SELECT DISTINCT city FROM shop_users WHERE city != ''").fetchall():
            if ur["city"] and str(ur["city"]).strip():
                city_set.add(str(ur["city"]).strip())

        filtered = []
        for it in all_items:
            if cat and cat != "all" and it["category"] != cat:
                continue
            it_city_lc = (it["city"] or "").strip().lower()
            if city_filter_lc and it_city_lc and city_filter_lc not in it_city_lc:
                continue
            if region_filter != "all":
                it_reg = _infer_region_from_city(it["city"] or "")
                if it_city_lc and it_reg != region_filter:
                    continue
            if query_txt:
                hay = f"{it['title']} {it['description']} {' '.join(it['tags'])} {it['city']} {it['seller_name']}".lower()
                if query_txt not in hay:
                    continue
            filtered.append(it)

        orows = conn.execute(
            """
            SELECT * FROM shop_orders
            WHERE buyer_id = ? OR seller_id = ?
            ORDER BY created_at DESC
            LIMIT 30
            """,
            (caller["user_id"], caller["user_id"]),
        ).fetchall()
        orders = [dict(r) for r in orows]

        # Ensure existing non-owner sellers with items automatically receive an available pavilion
        prows = conn.execute("SELECT * FROM shop_pavilions ORDER BY slot ASC").fetchall()
        claimed_owners = {int(pr["owner_id"]) for pr in prows if int(pr["owner_id"] or 0) > 0}
        free_slots = [
            int(pr["slot"]) for pr in prows
            if int(pr["owner_id"] or 0) == 0 and int(pr["slot"]) != MAIN_SHOP_SLOT
        ]
        if free_slots:
            for it in all_items:
                sid = int(it["seller_id"] or 0)
                if sid > 0 and sid != OWNER_CHAT_ID and sid not in claimed_owners and free_slots:
                    sl = free_slots.pop(0)
                    claimed_owners.add(sid)
                    s_city = it["city"] or ""
                    s_reg = _infer_region_from_city(s_city)
                    conn.execute(
                        "UPDATE shop_pavilions SET owner_id=?, owner_name=?, owner_username=?, title=?, city=?, region=?, category=?, claimed_at=? WHERE slot=?",
                        (sid, it["seller_name"], it["seller_username"], f"Магазин {it['seller_name']}", s_city, s_reg, it["category"] or "all", time.time(), sl),
                    )
            conn.commit()
            prows = conn.execute("SELECT * FROM shop_pavilions ORDER BY slot ASC").fetchall()

        # Load per-owner vertical floor departments (-10 .. +10) for all pavilions
        frows = conn.execute("SELECT * FROM shop_pavilion_floors ORDER BY slot ASC, floor ASC").fetchall()
        floors_by_slot: dict[int, dict[str, dict]] = {}
        for fr in frows:
            s_id = int(fr["slot"])
            fl_k = str(int(fr["floor"]))
            floors_by_slot.setdefault(s_id, {})[fl_k] = {
                "slot": s_id,
                "floor": int(fr["floor"]),
                "dept_type": fr["dept_type"] or "goods",
                "title": fr["title"] or "",
                "description": fr["description"] or "",
                "contact": fr["contact"] or "",
                "updated_at": float(fr["updated_at"] or 0),
            }

        pavilions = []
        for pr in prows:
            oid = int(pr["owner_id"] or 0)
            p_city = (pr["city"] if "city" in pr.keys() else "") or ""
            if p_city.strip():
                city_set.add(p_city.strip())
            p_reg = (pr["region"] if "region" in pr.keys() else "") or _infer_region_from_city(p_city)
            p_cat = (pr["category"] if "category" in pr.keys() else "") or "all"
            p_floor = int((pr["floor"] if "floor" in pr.keys() else 0) or 0)
            p_deliv = bool((pr["delivery_city"] if "delivery_city" in pr.keys() else 1))
            p_flagship = bool((pr["is_flagship"] if "is_flagship" in pr.keys() else 0)) or int(pr["slot"]) == MAIN_SHOP_SLOT
            p_items = [it for it in all_items if oid > 0 and int(it["seller_id"]) == oid]
            if not p_city and p_items:
                p_city = p_items[0].get("city") or ""
                if p_city.strip():
                    city_set.add(p_city.strip())
            matches = True
            if oid > 0:
                if city_filter_lc and p_city.strip() and city_filter_lc not in p_city.lower():
                    matches = False
                if region_filter != "all" and p_city.strip() and p_reg != region_filter:
                    matches = False
                if cat and cat != "all" and p_cat != "all" and p_cat != cat and not any(it["category"] == cat for it in p_items):
                    matches = False
            items_by_floor: dict[str, list[dict]] = {}
            for it in p_items:
                fk = str(int(it.get("floor") or 0))
                items_by_floor.setdefault(fk, []).append(it)
            pavilions.append({
                "slot": int(pr["slot"]),
                "owner_id": oid,
                "owner_name": pr["owner_name"] or "",
                "owner_username": pr["owner_username"] or "",
                "title": pr["title"] or "",
                "city": p_city,
                "region": p_reg,
                "category": p_cat,
                "floor": p_floor,
                "delivery_city": p_deliv,
                "is_flagship": p_flagship,
                "claimed": oid > 0,
                "matches_filter": matches,
                "items_count": len(p_items),
                "items": p_items[:8],
                "items_by_floor": {k: v[:6] for k, v in items_by_floor.items()},
                "floors_map": floors_by_slot.get(int(pr["slot"]), {}),
            })
    finally:
        conn.close()

    active_cnt = sum(1 for it in all_items if it["status"] == "active")
    claimed_cnt = sum(1 for p in pavilions if p["claimed"])
    by_cat: dict[str, int] = {c["id"]: 0 for c in SHOP_CATEGORIES}
    for it in all_items:
        cid = it.get("category") or "other_3d"
        by_cat[cid] = by_cat.get(cid, 0) + 1
    cities_sorted = sorted(city_set, key=lambda s: (0 if s.lower() == (me["city"] or "").lower() else 1, s.lower()))
    return {
        "ok": True,
        "categories": SHOP_CATEGORIES,
        "regions": MARKET_REGIONS,
        "floors": MARKET_FLOORS,
        "dept_types": MARKET_DEPT_TYPES,
        "cities": cities_sorted,
        "main_slot": MAIN_SHOP_SLOT,
        "active_filter": {"city": city_filter, "region": region_filter, "category": cat, "floor": int(floor)},
        "items": filtered,
        "pavilions": pavilions,
        "me": me,
        "orders": orders,
        "stats": {
            "total": len(all_items),
            "active": active_cnt,
            "filtered": len(filtered),
            "claimed_pavilions": claimed_cnt,
            "total_pavilions": len(pavilions),
            "cities_count": len(cities_sorted),
            "by_category": by_cat,
        },
    }


@app.post("/api/shop/pavilions/{slot}/claim")
async def shop_claim_pavilion(request: Request, slot: int) -> dict:
    """Register/claim any market pavilion slot (1..5000) across Cube floors -10..+10."""
    if slot < 1 or slot > 5000:
        raise HTTPException(status_code=400, detail="Доступны павильоны с №1 по №5000")
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    uid = caller["user_id"]
    if uid <= 0:
        raise HTTPException(status_code=401, detail="Не удалось определить ID пользователя Telegram")

    action = str(body.get("action") or "claim").strip().lower()
    shop_title = _sanitize_telemetry_text(str(body.get("title") or ""), 40)
    req_city = _sanitize_telemetry_text(str(body.get("city") or ""), 48)
    _ensure_not_banned(caller)
    if action != "release":
        await _enforce_shop_moderation(caller, f"{shop_title} {req_city}", f"pavilion_claim:{slot}", use_ai=False)
    req_region = str(body.get("region") or "").strip().lower()
    req_cat = str(body.get("category") or "all").strip().lower()
    if req_cat != "all" and req_cat not in _SHOP_CAT_IDS:
        req_cat = "all"
    req_floor = int(body.get("floor") or 0)
    if req_floor < MARKET_MIN_FLOOR or req_floor > MARKET_MAX_FLOOR:
        req_floor = 0
    delivery_city = 1 if body.get("delivery_city", True) else 0

    conn = _shop_conn()
    try:
        conn.execute("INSERT OR IGNORE INTO shop_pavilions (slot) VALUES (?)", (slot,))
        pr = conn.execute("SELECT * FROM shop_pavilions WHERE slot = ?", (slot,)).fetchone()
        if not pr:
            raise HTTPException(status_code=404, detail="Павильон не найден")

        if action == "release":
            if slot == MAIN_SHOP_SLOT and not caller["is_owner"]:
                raise HTTPException(status_code=403, detail="Главный павильон #4 защищён владельцем")
            if not caller["is_owner"] and int(pr["owner_id"] or 0) != uid:
                raise HTTPException(status_code=403, detail="Освободить павильон может только его владелец или администратор")
            conn.execute(
                "UPDATE shop_pavilions SET owner_id=0, owner_name='', owner_username='', title='', city='', region='russia', category='all', claimed_at=0 WHERE slot=?",
                (slot,),
            )
            conn.commit()
            return {"ok": True, "slot": slot, "released": True}

        cur_owner = int(pr["owner_id"] or 0)
        if cur_owner > 0 and cur_owner != uid and not caller["is_owner"]:
            raise HTTPException(status_code=409, detail=f"Павильон #{slot} уже занят ({pr['owner_name']})")

        # Check if this user already owns another pavilion (unless admin)
        if not caller["is_owner"]:
            existing = conn.execute("SELECT slot FROM shop_pavilions WHERE owner_id = ? AND slot != ?", (uid, slot)).fetchone()
            if existing:
                raise HTTPException(status_code=409, detail=f"У тебя уже открыт Павильон #{existing['slot']}!")

        urow = conn.execute("SELECT * FROM shop_users WHERE user_id = ?", (uid,)).fetchone()
        owner_name = urow["display_name"] if urow else caller["default_name"]
        final_city = req_city or (urow["city"] if urow and urow["city"] else "")
        final_region = req_region if req_region in _MARKET_REGION_IDS and req_region != "all" else _infer_region_from_city(final_city)
        final_title = shop_title or f"Магазин {owner_name}"
        now = time.time()
        if not urow:
            conn.execute(
                "INSERT OR IGNORE INTO shop_users (user_id, username, display_name, city, contact, registered_at) VALUES (?, ?, ?, ?, ?, ?)",
                (uid, caller["username"], owner_name, final_city, f"@{caller['username']}" if caller["username"] else "", now),
            )
        conn.execute(
            """
            UPDATE shop_pavilions
            SET owner_id=?, owner_name=?, owner_username=?, title=?, city=?, region=?, category=?, floor=?, delivery_city=?, claimed_at=?
            WHERE slot=?
            """,
            (uid, owner_name, caller["username"], final_title, final_city, final_region, req_cat, req_floor, delivery_city, now, slot),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "ok": True,
        "slot": slot,
        "owner_id": uid,
        "owner_name": owner_name,
        "title": final_title,
        "city": final_city,
        "region": final_region,
        "category": req_cat,
    }


@app.post("/api/shop/pavilions/{slot}/floor")
async def shop_save_pavilion_floor_dept(request: Request, slot: int) -> dict:
    """Configure an owner's personal department/office/consultation room on any floor (-10..+10) inside their slot."""
    if slot < 1 or slot > 5000:
        raise HTTPException(status_code=400, detail="Неверный номер слота")
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    _ensure_not_banned(caller)

    try:
        fl = int(body.get("floor") or 0)
    except Exception:
        fl = 0
    if fl < MARKET_MIN_FLOOR or fl > MARKET_MAX_FLOOR:
        raise HTTPException(status_code=400, detail="Этаж должен быть от -10 до +10")

    action = str(body.get("action") or "save").strip().lower()
    dept_type = str(body.get("dept_type") or "goods").strip().lower()
    if dept_type not in _MARKET_DEPT_IDS:
        dept_type = "goods"
    title = _sanitize_telemetry_text(str(body.get("title") or ""), 54)
    description = str(body.get("description") or "").strip()[:400]
    contact = _sanitize_telemetry_text(str(body.get("contact") or ""), 64)

    if action != "clear":
        await _enforce_shop_moderation(caller, f"{title}\n{description}\n{contact}", f"pavilion_floor:{slot}:{fl}", use_ai=True)

    conn = _shop_conn()
    try:
        pr = conn.execute("SELECT * FROM shop_pavilions WHERE slot = ?", (slot,)).fetchone()
        if not pr or int(pr["owner_id"] or 0) <= 0:
            raise HTTPException(status_code=404, detail="Сначала нужно занять этот слот")
        if not caller["is_owner"] and int(pr["owner_id"]) != caller["user_id"]:
            raise HTTPException(status_code=403, detail="Настраивать этажи этой ячейки может только её владелец")

        if action == "clear":
            conn.execute("DELETE FROM shop_pavilion_floors WHERE slot = ? AND floor = ?", (slot, fl))
            conn.commit()
            return {"ok": True, "slot": slot, "floor": fl, "cleared": True}

        if not title:
            dmeta = next((d for d in MARKET_DEPT_TYPES if d["id"] == dept_type), MARKET_DEPT_TYPES[0])
            title = f"{dmeta['name']} (Этаж {fl:+d})" if fl != 0 else dmeta["name"]
        now = time.time()
        conn.execute(
            """
            INSERT INTO shop_pavilion_floors (slot, floor, dept_type, title, description, contact, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slot, floor) DO UPDATE SET
                dept_type = excluded.dept_type,
                title = excluded.title,
                description = excluded.description,
                contact = excluded.contact,
                updated_at = excluded.updated_at
            """,
            (slot, fl, dept_type, title, description, contact, now),
        )
        conn.commit()
    finally:
        conn.close()
    return {"ok": True, "slot": slot, "floor": fl, "dept_type": dept_type, "title": title}


@app.post("/api/shop/admin/pavilion")
async def shop_admin_manage_pavilion(request: Request) -> dict:
    """Owner control deck endpoint for Рынок 3D (assign/update/release any slot, owner, city, region, category)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    if not caller["is_owner"]:
        raise HTTPException(status_code=403, detail="Пульт управления Рынка доступен только владельцу")

    try:
        slot = int(body.get("slot") or 0)
    except Exception:
        slot = 0
    if slot < 1 or slot > 5000:
        raise HTTPException(status_code=400, detail="Номер слота должен быть от 1 до 5000")

    action = str(body.get("action") or "update").strip().lower()
    conn = _shop_conn()
    try:
        conn.execute("INSERT OR IGNORE INTO shop_pavilions (slot) VALUES (?)", (slot,))
        pr = conn.execute("SELECT * FROM shop_pavilions WHERE slot = ?", (slot,)).fetchone()
        if action == "release":
            conn.execute(
                "UPDATE shop_pavilions SET owner_id=0, owner_name='', owner_username='', title='', city='', region='russia', category='all', delivery_city=1, claimed_at=0 WHERE slot=?",
                (slot,),
            )
            conn.commit()
            return {"ok": True, "slot": slot, "released": True}

        title = _sanitize_telemetry_text(str(body.get("title") if body.get("title") is not None else pr["title"]), 40)
        owner_name = _sanitize_telemetry_text(str(body.get("owner_name") if body.get("owner_name") is not None else (pr["owner_name"] or OWNER_NAME)), 48)
        owner_username = _sanitize_telemetry_text(str(body.get("owner_username") if body.get("owner_username") is not None else pr["owner_username"]), 32).lstrip("@")
        try:
            owner_id = int(body.get("owner_id") if body.get("owner_id") is not None else (pr["owner_id"] or OWNER_CHAT_ID))
        except Exception:
            owner_id = int(pr["owner_id"] or OWNER_CHAT_ID)
        if owner_id <= 0:
            owner_id = OWNER_CHAT_ID
        city = _sanitize_telemetry_text(str(body.get("city") if body.get("city") is not None else pr["city"]), 48)
        region = str(body.get("region") if body.get("region") is not None else (pr["region"] or "")).strip().lower()
        if region not in _MARKET_REGION_IDS or region == "all":
            region = _infer_region_from_city(city)
        category = str(body.get("category") if body.get("category") is not None else (pr["category"] or "all")).strip().lower()
        if category != "all" and category not in _SHOP_CAT_IDS:
            category = "all"
        try:
            floor = int(body.get("floor") if body.get("floor") is not None else (pr["floor"] or 0))
        except Exception:
            floor = 0
        if floor < MARKET_MIN_FLOOR or floor > MARKET_MAX_FLOOR:
            floor = 0
        delivery_city = 1 if body.get("delivery_city", bool(pr["delivery_city"])) else 0
        claimed_at = float(pr["claimed_at"] or 0) or time.time()
        conn.execute(
            """
            UPDATE shop_pavilions
            SET owner_id=?, owner_name=?, owner_username=?, title=?, city=?, region=?, category=?, floor=?, delivery_city=?, claimed_at=?
            WHERE slot=?
            """,
            (owner_id, owner_name, owner_username, title or f"Магазин #{slot}", city, region, category, floor, delivery_city, claimed_at, slot),
        )
        conn.commit()
    finally:
        conn.close()
    return {"ok": True, "slot": slot}


@app.get("/api/shop/admin/bans")
async def shop_admin_search_bans(
    request: Request,
    q: str = Query(default=""),
    only_active: int = Query(default=0),
    limit: int = Query(default=80),
) -> dict:
    """Hidden owner-only search across the marketplace ban log (SQLite + hidden JSONL)."""
    auth = _verify_owner_or_guest(request)
    caller = _shop_caller(auth)
    if not caller["is_owner"]:
        raise HTTPException(status_code=403, detail="Доступ запрещён")

    query_txt = (q or "").strip().lower()
    lim = max(1, min(200, int(limit or 80)))
    conn = _shop_conn()
    try:
        sql = "SELECT * FROM shop_bans"
        params: list = []
        if only_active:
            sql += " WHERE active = 1"
        sql += " ORDER BY banned_at DESC LIMIT 500"
        rows = conn.execute(sql, params).fetchall()
    finally:
        conn.close()

    results = []
    for r in rows:
        item = {
            "id": int(r["id"]),
            "user_id": int(r["user_id"]),
            "username": r["username"] or "",
            "display_name": r["display_name"] or "",
            "category": r["category"] or "",
            "reason": r["reason"] or "",
            "matched_rule": r["matched_rule"] or "",
            "offending_text": r["offending_text"] or "",
            "source_endpoint": r["source_endpoint"] or "",
            "active": bool(r["active"]),
            "banned_at": float(r["banned_at"] or 0),
            "unbanned_at": float(r["unbanned_at"] or 0),
        }
        if query_txt:
            hay = f"{item['user_id']} {item['username']} {item['display_name']} {item['category']} {item['reason']} {item['matched_rule']} {item['offending_text']}".lower()
            if query_txt not in hay:
                continue
        results.append(item)
        if len(results) >= lim:
            break

    return {
        "ok": True,
        "count": len(results),
        "active_count": sum(1 for x in results if x["active"]),
        "bans": results,
        "hidden_log_file": str(SHOP_BAN_LOG_FILE),
    }


@app.post("/api/shop/admin/bans/unban")
async def shop_admin_unban_user(request: Request) -> dict:
    """Owner-only unban action for a user in shop_bans."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    if not caller["is_owner"]:
        raise HTTPException(status_code=403, detail="Доступ запрещён")

    try:
        target_uid = int(body.get("user_id") or 0)
    except Exception:
        target_uid = 0
    if target_uid <= 0:
        raise HTTPException(status_code=400, detail="Укажи корректный user_id")

    now = time.time()
    conn = _shop_conn()
    try:
        conn.execute(
            "UPDATE shop_bans SET active = 0, unbanned_at = ? WHERE user_id = ? AND active = 1",
            (now, target_uid),
        )
        conn.commit()
    finally:
        conn.close()

    _append_hidden_ban_log({
        "event": "unban",
        "ts": now,
        "iso": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "user_id": target_uid,
        "by_owner_id": caller["user_id"],
    })
    return {"ok": True, "user_id": target_uid, "unbanned": True}


@app.post("/api/shop/register")
async def shop_register_profile(request: Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    display_name = _sanitize_telemetry_text(str(body.get("display_name") or caller["default_name"]), 48) or caller["default_name"]
    city = _sanitize_telemetry_text(str(body.get("city") or ""), 48)
    contact = _sanitize_telemetry_text(
        str(body.get("contact") or (f"@{caller['username']}" if caller["username"] else "")),
        64,
    )
    await _enforce_shop_moderation(caller, f"{display_name} {city} {contact}", "register", use_ai=False)
    now = time.time()
    conn = _shop_conn()
    try:
        conn.execute(
            """
            INSERT INTO shop_users (user_id, username, display_name, city, contact, registered_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                username = excluded.username,
                display_name = excluded.display_name,
                city = excluded.city,
                contact = excluded.contact
            """,
            (caller["user_id"], caller["username"], display_name, city, contact, now),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "ok": True,
        "me": {
            "user_id": caller["user_id"],
            "username": caller["username"],
            "display_name": display_name,
            "city": city,
            "contact": contact,
            "registered": True,
            "is_owner": caller["is_owner"],
        },
    }


@app.post("/api/shop/ai-draft")
async def shop_ai_generate_card(request: Request) -> dict:
    """Use Groq API to turn a short user draft into a clean structured marketplace card."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    raw_text = str(body.get("raw_text") or "").strip()[:1200]
    price_hint = str(body.get("price") or "").strip()[:24]
    currency = str(body.get("currency") or "€").strip()[:6] or "€"
    cat_hint = str(body.get("category_hint") or "").strip().lower()
    if not raw_text:
        raise HTTPException(status_code=400, detail="Напиши хотя бы пару слов о товаре или услуге")
    await _enforce_shop_moderation(caller, raw_text, "ai_draft", use_ai=True)

    fallback_cat = cat_hint if cat_hint in _SHOP_CAT_IDS else "items_3d"
    fallback_title = raw_text.splitlines()[0].strip()[:60]
    fallback_card = {
        "title": fallback_title or "Новое объявление",
        "description": raw_text,
        "category": fallback_cat,
        "tags": [],
        "price": price_hint,
        "currency": currency,
        "ai_used": False,
        "model": "",
    }

    groq_key = _get_groq_key()
    if not groq_key:
        return {"ok": True, "card": fallback_card}

    sys_prompt = (
        "Ты редактор доски объявлений внутри интерактивного 3D-пространства (вещи и услуги только внутри 3D-мира). "
        "Преврати короткий черновик пользователя в аккуратную, честную, привлекательную карточку на русском языке без канцелярита и воды. "
        "Верни СТРОГО валидный JSON-объект без лишнего текста с полями:\n"
        '{"title": "короткий яркий заголовок до 58 символов", '
        '"description": "ясное описание 2-4 предложения с ключевыми деталями", '
        '"category": "один из: auto_parts, handmade, goods, services, tools, food, apps, sound_3d, realty, items_3d, services_3d, games_3d, other_3d", '
        '"tags": ["тег1", "тег2", "тег3"], '
        '"price": "только число если цена упомянута, иначе пустая строка"}'
    )
    user_prompt = (
        f"Черновик: {raw_text}\n"
        f"Указанная цена: {price_hint or 'не указана'} {currency}\n"
        f"Предложенная категория: {cat_hint or 'определи сам'}"
    )

    models_to_try = [
        "llama-3.3-70b-versatile",
        "openai/gpt-oss-20b",
        "qwen/qwen3.8-27b",
        "openai/gpt-oss-120b",
    ]
    async with httpx.AsyncClient(timeout=18.0) as client:
        for model_name in models_to_try:
            try:
                resp = await client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={
                        "Authorization": f"Bearer {groq_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": model_name,
                        "temperature": 0.4,
                        "max_tokens": 420,
                        "response_format": {"type": "json_object"},
                        "messages": [
                            {"role": "system", "content": sys_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
                if resp.status_code != 200:
                    continue
                jdata = resp.json()
                content = str((((jdata.get("choices") or [{}])[0].get("message") or {}).get("content")) or "").strip()
                if not content:
                    continue
                content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.I | re.S).strip()
                parsed = json.loads(content)
                if not isinstance(parsed, dict):
                    continue
                p_cat = str(parsed.get("category") or fallback_cat).strip().lower()
                if p_cat not in _SHOP_CAT_IDS:
                    p_cat = fallback_cat
                p_tags = parsed.get("tags") if isinstance(parsed.get("tags"), list) else []
                clean_tags = [re.sub(r"[#\s]+", "", str(t).strip())[:20] for t in p_tags if str(t).strip()][:5]
                p_price = price_hint or str(parsed.get("price") or "").strip()[:20]
                return {
                    "ok": True,
                    "card": {
                        "title": str(parsed.get("title") or fallback_title).strip()[:72],
                        "description": str(parsed.get("description") or raw_text).strip()[:900],
                        "category": p_cat,
                        "tags": clean_tags,
                        "price": p_price,
                        "currency": currency,
                        "ai_used": True,
                        "model": model_name,
                    },
                }
            except Exception:
                continue

    return {"ok": True, "card": fallback_card}


@app.post("/api/shop/items")
async def shop_create_item(request: Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)

    title = _sanitize_telemetry_text(str(body.get("title") or ""), 80)
    description = str(body.get("description") or "").strip()[:1200]
    if not title or not description:
        raise HTTPException(status_code=400, detail="Укажи заголовок и описание объявления")

    raw_tags_for_mod = body.get("tags")
    tags_str_mod = " ".join(raw_tags_for_mod) if isinstance(raw_tags_for_mod, list) else str(raw_tags_for_mod or "")
    await _enforce_shop_moderation(
        caller,
        f"{title}\n{description}\n{tags_str_mod}",
        "create_item",
        use_ai=True,
    )

    category = str(body.get("category") or "items_3d").strip().lower()
    if category not in _SHOP_CAT_IDS:
        category = "items_3d"
    price = _sanitize_telemetry_text(str(body.get("price") or ""), 24)
    currency = _sanitize_telemetry_text(str(body.get("currency") or "€"), 6) or "€"
    city = _sanitize_telemetry_text(str(body.get("city") or ""), 48)
    ai_generated = 1 if body.get("ai_generated") else 0

    raw_tags = body.get("tags")
    if isinstance(raw_tags, str):
        tags_list = [t.strip().lstrip("#")[:22] for t in raw_tags.split(",") if t.strip()][:6]
    elif isinstance(raw_tags, list):
        tags_list = [str(t).strip().lstrip("#")[:22] for t in raw_tags if str(t).strip()][:6]
    else:
        tags_list = []

    item_id = f"it_{int(time.time() * 1000)}_{secrets.token_hex(3)}"
    photo_filename = ""
    raw_photo = str(body.get("photo_b64") or "").strip()
    if raw_photo:
        ext = ".jpg"
        b64_part = raw_photo
        if raw_photo.startswith("data:") and "," in raw_photo:
            head, b64_part = raw_photo.split(",", 1)
            if "png" in head.lower():
                ext = ".png"
            elif "webp" in head.lower():
                ext = ".webp"
            elif "gif" in head.lower():
                ext = ".gif"
        try:
            img_bytes = base64.b64decode(b64_part, validate=False)
            if 64 <= len(img_bytes) <= 4_500_000:
                SHOP_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
                photo_filename = f"{item_id}{ext}"
                (SHOP_PHOTOS_DIR / photo_filename).write_bytes(img_bytes)
        except Exception:
            photo_filename = ""

    now = time.time()
    conn = _shop_conn()
    try:
        urow = conn.execute("SELECT * FROM shop_users WHERE user_id = ?", (caller["user_id"],)).fetchone()
        if urow:
            seller_name = urow["display_name"]
            seller_contact = urow["contact"] or (f"@{caller['username']}" if caller["username"] else "")
            if not city:
                city = urow["city"] or ""
        else:
            seller_name = _sanitize_telemetry_text(str(body.get("seller_name") or caller["default_name"]), 48) or caller["default_name"]
            seller_contact = _sanitize_telemetry_text(
                str(body.get("seller_contact") or (f"@{caller['username']}" if caller["username"] else "")),
                64,
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO shop_users (user_id, username, display_name, city, contact, registered_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (caller["user_id"], caller["username"], seller_name, city, seller_contact, now),
            )

        try:
            item_floor = int(body.get("floor") or 0)
        except Exception:
            item_floor = 0
        if item_floor < MARKET_MIN_FLOOR or item_floor > MARKET_MAX_FLOOR:
            item_floor = 0

        conn.execute(
            """
            INSERT INTO shop_items (
                id, seller_id, seller_name, seller_username, seller_contact,
                category, title, description, tags_json, price, currency, city,
                photo_filename, status, buyer_id, buyer_name, ai_generated, floor, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, '', ?, ?, ?)
            """,
            (
                item_id,
                caller["user_id"],
                seller_name,
                caller["username"],
                seller_contact,
                category,
                title,
                description,
                json.dumps(tags_list, ensure_ascii=False),
                price,
                currency,
                city,
                photo_filename,
                ai_generated,
                item_floor,
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        item = _shop_row_to_item(row)
    finally:
        conn.close()

    return {"ok": True, "item": item}


@app.post("/api/shop/items/{item_id}/buy")
async def shop_buy_item(request: Request, item_id: str) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    note = _sanitize_telemetry_text(str(body.get("note") or ""), 200)
    await _enforce_shop_moderation(caller, note, f"buy_item:{item_id}", use_ai=False)

    conn = _shop_conn()
    try:
        row = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Объявление не найдено")
        if row["status"] != "active":
            raise HTTPException(status_code=409, detail="Этот предмет уже забронирован или продан")

        urow = conn.execute("SELECT * FROM shop_users WHERE user_id = ?", (caller["user_id"],)).fetchone()
        buyer_name = urow["display_name"] if urow else caller["default_name"]
        buyer_contact = _sanitize_telemetry_text(
            str(body.get("contact") or (urow["contact"] if urow else "") or (f"@{caller['username']}" if caller["username"] else "")),
            64,
        )
        now = time.time()
        order_id = f"ord_{int(now * 1000)}_{secrets.token_hex(3)}"
        price_lbl = f"{row['price']} {row['currency']}".strip() if row["price"] else "Договорная"

        conn.execute(
            "UPDATE shop_items SET status = 'reserved', buyer_id = ?, buyer_name = ? WHERE id = ?",
            (caller["user_id"], buyer_name, item_id),
        )
        conn.execute(
            """
            INSERT INTO shop_orders (
                id, item_id, item_title, price_label, seller_id,
                buyer_id, buyer_name, buyer_username, buyer_contact, note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_id,
                item_id,
                row["title"],
                price_lbl,
                int(row["seller_id"]),
                caller["user_id"],
                buyer_name,
                caller["username"],
                buyer_contact,
                note,
                now,
            ),
        )
        conn.commit()
        updated_row = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        item = _shop_row_to_item(updated_row)
    finally:
        conn.close()

    # Notify seller (and admin) in Telegram about the purchase/reservation
    notify_targets = {int(item["seller_id"])}
    owner_cid = _get_allowed_owner_id()
    if owner_cid:
        notify_targets.add(owner_cid)
    b_tag = f" ({buyer_contact})" if buyer_contact else (f" (@{caller['username']})" if caller["username"] else "")
    msg_txt = (
        f"🛍️ Новая покупка / бронь в 3D-Магазине!\n\n"
        f"📦 Предмет: {item['title']}\n"
        f"💰 Цена: {price_lbl}\n"
        f"👤 Покупатель: {buyer_name}{b_tag}"
        + (f"\n💬 Комментарий: {note}" if note else "")
    )
    for cid in notify_targets:
        if cid > 0:
            await _tg_api_call("sendMessage", {"chat_id": cid, "text": msg_txt})

    return {"ok": True, "order_id": order_id, "item": item}


@app.post("/api/shop/items/{item_id}/status")
async def shop_update_item_status(request: Request, item_id: str) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)
    action = str(body.get("status") or "").strip().lower()
    if action not in ("active", "reserved", "sold", "delete"):
        raise HTTPException(status_code=400, detail="Недопустимый статус")

    conn = _shop_conn()
    try:
        row = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Объявление не найдено")
        if not caller["is_owner"] and int(row["seller_id"]) != caller["user_id"]:
            raise HTTPException(status_code=403, detail="Управлять объявлением может только продавец или владелец")

        if action == "delete":
            pfn = str(row["photo_filename"] or "").strip()
            conn.execute("DELETE FROM shop_items WHERE id = ?", (item_id,))
            conn.commit()
            if pfn and re.fullmatch(r"[A-Za-z0-9._-]+", pfn):
                pf = SHOP_PHOTOS_DIR / pfn
                if pf.is_file():
                    try:
                        pf.unlink()
                    except OSError:
                        pass
            return {"ok": True, "deleted": True, "id": item_id}

        if action == "active":
            conn.execute("UPDATE shop_items SET status = 'active', buyer_id = 0, buyer_name = '' WHERE id = ?", (item_id,))
        else:
            conn.execute("UPDATE shop_items SET status = ? WHERE id = ?", (action, item_id))
        conn.commit()
        updated = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        return {"ok": True, "item": _shop_row_to_item(updated)}
    finally:
        conn.close()


@app.post("/api/shop/items/{item_id}/edit")
async def shop_edit_item(request: Request, item_id: str) -> dict:
    """Edit an existing shop listing (allowed for its seller or room admin)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    caller = _shop_caller(auth)

    conn = _shop_conn()
    try:
        row = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Объявление не найдено")
        if not caller["is_owner"] and int(row["seller_id"]) != caller["user_id"]:
            raise HTTPException(status_code=403, detail="Редактировать объявление может только продавец или владелец")

        title = _sanitize_telemetry_text(str(body.get("title") or row["title"]), 80)
        description = str(body.get("description") if body.get("description") is not None else row["description"]).strip()[:1200]
        if not title or not description:
            raise HTTPException(status_code=400, detail="Заголовок и описание не могут быть пустыми")

        raw_tags_mod = body.get("tags")
        tags_str_mod = " ".join(raw_tags_mod) if isinstance(raw_tags_mod, list) else str(raw_tags_mod or "")
        await _enforce_shop_moderation(
            caller,
            f"{title}\n{description}\n{tags_str_mod}",
            f"edit_item:{item_id}",
            use_ai=True,
        )

        category = str(body.get("category") or row["category"]).strip().lower()
        if category not in _SHOP_CAT_IDS:
            category = row["category"]
        price = _sanitize_telemetry_text(str(body.get("price") if body.get("price") is not None else row["price"]), 24)
        currency = _sanitize_telemetry_text(str(body.get("currency") or row["currency"] or "€"), 6) or "€"
        city = _sanitize_telemetry_text(str(body.get("city") if body.get("city") is not None else row["city"]), 48)
        ai_generated = 1 if body.get("ai_generated") else int(row["ai_generated"] or 0)

        raw_tags = body.get("tags")
        if isinstance(raw_tags, str):
            tags_list = [t.strip().lstrip("#")[:22] for t in raw_tags.split(",") if t.strip()][:6]
        elif isinstance(raw_tags, list):
            tags_list = [str(t).strip().lstrip("#")[:22] for t in raw_tags if str(t).strip()][:6]
        else:
            try:
                tags_list = json.loads(row["tags_json"] or "[]")
            except Exception:
                tags_list = []

        old_pfn = str(row["photo_filename"] or "").strip()
        photo_filename = old_pfn
        raw_photo = str(body.get("photo_b64") or "").strip()
        if body.get("remove_photo"):
            photo_filename = ""
            if old_pfn and re.fullmatch(r"[A-Za-z0-9._-]+", old_pfn):
                pf = SHOP_PHOTOS_DIR / old_pfn
                if pf.is_file():
                    try:
                        pf.unlink()
                    except OSError:
                        pass
        elif raw_photo:
            ext = ".jpg"
            b64_part = raw_photo
            if raw_photo.startswith("data:") and "," in raw_photo:
                head, b64_part = raw_photo.split(",", 1)
                if "png" in head.lower():
                    ext = ".png"
                elif "webp" in head.lower():
                    ext = ".webp"
                elif "gif" in head.lower():
                    ext = ".gif"
            try:
                img_bytes = base64.b64decode(b64_part, validate=False)
                if 64 <= len(img_bytes) <= 4_500_000:
                    SHOP_PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
                    new_pfn = f"{item_id}_{int(time.time())}{ext}"
                    (SHOP_PHOTOS_DIR / new_pfn).write_bytes(img_bytes)
                    photo_filename = new_pfn
                    if old_pfn and old_pfn != new_pfn and re.fullmatch(r"[A-Za-z0-9._-]+", old_pfn):
                        pf = SHOP_PHOTOS_DIR / old_pfn
                        if pf.is_file():
                            try:
                                pf.unlink()
                            except OSError:
                                pass
            except Exception:
                pass

        try:
            item_floor = int(body.get("floor") if body.get("floor") is not None else (row["floor"] if "floor" in row.keys() else 0))
        except Exception:
            item_floor = 0
        if item_floor < MARKET_MIN_FLOOR or item_floor > MARKET_MAX_FLOOR:
            item_floor = 0

        conn.execute(
            """
            UPDATE shop_items
            SET category = ?, title = ?, description = ?, tags_json = ?,
                price = ?, currency = ?, city = ?, photo_filename = ?, ai_generated = ?, floor = ?
            WHERE id = ?
            """,
            (
                category,
                title,
                description,
                json.dumps(tags_list, ensure_ascii=False),
                price,
                currency,
                city,
                photo_filename,
                ai_generated,
                item_floor,
                item_id,
            ),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
        return {"ok": True, "item": _shop_row_to_item(updated)}
    finally:
        conn.close()


@app.get("/api/shop/photo/{filename}")
async def shop_get_photo(filename: str):
    clean = (filename or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", clean):
        raise HTTPException(status_code=400, detail="Invalid filename")
    target = (SHOP_PHOTOS_DIR / clean).resolve()
    if target.parent != SHOP_PHOTOS_DIR.resolve() or not target.is_file():
        raise HTTPException(status_code=404, detail="Photo not found")
    return FileResponse(str(target), headers={"Cache-Control": "public, max-age=86400"})



# ── Battle City 3D Arcade: Static Bundle & Online Co-op Relay ───────────────
BATTLE_CITY_DIST = (FRONTEND_DIST / "battle-city").resolve()
_BC_COOP_TTL_SEC = 12.0
_BC_COOP_ROOM: dict = {
    "host_state": None,
    "host_name": "",
    "host_seen": 0.0,
    "host_stopped": False,
    "seq": 0,
    "p2_input": None,
    "p2_name": "",
    "p2_seen": 0.0,
}


@app.post("/api/inner-world/game/battle-city/sync")
async def battle_city_coop_sync(request: Request) -> dict:
    """Host-authoritative HTTP relay for 2-player Battle City online co-op (compact RAM delta packets)."""
    try:
        body = await request.json()
    except Exception:
        body = {}
    auth = _verify_owner_or_guest(
        request,
        str(body.get("init_data") or body.get("initData") or ""),
        str(body.get("guest_token") or ""),
    )
    now = time.time()
    req_role = str(body.get("role") or "").strip().lower()
    if req_role not in ("host", "guest"):
        req_role = "guest" if auth["role"] == "guest" else "host"

    if req_role == "host":
        if body.get("stop"):
            _BC_COOP_ROOM["host_state"] = None
            _BC_COOP_ROOM["host_seen"] = 0.0
            _BC_COOP_ROOM["host_stopped"] = True
            return {"ok": True, "stopped": True}

        state_obj = body.get("delta") or body.get("state")
        if isinstance(state_obj, dict):
            _BC_COOP_ROOM["host_state"] = state_obj
            _BC_COOP_ROOM["host_seen"] = now
            _BC_COOP_ROOM["host_stopped"] = False
            _BC_COOP_ROOM["host_name"] = str(body.get("name") or auth.get("name") or OWNER_NAME)[:40]
            try:
                _BC_COOP_ROOM["seq"] = int(body.get("seq") or 0)
            except Exception:
                _BC_COOP_ROOM["seq"] = int(_BC_COOP_ROOM["seq"]) + 1

        p2_online = (now - float(_BC_COOP_ROOM["p2_seen"] or 0.0)) < _BC_COOP_TTL_SEC
        p2_inp = dict(_BC_COOP_ROOM["p2_input"]) if (p2_online and isinstance(_BC_COOP_ROOM["p2_input"], dict)) else None
        if isinstance(_BC_COOP_ROOM["p2_input"], dict):
            _BC_COOP_ROOM["p2_input"]["useSmoke"] = False
            _BC_COOP_ROOM["p2_input"]["useWall"] = False
            _BC_COOP_ROOM["p2_input"]["useAp"] = False

        return {
            "ok": True,
            "role": "host",
            "p2_online": p2_online,
            "p2_name": _BC_COOP_ROOM["p2_name"] if p2_online else "",
            "p2_input": p2_inp,
        }

    # Guest (2P)
    incoming_inp = body.get("p2_input")
    if isinstance(incoming_inp, dict):
        prev = _BC_COOP_ROOM["p2_input"] if isinstance(_BC_COOP_ROOM["p2_input"], dict) else {}
        move_dir = incoming_inp.get("moveDir")
        if move_dir not in ("up", "down", "left", "right"):
            move_dir = None
        _BC_COOP_ROOM["p2_input"] = {
            "moveDir": move_dir,
            "fire": bool(incoming_inp.get("fire")),
            "useSmoke": bool(prev.get("useSmoke")) or bool(incoming_inp.get("useSmoke")),
            "useWall": bool(prev.get("useWall")) or bool(incoming_inp.get("useWall")),
            "useAp": bool(prev.get("useAp")) or bool(incoming_inp.get("useAp")),
        }
    _BC_COOP_ROOM["p2_seen"] = now
    _BC_COOP_ROOM["p2_name"] = str(body.get("name") or auth.get("name") or "Гость")[:40]

    host_online = (
        (now - float(_BC_COOP_ROOM["host_seen"] or 0.0)) < _BC_COOP_TTL_SEC
        and _BC_COOP_ROOM["host_state"] is not None
    )
    return {
        "ok": True,
        "role": "guest",
        "host_online": host_online,
        "host_stopped": bool(_BC_COOP_ROOM.get("host_stopped")),
        "host_name": _BC_COOP_ROOM["host_name"] if host_online else "",
        "seq": _BC_COOP_ROOM["seq"] if host_online else 0,
        "host_state": _BC_COOP_ROOM["host_state"] if host_online else None,
        "delta": _BC_COOP_ROOM["host_state"] if host_online else None,
    }


_BC_WS_ROOM: dict = {
    "host_ws": None,
    "host_name": "",
    "host_stopped": False,
    "guest_ws": None,
    "guest_name": "",
}


async def _bc_ws_send_json(ws: WebSocket | None, payload: dict) -> bool:
    if ws is None:
        return False
    try:
        await ws.send_json(payload)
        return True
    except Exception:
        return False


async def _bc_ws_send_text(ws: WebSocket | None, text: str) -> bool:
    if ws is None:
        return False
    try:
        await ws.send_text(text)
        return True
    except Exception:
        return False


@app.websocket("/api/inner-world/game/battle-city/ws")
async def battle_city_coop_ws(websocket: WebSocket):
    """Low-latency WebSocket relay for 2-player Battle City online co-op (30 Hz delta snapshots + instant 2P input)."""
    init_data = (websocket.query_params.get("init_data") or "").strip()
    guest_token = (websocket.query_params.get("guest_token") or "").strip()
    req_role = (websocket.query_params.get("role") or "").strip().lower()
    req_name = (websocket.query_params.get("name") or "").strip()[:40]

    auth_role = ""
    display_name = ""
    if guest_token:
        g = _verify_guest_token(guest_token)
        if g:
            auth_role = "guest"
            display_name = req_name or str(g.get("name") or "Гость")[:40]
    if not auth_role and init_data:
        try:
            u = _verify_tg_user(None, init_data)
            if u["is_owner"]:
                auth_role = "owner"
                display_name = req_name or str(u.get("name") or OWNER_NAME)[:40]
            else:
                auth_role = "guest"
                display_name = req_name or str(u.get("name") or "Гость")[:40]
        except HTTPException:
            auth_role = ""

    if not auth_role:
        await websocket.close(code=4403)
        return

    if auth_role == "owner" and req_role in ("host", "guest"):
        role = req_role
    else:
        role = "host" if auth_role == "owner" else "guest"

    if not display_name:
        display_name = OWNER_NAME if role == "host" else "Гость"

    await websocket.accept()

    if role == "host":
        old_host = _BC_WS_ROOM["host_ws"]
        _BC_WS_ROOM["host_ws"] = websocket
        _BC_WS_ROOM["host_name"] = display_name
        _BC_WS_ROOM["host_stopped"] = False
        if old_host is not None and old_host is not websocket:
            try:
                await old_host.close(code=4001)
            except Exception:
                pass

        guest_ws = _BC_WS_ROOM["guest_ws"]
        p2_online = guest_ws is not None
        await _bc_ws_send_json(
            websocket,
            {
                "type": "welcome",
                "role": "host",
                "p2_online": p2_online,
                "p2_name": _BC_WS_ROOM["guest_name"] if p2_online else "",
            },
        )
        if guest_ws is not None:
            await _bc_ws_send_json(
                guest_ws,
                {"type": "peer", "host_online": True, "host_name": display_name},
            )
            await _bc_ws_send_json(websocket, {"type": "need_full"})
    else:
        old_guest = _BC_WS_ROOM["guest_ws"]
        _BC_WS_ROOM["guest_ws"] = websocket
        _BC_WS_ROOM["guest_name"] = display_name
        if old_guest is not None and old_guest is not websocket:
            try:
                await old_guest.close(code=4001)
            except Exception:
                pass

        host_ws = _BC_WS_ROOM["host_ws"]
        host_online = host_ws is not None and not _BC_WS_ROOM["host_stopped"]
        await _bc_ws_send_json(
            websocket,
            {
                "type": "welcome",
                "role": "guest",
                "host_online": host_online,
                "host_name": _BC_WS_ROOM["host_name"] if host_online else "",
            },
        )
        if host_ws is not None:
            await _bc_ws_send_json(
                host_ws,
                {"type": "peer", "p2_online": True, "p2_name": display_name},
            )
            await _bc_ws_send_json(host_ws, {"type": "need_full"})

    try:
        while True:
            raw = await websocket.receive_text()
            if not raw or len(raw) > 200_000:
                continue
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue

            mtype = str(msg.get("type") or "")
            if mtype == "ping":
                await _bc_ws_send_json(websocket, {"type": "pong"})
                continue

            if role == "host":
                if mtype in ("full", "tick"):
                    was_stopped = bool(_BC_WS_ROOM["host_stopped"])
                    _BC_WS_ROOM["host_stopped"] = False
                    guest_ws = _BC_WS_ROOM["guest_ws"]
                    if guest_ws is not None:
                        if was_stopped:
                            await _bc_ws_send_json(
                                guest_ws,
                                {"type": "peer", "host_online": True, "host_name": _BC_WS_ROOM["host_name"]},
                            )
                        await _bc_ws_send_text(guest_ws, raw)
                elif mtype == "stop":
                    _BC_WS_ROOM["host_stopped"] = True
                    guest_ws = _BC_WS_ROOM["guest_ws"]
                    if guest_ws is not None:
                        await _bc_ws_send_json(guest_ws, {"type": "host_offline", "stopped": True})
            else:
                if mtype == "input":
                    inp = msg.get("p2_input")
                    if isinstance(inp, dict):
                        move_dir = inp.get("moveDir")
                        if move_dir not in ("up", "down", "left", "right"):
                            move_dir = None
                        clean_inp = {
                            "moveDir": move_dir,
                            "fire": bool(inp.get("fire")),
                            "useSmoke": bool(inp.get("useSmoke")),
                            "useWall": bool(inp.get("useWall")),
                            "useAp": bool(inp.get("useAp")),
                        }
                        host_ws = _BC_WS_ROOM["host_ws"]
                        if host_ws is not None:
                            await _bc_ws_send_json(host_ws, {"type": "input", "p2_input": clean_inp})
                elif mtype == "need_full":
                    host_ws = _BC_WS_ROOM["host_ws"]
                    if host_ws is not None:
                        await _bc_ws_send_json(host_ws, {"type": "need_full"})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if role == "host":
            if _BC_WS_ROOM["host_ws"] is websocket:
                _BC_WS_ROOM["host_ws"] = None
                _BC_WS_ROOM["host_stopped"] = True
                guest_ws = _BC_WS_ROOM["guest_ws"]
                if guest_ws is not None:
                    await _bc_ws_send_json(guest_ws, {"type": "host_offline", "stopped": True})
        else:
            if _BC_WS_ROOM["guest_ws"] is websocket:
                _BC_WS_ROOM["guest_ws"] = None
                _BC_WS_ROOM["guest_name"] = ""
                host_ws = _BC_WS_ROOM["host_ws"]
                if host_ws is not None:
                    await _bc_ws_send_json(
                        host_ws,
                        {"type": "peer", "p2_online": False, "p2_name": ""},
                    )


@app.get("/battle-city")
async def serve_battle_city_root():
    idx = BATTLE_CITY_DIST / "index.html"
    if not idx.is_file():
        raise HTTPException(status_code=404, detail="Battle City bundle not built")
    return FileResponse(
        str(idx),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


@app.get("/battle-city/{subpath:path}")
async def serve_battle_city_asset(subpath: str):
    if not BATTLE_CITY_DIST.is_dir():
        raise HTTPException(status_code=404, detail="Battle City bundle not found")
    clean = urllib.parse.unquote(subpath or "").lstrip("/")
    target = (BATTLE_CITY_DIST / clean).resolve() if clean else (BATTLE_CITY_DIST / "index.html")
    if target != BATTLE_CITY_DIST and BATTLE_CITY_DIST not in target.parents:
        raise HTTPException(status_code=403, detail="Forbidden")
    if target.is_dir():
        target = target / "index.html"
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Asset not found")
    headers = {}
    if target.suffix.lower() == ".html":
        headers = {"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"}
    return FileResponse(str(target), headers=headers)


# ── 3D Mine CRM & Visitor Collection Mode ────────────────────────────────────


def _mine_get_setting(key: str, default: str = "0") -> str:
    try:
        conn = _shop_conn()
        try:
            row = conn.execute("SELECT value FROM mine_settings WHERE key = ?", (key,)).fetchone()
            return str(row["value"]) if row else default
        finally:
            conn.close()
    except Exception:
        return default


def _mine_set_setting(key: str, value: str) -> None:
    conn = _shop_conn()
    try:
        conn.execute(
            """
            INSERT INTO mine_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (key, value, time.time()),
        )
        conn.commit()
    finally:
        conn.close()


def _mine_record_visitor(user: dict, zone: str = "3D Mine") -> None:
    uid = int(user.get("id") or 0)
    if uid <= 0:
        return
    now = time.time()
    uname = str(user.get("username") or "").strip().lstrip("@")
    dname = str(user.get("name") or f"Гость {uid % 1000}").strip()[:80]
    sbot = str(user.get("source_bot") or "").strip()[:40]
    try:
        conn = _shop_conn()
        try:
            existing = conn.execute(
                "SELECT visits_count, last_seen FROM mine_visitors WHERE user_id = ?",
                (uid,),
            ).fetchone()
            if existing:
                # Увеличиваем счётчик визитов, если прошло больше 10 минут с последнего касания
                inc = 1 if (now - float(existing["last_seen"] or 0)) > 600 else 0
                conn.execute(
                    """
                    UPDATE mine_visitors
                    SET username = ?, display_name = ?, source_bot = COALESCE(NULLIF(?, ''), source_bot),
                        visits_count = visits_count + ?, last_seen = ?, last_zone = ?
                    WHERE user_id = ?
                    """,
                    (uname, dname, sbot, inc, now, zone[:60], uid),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO mine_visitors
                        (user_id, username, display_name, source_bot, visits_count, first_seen, last_seen, last_zone, notes)
                    VALUES (?, ?, ?, ?, 1, ?, ?, ?, '')
                    """,
                    (uid, uname, dname, sbot, now, now, zone[:60]),
                )
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


@app.get("/api/mine/public-config")
async def mine_public_config() -> dict:
    return {
        "ok": True,
        "app_name": "3D Mine",
        "visitor_collect_mode": _mine_get_setting("visitor_collect_mode", "0") == "1",
        "guest_bot": BOT_USERNAME,
    }


@app.post("/api/mine/lead")
async def mine_create_lead(request: Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        body = {}
    u = _verify_tg_user(request, str(body.get("initData") or ""))
    slot = int(body.get("slot") or 0)
    floor = int(body.get("floor") or 0)
    message = str(body.get("message") or "").strip()[:400]
    contact = str(body.get("contact") or "").strip()[:120]
    if slot <= 0:
        raise HTTPException(status_code=400, detail="Не указан номер торговой ячейки")

    _mine_record_visitor(u, zone=f"Ячейка #{slot}")
    lead_id = f"lead_{secrets.token_hex(5)}"
    now = time.time()
    conn = _shop_conn()
    try:
        conn.execute(
            """
            INSERT INTO mine_leads
                (id, user_id, username, display_name, slot, floor, message, contact, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)
            """,
            (
                lead_id,
                int(u["id"]),
                str(u.get("username") or ""),
                str(u.get("name") or "Гость"),
                slot,
                floor,
                message,
                contact,
                now,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    uname_tag = f" (@{u['username']})" if u.get("username") else ""
    note_line = f"\n💬 {message}" if message else ""
    contact_line = f"\n📞 Контакт: {contact}" if contact else ""
    await _tg_api_call(
        "sendMessage",
        {
            "chat_id": _get_allowed_owner_id(),
            "text": (
                f"📋 Новая заявка в CRM · 3D Mine!\n"
                f"🏪 Свободная ячейка: #{slot} (этаж {floor:+d})\n"
                f"👤 {u['name']}{uname_tag} [ID: {u['id']}]"
                f"{contact_line}{note_line}"
            ),
        },
    )
    return {"ok": True, "lead_id": lead_id, "slot": slot, "floor": floor}


@app.get("/api/mine/crm")
async def mine_crm_dashboard(request: Request) -> dict:
    _verify_tg_owner(request)
    _prune_room_state()
    visitor_mode = _mine_get_setting("visitor_collect_mode", "0") == "1"
    online_ids = {
        int(p.get("user_id") or 0)
        for p in _ROOM_PLAYERS.values()
        if p.get("role") != "owner"
    }
    day_cutoff = time.time() - 86400

    conn = _shop_conn()
    try:
        total_visitors = int(
            conn.execute("SELECT COUNT(*) AS c FROM mine_visitors").fetchone()["c"]
        )
        today_visitors = int(
            conn.execute(
                "SELECT COUNT(*) AS c FROM mine_visitors WHERE last_seen >= ?",
                (day_cutoff,),
            ).fetchone()["c"]
        )
        new_leads = int(
            conn.execute(
                "SELECT COUNT(*) AS c FROM mine_leads WHERE status = 'new'"
            ).fetchone()["c"]
        )
        total_leads = int(
            conn.execute("SELECT COUNT(*) AS c FROM mine_leads").fetchone()["c"]
        )
        claimed_pavilions = int(
            conn.execute(
                "SELECT COUNT(*) AS c FROM shop_pavilions WHERE owner_id > 0"
            ).fetchone()["c"]
        )
        visitor_rows = conn.execute(
            """
            SELECT user_id, username, display_name, source_bot, visits_count,
                   first_seen, last_seen, last_zone, notes
            FROM mine_visitors
            ORDER BY last_seen DESC
            LIMIT 60
            """
        ).fetchall()
        lead_rows = conn.execute(
            """
            SELECT id, user_id, username, display_name, slot, floor, message, contact, status, created_at
            FROM mine_leads
            ORDER BY created_at DESC
            LIMIT 60
            """
        ).fetchall()
    finally:
        conn.close()

    visitors = [
        {
            "user_id": r["user_id"],
            "username": r["username"] or "",
            "display_name": r["display_name"] or "Гость",
            "source_bot": r["source_bot"] or "",
            "visits_count": int(r["visits_count"] or 1),
            "first_seen": float(r["first_seen"] or 0),
            "last_seen": float(r["last_seen"] or 0),
            "last_zone": r["last_zone"] or "3D Mine",
            "online": int(r["user_id"]) in online_ids,
        }
        for r in visitor_rows
    ]
    leads = [
        {
            "id": r["id"],
            "user_id": r["user_id"],
            "username": r["username"] or "",
            "display_name": r["display_name"] or "Гость",
            "slot": int(r["slot"] or 0),
            "floor": int(r["floor"] or 0),
            "message": r["message"] or "",
            "contact": r["contact"] or "",
            "status": r["status"] or "new",
            "created_at": float(r["created_at"] or 0),
        }
        for r in lead_rows
    ]
    return {
        "ok": True,
        "app_name": "3D Mine",
        "visitor_collect_mode": visitor_mode,
        "guest_bot": BOT_USERNAME,
        "stats": {
            "total_visitors": total_visitors,
            "today_visitors": today_visitors,
            "online_guests": len(online_ids),
            "new_leads": new_leads,
            "total_leads": total_leads,
            "claimed_pavilions": claimed_pavilions,
        },
        "visitors": visitors,
        "leads": leads,
    }


@app.post("/api/mine/crm/settings")
async def mine_crm_update_settings(request: Request) -> dict:
    _verify_tg_owner(request)
    try:
        body = await request.json()
    except Exception:
        body = {}
    if "visitor_collect_mode" in body:
        enabled = bool(body["visitor_collect_mode"])
        _mine_set_setting("visitor_collect_mode", "1" if enabled else "0")
    return {
        "ok": True,
        "visitor_collect_mode": _mine_get_setting("visitor_collect_mode", "0") == "1",
    }


@app.post("/api/mine/crm/lead/{lead_id}")
async def mine_crm_update_lead(request: Request, lead_id: str) -> dict:
    _verify_tg_owner(request)
    try:
        body = await request.json()
    except Exception:
        body = {}
    status = str(body.get("status") or "").strip().lower()
    if status not in ("new", "contacted", "approved", "closed"):
        raise HTTPException(status_code=400, detail="Некорректный статус заявки")
    conn = _shop_conn()
    try:
        cur = conn.execute(
            "UPDATE mine_leads SET status = ? WHERE id = ?",
            (status, lead_id),
        )
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Заявка не найдена")
    finally:
        conn.close()
    return {"ok": True, "lead_id": lead_id, "status": status}




@app.get("/api/mine/whoami")
async def mine_whoami(request: Request) -> dict:
    """Server-side role check so frontend never hardcodes owner IDs or usernames."""
    hdr = (request.headers.get("x-tg-init-data") or "").strip()
    if not hdr:
        return {"ok": True, "authenticated": False, "is_owner": False, "guest_bot": BOT_USERNAME}
    try:
        u = _verify_tg_user(request)
        return {
            "ok": True,
            "authenticated": True,
            "is_owner": bool(u["is_owner"]),
            "id": u["id"],
            "name": u["name"],
            "guest_bot": BOT_USERNAME,
        }
    except HTTPException:
        return {"ok": True, "authenticated": False, "is_owner": False, "guest_bot": BOT_USERNAME}


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        target = (FRONTEND_DIST / full_path).resolve() if full_path else (FRONTEND_DIST / "3dmine.html")
        if target != FRONTEND_DIST and FRONTEND_DIST not in target.parents:
            raise HTTPException(status_code=403, detail="Forbidden")
        if target.is_dir():
            idx = target / "index.html"
            chosen = idx if idx.is_file() else (FRONTEND_DIST / "3dmine.html")
        elif full_path and target.is_file():
            chosen = target
        else:
            chosen = FRONTEND_DIST / "3dmine.html"
        headers = {}
        if chosen.suffix.lower() in (".html", ".json") or chosen.name == "brain3d.js":
            headers = {
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
                "Expires": "0",
            }
        return FileResponse(str(chosen), headers=headers)
