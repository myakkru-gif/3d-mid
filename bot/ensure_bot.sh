#!/usr/bin/env bash
# Проверяет и запускает Telegram-бота 3D Mine (@KOTEHOKbot)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENTRY="$DIR/bot.py"
LOG_FILE="$DIR/bot.log"
RELOAD_FLAG="$DIR/reload.flag"

if [ -f "$RELOAD_FLAG" ]; then
    rm -f "$RELOAD_FLAG"
    pkill -f "$ENTRY" 2>/dev/null || true
    sleep 1
fi

if ! pgrep -f "python3 $ENTRY" > /dev/null 2>&1; then
    cd "$DIR"
    setsid nohup python3 "$ENTRY" </dev/null >> "$LOG_FILE" 2>&1 &
    sleep 2
fi
