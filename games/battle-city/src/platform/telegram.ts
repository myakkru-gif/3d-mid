interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
  initDataUnsafe?: {
    user?: {
      first_name?: string;
      username?: string;
    };
  };
  CloudStorage?: {
    getItem: (key: string, cb: (err: string | null, value?: string) => void) => void;
    setItem: (key: string, value: string, cb?: (err: string | null, ok?: boolean) => void) => void;
  };
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

const HIGH_SCORE_KEY = 'battle_city_high_score';

export function initTelegramApp(): { isTelegram: boolean; playerName: string } {
  const tg = window.Telegram?.WebApp;
  if (!tg) {
    return { isTelegram: false, playerName: 'Commander' };
  }
  try {
    tg.ready();
    tg.expand();
  } catch {
    // Ignore when running outside Telegram container
  }
  const user = tg.initDataUnsafe?.user;
  return {
    isTelegram: Boolean(tg.initDataUnsafe),
    playerName: user?.first_name || user?.username || 'Commander',
  };
}

export function loadHighScore(): Promise<number> {
  return new Promise((resolve) => {
    const localVal = Number(localStorage.getItem(HIGH_SCORE_KEY) || '0') || 0;
    const cloud = window.Telegram?.WebApp?.CloudStorage;
    if (!cloud) {
      resolve(localVal);
      return;
    }
    try {
      cloud.getItem(HIGH_SCORE_KEY, (err, value) => {
        if (err || !value) {
          resolve(localVal);
          return;
        }
        const parsed = Number(value) || 0;
        resolve(Math.max(localVal, parsed));
      });
    } catch {
      resolve(localVal);
    }
  });
}

export function saveHighScore(score: number): void {
  const current = Number(localStorage.getItem(HIGH_SCORE_KEY) || '0') || 0;
  if (score <= current) return;
  localStorage.setItem(HIGH_SCORE_KEY, String(score));
  try {
    window.Telegram?.WebApp?.CloudStorage?.setItem(HIGH_SCORE_KEY, String(score));
  } catch {
    // Fallback to localStorage only
  }
}
