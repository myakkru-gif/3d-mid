#!/usr/bin/env python3
"""@KOTEHOKbot — Гостевой вход и Admin-пульт для 3D Mine."""

from __future__ import annotations

import json
import os
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BOT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BOT_DIR.parent


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    # Load root .env first, then bot/.env if present (bot/.env overrides)
    for env_path in (PROJECT_ROOT / ".env", BOT_DIR / ".env"):
        if not env_path.exists():
            continue
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


ENV = load_env()


def cfg(key: str, default: str = "") -> str:
    return (os.getenv(key, "").strip() or ENV.get(key, "").strip() or default)


BOT_TOKEN = cfg("BOT_TOKEN") or cfg("TELEGRAM_BOT_TOKEN")
BOT_USERNAME = cfg("BOT_USERNAME", "KOTEHOKbot").lstrip("@")
OWNER_CHAT_ID = int(cfg("OWNER_CHAT_ID", "0") or "0")

MINIAPP_DIR = Path(cfg("MINIAPP_DIR", str(PROJECT_ROOT))).resolve()
MINIAPP_URL_FILE = MINIAPP_DIR / ".miniapp_url"
FRONTEND_DIR = MINIAPP_DIR / "frontend"
if (FRONTEND_DIR / "dist" / "3dmine.html").exists():
    FRONTEND_DIR = FRONTEND_DIR / "dist"
MINE_HTML_FILE = FRONTEND_DIR / "3dmine.html"
COVER_FILE = FRONTEND_DIR / "inner-world" / "guest_invite_cover.jpg"
SHOP_DB_FILE = Path(cfg("SHOP_DB_PATH", str(MINIAPP_DIR / "shop_data" / "shop.db")))

if not BOT_TOKEN:
    raise SystemExit("BOT_TOKEN is missing. Copy .env.example to .env and set BOT_TOKEN.")


def log(msg: str) -> None:
    ts = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"[{ts}] {msg}", flush=True)


def get_base_url() -> str:
    env_url = cfg("MINIAPP_URL")
    if env_url:
        return env_url.rstrip("/")
    if MINIAPP_URL_FILE.exists():
        return MINIAPP_URL_FILE.read_text(encoding="utf-8").strip().rstrip("/")
    return ""


def build_webapp_url(params: str) -> str:
    base = get_base_url()
    if not base:
        return ""
    ver = int(MINE_HTML_FILE.stat().st_mtime) if MINE_HTML_FILE.exists() else int(time.time())
    return f"{base}/3dmine.html?{params}&v={ver}"


def tg_call(method: str, payload: dict | None = None, timeout: int = 35) -> dict:
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/{method}"
    data = json.dumps(payload or {}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        log(f"tg_call({method}) error: {e}")
        return {}


def tg_send_photo(chat_id: int, photo_path: Path, caption: str, reply_markup: dict) -> bool:
    if not photo_path.is_file():
        return False
    boundary = f"----Kotenok3DMine{int(time.time() * 1000)}"
    parts: list[bytes] = []

    def add_field(name: str, val: str) -> None:
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{val}\r\n".encode("utf-8")
        )

    add_field("chat_id", str(chat_id))
    add_field("caption", caption)
    add_field("parse_mode", "HTML")
    add_field("reply_markup", json.dumps(reply_markup, ensure_ascii=False))

    img_bytes = photo_path.read_bytes()
    parts.append(
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="photo"; filename="{photo_path.name}"\r\n'
        f"Content-Type: image/jpeg\r\n\r\n".encode("utf-8")
        + img_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)

    url = f"https://api.telegram.org/bot{BOT_TOKEN}/sendPhoto"
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            return bool(res.get("ok"))
    except Exception as e:
        log(f"tg_send_photo error: {e}")
        return False


def get_crm_quick_stats() -> tuple[bool, int, int]:
    if not SHOP_DB_FILE.exists():
        return False, 0, 0
    try:
        conn = sqlite3.connect(str(SHOP_DB_FILE), timeout=5.0)
        try:
            row = conn.execute(
                "SELECT value FROM mine_settings WHERE key = 'visitor_collect_mode'"
            ).fetchone()
            vmode = bool(row and str(row[0]) == "1")
            visitors = int(conn.execute("SELECT COUNT(*) FROM mine_visitors").fetchone()[0])
            leads = int(
                conn.execute("SELECT COUNT(*) FROM mine_leads WHERE status = 'new'").fetchone()[0]
            )
            return vmode, visitors, leads
        finally:
            conn.close()
    except Exception:
        return False, 0, 0


def set_visitor_collect_mode(enabled: bool) -> None:
    SHOP_DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(SHOP_DB_FILE), timeout=5.0)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS mine_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO mine_settings (key, value, updated_at)
            VALUES ('visitor_collect_mode', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            ("1" if enabled else "0", time.time()),
        )
        conn.commit()
    finally:
        conn.close()


def send_guest_menu(chat_id: int, first_name: str = "") -> None:
    guest_url = build_webapp_url("guest=1&app=3dmine")
    if not guest_url:
        tg_call(
            "sendMessage",
            {
                "chat_id": chat_id,
                "text": "⛏️ <b>3D Mine</b> сейчас перезапускается — попробуй заглянуть через минуту.",
                "parse_mode": "HTML",
            },
        )
        return

    hi = f"Привет, <b>{first_name}</b>! 👋\n\n" if first_name else "Привет! 👋\n\n"
    caption = (
        f"{hi}"
        f"Добро пожаловать в <b>⛏️ 3D Mine</b> — живое 3D-пространство прямо в Telegram.\n\n"
        f"🏛️ <b>Торговый бульвар</b> — витрины и свободные ячейки под свой 3D-магазин\n"
        f"🕹️ <b>Аркадный зал</b> — Battle City 2P, Морской бой, Pac-Man, Слоты и Рулетка\n"
        f"💬 <b>Живые прогулки и чат</b> в реальном времени\n\n"
        f"Жми кнопку ниже, чтобы войти:"
    )
    markup = {
        "inline_keyboard": [
            [{"text": "⛏️ Войти в 3D Mine", "web_app": {"url": guest_url}}],
        ]
    }
    if not tg_send_photo(chat_id, COVER_FILE, caption, markup):
        tg_call(
            "sendMessage",
            {
                "chat_id": chat_id,
                "text": caption,
                "parse_mode": "HTML",
                "reply_markup": markup,
            },
        )


def send_owner_menu(chat_id: int) -> None:
    pub_url = build_webapp_url("app=3dmine")
    crm_url = build_webapp_url("app=3dmine&open=admin")
    guest_preview_url = build_webapp_url("guest=1&app=3dmine")
    vmode, visitors, new_leads = get_crm_quick_stats()

    mode_badge = "🟢 ВКЛ (свободный вход)" if vmode else "⚪ ВЫКЛ (по стуку)"
    text = (
        f"👑 <b>Панель управления · 3D Mine (@{BOT_USERNAME})</b>\n\n"
        f"📡 Сбор посетителей: <b>{mode_badge}</b>\n"
        f"👥 Посетителей в CRM: <b>{visitors}</b> · 🆕 Новых заявок: <b>{new_leads}</b>\n\n"
        f"<i>Изолированный публичный мир 3D Mine (Торговый бульвар + Аркады + CRM).</i>"
    )
    rows: list[list[dict]] = []
    if pub_url:
        rows.append([{"text": "⛏️ Войти в 3D Mine (Рынок + Аркады)", "web_app": {"url": pub_url}}])
    if crm_url:
        rows.append([{"text": "👑 Admin · CRM", "web_app": {"url": crm_url}}])
    rows.append(
        [
            {
                "text": "🔴 Выкл. сбор посетителей" if vmode else "🟢 Вкл. сбор посетителей",
                "callback_data": "mine:toggle_vmode",
            }
        ]
    )
    if guest_preview_url:
        rows.append(
            [{"text": "👁️ Предпросмотр гостевого входа", "web_app": {"url": guest_preview_url}}]
        )
    tg_call(
        "sendMessage",
        {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "reply_markup": {"inline_keyboard": rows},
        },
    )


def main() -> None:
    me = tg_call("getMe")
    uname = (me.get("result") or {}).get("username", BOT_USERNAME)
    log(f"Started @{uname} (3D Mine guest & admin bot)")
    tg_call(
        "setMyCommands",
        {
            "commands": [
                {"command": "start", "description": "⛏️ Войти в 3D Mine"},
                {"command": "admin", "description": "👑 Admin CRM (только владелец)"},
            ]
        },
    )

    offset = 0
    while True:
        res = tg_call("getUpdates", {"offset": offset, "timeout": 30}, timeout=40)
        updates = res.get("result") or []
        if not updates:
            if not res.get("ok"):
                time.sleep(3)
            continue

        for upd in updates:
            offset = max(offset, int(upd.get("update_id", 0)) + 1)
            msg = upd.get("message")
            if msg:
                chat_id = int((msg.get("chat") or {}).get("id") or 0)
                user = msg.get("from") or {}
                uid = int(user.get("id") or 0)
                first_name = str(user.get("first_name") or "").strip()
                if chat_id <= 0:
                    continue
                if OWNER_CHAT_ID > 0 and uid == OWNER_CHAT_ID:
                    send_owner_menu(chat_id)
                else:
                    send_guest_menu(chat_id, first_name)
                continue

            cq = upd.get("callback_query")
            if cq:
                cq_id = cq.get("id", "")
                data = str(cq.get("data") or "")
                uid = int((cq.get("from") or {}).get("id") or 0)
                chat_id = int(((cq.get("message") or {}).get("chat") or {}).get("id") or 0)
                if OWNER_CHAT_ID <= 0 or uid != OWNER_CHAT_ID:
                    tg_call("answerCallbackQuery", {"callback_query_id": cq_id, "text": "Только для Admin"})
                    continue
                if data == "mine:toggle_vmode":
                    cur, _, _ = get_crm_quick_stats()
                    set_visitor_collect_mode(not cur)
                    tg_call(
                        "answerCallbackQuery",
                        {
                            "callback_query_id": cq_id,
                            "text": "🟢 Режим сбора посетителей ВКЛ" if not cur else "⚪ Режим сбора ВЫКЛ",
                        },
                    )
                    if chat_id > 0:
                        send_owner_menu(chat_id)
                else:
                    tg_call("answerCallbackQuery", {"callback_query_id": cq_id})


if __name__ == "__main__":
    main()
