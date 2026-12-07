#!/usr/bin/env bash
# Быстрый локальный запуск бэкенда 3D Mine и Telegram-бота
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -f ".env" ]; then
    echo "Ошибка: не найден файл .env. Скопируй .env.example -> .env и заполни BOT_TOKEN и OWNER_CHAT_ID."
    exit 1
fi

set -a
# shellcheck disable=SC1091
source ".env"
set +a

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8765}"
PYTHON_BIN="${ROOT_DIR}/.venv/bin/python"
if [ ! -x "$PYTHON_BIN" ]; then
    PYTHON_BIN="python3"
fi

echo "Запуск бэкенда 3D Mine на http://${HOST}:${PORT} ..."
"$PYTHON_BIN" -m uvicorn main:app --app-dir "${ROOT_DIR}/backend" --host "$HOST" --port "$PORT" &
UVICORN_PID=$!

cleanup() {
    kill "$UVICORN_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Запуск Telegram-бота @${BOT_USERNAME:-KOTEHOKbot} ..."
"$PYTHON_BIN" "${ROOT_DIR}/bot/bot.py"
