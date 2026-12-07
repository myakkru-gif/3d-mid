# ⛏️ 3D Mine — Telegram Mini App & Bot (`@KOTEHOKbot`)

Интерактивное 3D-пространство в Telegram Mini App на Three.js + FastAPI + Telegram Bot:

- **🏛️ Торговый бульвар 3D** — павильоны, этажи (`-10..+10`), карточки товаров, загрузка фото, авто-модерация и AI-помощник для описаний (опционально через Groq API).
- **🕹️ Аркадный зал** — Battle City 2P (онлайн-кооп на WebSocket с дельта-снимками 30 Гц, мгновенным вводом 2P и 60 FPS интерполяцией), Морской бой (1980), Морской бой 10×10, Pac-Man (1980), Слоты 777 и Рулетка VIP.
- **💬 Живой мультиплеер** — прогулки по 3D-миру в реальном времени (WebSocket + HTTP-sync), пузыри чата над головой и короткие голосовые сообщения в RAM.
- **👑 Admin CRM & Гостевой вход (`@KOTEHOKbot`)** — два режима доступа (свободный вход со сбором посетителей в CRM или вход «по стуку» с подтверждением владельца) и заявки на торговые ячейки.

## Структура проекта

```text
3d-mid/
├── backend/
│   ├── main.py          # FastAPI: мультиплеер, 3D-маркет, Battle City WS relay, CRM, раздача статики
│   └── providers.py     # Провайдеры потокового радио/музыки
├── bot/
│   ├── bot.py           # Telegram-бот (@KOTEHOKbot): гостевой вход и панель администратора
│   └── ensure_bot.sh    # Watchdog-скрипт для поддержания бота в фоне
├── frontend/
│   ├── 3dmine.html      # Точка входа 3D Mine Mini App (продублирована в index.html)
│   ├── inner-world/     # 3D-движок (brain3d.js), Three.js и обложка входа
│   ├── battle-city/     # Battle City 2P (готовый production-билд)
│   ├── battleship/      # Морской бой 10×10
│   ├── pacman/          # Pac-Man (1980)
│   ├── roulette/        # Рулетка VIP
│   ├── sea-battle/      # Морской бой (1980)
│   └── slots/           # Слоты 777
├── games/
│   └── battle-city/     # Исходники Battle City 2P (React + TypeScript + Vite + Vitest)
├── .env.example         # Шаблон переменных окружения
├── requirements.txt     # Зависимости Python
└── start.sh             # Скрипт локального запуска бэкенда и бота
```

## Быстрый старт

1. **Установи зависимости:**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```

2. **Настрой окружение:**
   ```bash
   cp .env.example .env
   ```
   Заполни в `.env`:
   - `BOT_TOKEN` — токен бота из `@BotFather`
   - `OWNER_CHAT_ID` — твой числовой Telegram ID (для доступа к Admin CRM)
   - `MINIAPP_URL` — публичный HTTPS-адрес сервера (например, через Nginx/Caddy или Cloudflare Tunnel), который Telegram откроет как WebApp

3. **Запусти сервер и бота:**
   ```bash
   ./start.sh
   ```
   Или по отдельности:
   ```bash
   # Бэкенд (порт 8765)
   uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8765

   # Telegram-бот
   python3 bot/bot.py
   ```

## Пересборка Battle City 2P из исходников

```bash
cd games/battle-city
npm ci
npm test
npm run build
cp -r dist/* ../../frontend/battle-city/
```

## Безопасность

- Все токены, ID владельца и ключи API читаются только из `.env` / переменных окружения.
- Файлы `.env`, локальная SQLite-база (`shop_data/`), загруженные фото, логи и `.miniapp_url` исключены из Git через `.gitignore`.
- Проверка прав администратора выполняется на сервере через HMAC-SHA256 подпись Telegram `initData` (`/api/mine/whoami` и защищённые эндпоинты).
