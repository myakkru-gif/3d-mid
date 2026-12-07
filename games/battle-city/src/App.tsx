import { useEffect, useRef, useState } from 'react';
import { retroAudio } from './audio/sfx';
import { type ActiveBuffs, SidePanel } from './components/SidePanel';
import { TankPreview } from './components/TankPreview';
import { TouchControls } from './components/TouchControls';
import { ABILITY_CONFIG, TANK_CLASSES } from './core/balance';
import {
  applyNetPacket,
  CoopHostEncoder,
  type CoopNetPacket,
  CoopSmoother,
} from './core/coopNet';
import { createGameState, stepGame } from './core/engine';
import { LEVELS } from './core/levels';
import type {
  AbilityCooldowns,
  AbilityId,
  AllyTactic,
  Direction,
  GameEvent,
  GameMode,
  GameState,
  GameStatus,
  PlayerInput,
  TankClassId,
} from './core/types';
import { initTelegramApp, loadHighScore, saveHighScore } from './platform/telegram';
import { ArenaRenderer, CANVAS_PX } from './render/canvasRenderer';

const FIXED_DT = 1 / 60;
const WS_PING_MS = 10_000;
const WS_BACKPRESSURE_BYTES = 65_536;

type NetRole = 'host' | 'guest';

interface HudSnapshot {
  mode: GameMode;
  allyTactic: AllyTactic;
  allyCallout: string;
  score: number;
  lives: number;
  p2Lives: number;
  eagleHp: number;
  eagleMaxHp: number;
  playerHp: number;
  playerMaxHp: number;
  p2Hp: number;
  p2MaxHp: number;
  cooldowns: AbilityCooldowns;
  buffs: ActiveBuffs;
  enemiesRemaining: number;
  enemyQueueFlags: boolean[];
  levelIndex: number;
  levelName: string;
  status: GameStatus;
}

const DEFAULT_HUD: HudSnapshot = {
  mode: 'aelita',
  allyTactic: 'defend',
  allyCallout: '',
  score: 0,
  lives: 3,
  p2Lives: 3,
  eagleHp: 100,
  eagleMaxHp: 100,
  playerHp: 80,
  playerMaxHp: 80,
  p2Hp: 60,
  p2MaxHp: 60,
  cooldowns: { smoke: 0, wall: 0, ap: 0 },
  buffs: {
    shieldTimer: 0,
    eagleArmorTimer: 0,
    smokeTimer: 0,
    wallTimer: 0,
    apLoaded: false,
    stars: 0,
  },
  enemiesRemaining: 0,
  enemyQueueFlags: [],
  levelIndex: 0,
  levelName: LEVELS[0].name,
  status: 'playing',
};

function makeHudSnapshot(state: GameState, localSlot: 1 | 2 = 1): HudSnapshot {
  const p1 = state.tanks.find((t) => t.team === 'player' && t.playerSlot !== 2);
  const p2 = state.tanks.find((t) => t.team === 'player' && t.playerSlot === 2);
  const me = localSlot === 2 ? p2 : p1;
  const activeEnemies = state.tanks.filter((t) => t.team === 'enemy');
  const queueFlags = [
    ...activeEnemies.map((e) => e.isBonusCarrier),
    ...state.enemyQueue.map((e) => e.isBonusCarrier),
  ];

  const maxSmoke = state.smokeClouds.reduce((acc, s) => Math.max(acc, s.ttl), 0);
  const maxWall = me
    ? state.tempWalls
        .filter((w) => w.ownerId === me.id)
        .reduce((acc, w) => Math.max(acc, w.ttl), 0)
    : 0;

  return {
    mode: state.mode,
    allyTactic: state.allyTactic,
    allyCallout: state.allyCallout,
    score: state.score,
    lives: state.playerLives,
    p2Lives: state.p2Lives,
    eagleHp: state.eagleHp,
    eagleMaxHp: state.eagleMaxHp,
    playerHp: p1 ? Math.max(0, p1.hp) : 0,
    playerMaxHp: p1 ? p1.maxHp : TANK_CLASSES[state.selectedClass].maxHp,
    p2Hp: p2 ? Math.max(0, p2.hp) : 0,
    p2MaxHp: p2 ? p2.maxHp : TANK_CLASSES[state.p2Class ?? 'light'].maxHp,
    cooldowns: me ? { ...me.cooldowns } : { smoke: 0, wall: 0, ap: 0 },
    buffs: {
      shieldTimer: me?.shieldTimer ?? 0,
      eagleArmorTimer: state.eagleArmorTimer,
      smokeTimer: maxSmoke,
      wallTimer: maxWall,
      apLoaded: me?.apLoaded ?? false,
      stars: me?.stars ?? 0,
    },
    enemiesRemaining: queueFlags.length,
    enemyQueueFlags: queueFlags,
    levelIndex: state.levelIndex,
    levelName: state.levelName,
    status: state.status,
  };
}

function getInitialUrlParams(): {
  mode: GameMode;
  role: NetRole;
  guestToken: string;
  name: string;
} {
  if (typeof window === 'undefined') {
    return { mode: 'aelita', role: 'host', guestToken: '', name: '' };
  }
  const sp = new URLSearchParams(window.location.search);
  const m = sp.get('mode');
  const mode: GameMode = m === 'solo' || m === 'coop' || m === 'aelita' ? m : 'aelita';
  const role: NetRole = sp.get('role') === 'guest' ? 'guest' : 'host';
  const guestToken = sp.get('guest_token') || '';
  const name = sp.get('name') || '';
  return { mode, role, guestToken, name };
}

export function App() {
  const initParams = getInitialUrlParams();
  const [screen, setScreen] = useState<'menu' | 'play'>('menu');
  const [gameMode, setGameMode] = useState<GameMode>(initParams.mode);
  const [netRole, setNetRole] = useState<NetRole>(initParams.role);
  const [allyTactic, setAllyTactic] = useState<AllyTactic>('defend');
  const [selectedClass, setSelectedClass] = useState<TankClassId>('medium');
  const [startLevel, setStartLevel] = useState(0);
  const [hud, setHud] = useState<HudSnapshot>(DEFAULT_HUD);
  const [highScore, setHighScore] = useState(0);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showTouchPad, setShowTouchPad] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 760 || 'ontouchstart' in window : false,
  );
  const [playerName, setPlayerName] = useState(initParams.name || 'Commander');
  const [coopPeerName, setCoopPeerName] = useState('');
  const [coopPeerOnline, setCoopPeerOnline] = useState(false);
  const [authRev, setAuthRev] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<GameState | null>(null);
  const rendererRef = useRef<ArenaRenderer>(new ArenaRenderer());

  const initDataRef = useRef<string>('');
  const guestTokenRef = useRef<string>(initParams.guestToken);
  const wsRef = useRef<WebSocket | null>(null);
  const coopPeerOnlineRef = useRef(false);
  const hostEncoderRef = useRef<CoopHostEncoder>(new CoopHostEncoder());
  const smootherRef = useRef<CoopSmoother>(new CoopSmoother());
  const forceFullSendRef = useRef(true);
  const pendingNetEventsRef = useRef<GameEvent[]>([]);
  const hostSendTicksRef = useRef(0);
  const flushHostSnapshotRef = useRef<(forceFull?: boolean) => void>(() => {});
  const sendGuestInputRef = useRef<() => void>(() => {});
  const remoteP2InputRef = useRef<PlayerInput>({
    moveDir: null,
    fire: false,
    useSmoke: false,
    useWall: false,
    useAp: false,
  });
  const lastGuestSeqRef = useRef(-1);

  const pressedDirsRef = useRef<Direction[]>([]);
  const touchDirRef = useRef<Direction | null>(null);
  const fireHeldRef = useRef(false);
  const pendingAbilityRef = useRef<{ smoke: boolean; wall: boolean; ap: boolean }>({
    smoke: false,
    wall: false,
    ap: false,
  });
  const pausedRef = useRef(false);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const tgInfo = initTelegramApp();
    if (!initParams.name && tgInfo.playerName) {
      setPlayerName(tgInfo.playerName);
    }
    const tgInitData = (window as unknown as { Telegram?: { WebApp?: { initData?: string } } })
      .Telegram?.WebApp?.initData;
    if (tgInitData) {
      initDataRef.current = tgInitData;
    }
    void loadHighScore().then(setHighScore);

    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'bc_config') {
        let authChanged = false;
        if (typeof data.initData === 'string' && data.initData && initDataRef.current !== data.initData) {
          initDataRef.current = data.initData;
          authChanged = true;
        }
        if (
          typeof data.guestToken === 'string' &&
          data.guestToken &&
          guestTokenRef.current !== data.guestToken
        ) {
          guestTokenRef.current = data.guestToken;
          authChanged = true;
        }
        if (authChanged) {
          setAuthRev((r) => r + 1);
        }
        if (data.role === 'host' || data.role === 'guest') {
          setNetRole(data.role);
        }
        if (typeof data.playerName === 'string' && data.playerName) {
          setPlayerName(data.playerName);
        }
        if (data.mode === 'aelita' || data.mode === 'coop' || data.mode === 'solo') {
          setGameMode(data.mode);
          if (data.restartToMenu) {
            setScreen('menu');
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Notify parent 3D scene about game state so Aelita can walk over to the arcade cabinet
  useEffect(() => {
    try {
      window.parent?.postMessage(
        { type: 'bc_status', playing: screen === 'play', mode: gameMode },
        '*',
      );
    } catch {
      // ignore cross-origin issues
    }
  }, [screen, gameMode]);

  const isGuestCoop = gameMode === 'coop' && netRole === 'guest';

  const startBattle = (
    levelIndex = startLevel,
    carryScore = 0,
    carryLives = 3,
    carryP2Lives = 3,
    overrideMode?: GameMode,
  ) => {
    const activeMode = overrideMode ?? gameMode;
    retroAudio.unlock();
    rendererRef.current = new ArenaRenderer();
    smootherRef.current.reset();
    hostEncoderRef.current.reset();
    pendingNetEventsRef.current = [];
    hostSendTicksRef.current = 0;
    forceFullSendRef.current = true;
    lastGuestSeqRef.current = -1;

    if (activeMode === 'coop' && netRole === 'guest') {
      stateRef.current = null;
      coopPeerOnlineRef.current = false;
      setCoopPeerOnline(false);
      setPaused(false);
      setScreen('play');
      return;
    }

    const initial = createGameState(
      levelIndex,
      selectedClass,
      carryScore,
      carryLives,
      activeMode,
      allyTactic,
      carryP2Lives,
    );
    stateRef.current = initial;
    setHud(makeHudSnapshot(initial, 1));
    setPaused(false);
    setScreen('play');
    if (activeMode === 'coop' && netRole === 'host') {
      flushHostSnapshotRef.current(true);
    }
  };

  const toggleAllyTactic = () => {
    const next: AllyTactic = allyTactic === 'defend' ? 'attack' : 'defend';
    setAllyTactic(next);
    if (stateRef.current && stateRef.current.mode === 'aelita') {
      stateRef.current.allyTactic = next;
      stateRef.current.allyCallout =
        next === 'defend' ? 'Держу оборону у базы!' : 'Перехожу в атаку!';
      stateRef.current.allyCalloutTimer = 2.6;
      setHud(makeHudSnapshot(stateRef.current, 1));
    }
  };

  const triggerAbility = (id: AbilityId) => {
    retroAudio.unlock();
    if (id === 'smoke') pendingAbilityRef.current.smoke = true;
    if (id === 'wall') pendingAbilityRef.current.wall = true;
    if (id === 'ap') pendingAbilityRef.current.ap = true;
    if (isGuestCoop) {
      sendGuestInputRef.current();
    }
  };

  // Keyboard bindings
  useEffect(() => {
    if (screen !== 'play') return;

    const mapKeyToDir = (code: string): Direction | null => {
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          return 'up';
        case 'KeyS':
        case 'ArrowDown':
          return 'down';
        case 'KeyA':
        case 'ArrowLeft':
          return 'left';
        case 'KeyD':
        case 'ArrowRight':
          return 'right';
        default:
          return null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      retroAudio.unlock();
      const dir = mapKeyToDir(e.code);
      if (dir) {
        e.preventDefault();
        if (!pressedDirsRef.current.includes(dir)) {
          pressedDirsRef.current.push(dir);
          if (isGuestCoop) sendGuestInputRef.current();
        }
        return;
      }

      if (e.code === 'Space' || e.code === 'KeyJ') {
        e.preventDefault();
        if (!fireHeldRef.current) {
          fireHeldRef.current = true;
          if (isGuestCoop) sendGuestInputRef.current();
        }
      } else if (e.code === 'Digit1' || e.code === 'KeyQ') {
        pendingAbilityRef.current.smoke = true;
        if (isGuestCoop) sendGuestInputRef.current();
      } else if (e.code === 'Digit2' || e.code === 'KeyE') {
        pendingAbilityRef.current.wall = true;
        if (isGuestCoop) sendGuestInputRef.current();
      } else if (e.code === 'Digit3' || e.code === 'KeyR') {
        pendingAbilityRef.current.ap = true;
        if (isGuestCoop) sendGuestInputRef.current();
      } else if (e.code === 'KeyT' && gameMode === 'aelita') {
        setAllyTactic((prev) => {
          const next: AllyTactic = prev === 'defend' ? 'attack' : 'defend';
          if (stateRef.current) {
            stateRef.current.allyTactic = next;
            stateRef.current.allyCallout =
              next === 'defend' ? 'Держу оборону у базы!' : 'Перехожу в атаку!';
            stateRef.current.allyCalloutTimer = 2.6;
          }
          return next;
        });
      } else if ((e.code === 'KeyP' || e.code === 'Escape') && !isGuestCoop) {
        setPaused((prev) => !prev);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const dir = mapKeyToDir(e.code);
      if (dir) {
        if (pressedDirsRef.current.includes(dir)) {
          pressedDirsRef.current = pressedDirsRef.current.filter((d) => d !== dir);
          if (isGuestCoop) sendGuestInputRef.current();
        }
        return;
      }
      if (e.code === 'Space' || e.code === 'KeyJ') {
        if (fireHeldRef.current) {
          fireHeldRef.current = false;
          if (isGuestCoop) sendGuestInputRef.current();
        }
      }
    };

    const resetInput = () => {
      const hadInput =
        pressedDirsRef.current.length > 0 || touchDirRef.current !== null || fireHeldRef.current;
      pressedDirsRef.current = [];
      touchDirRef.current = null;
      fireHeldRef.current = false;
      if (isGuestCoop && hadInput) {
        sendGuestInputRef.current();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', resetInput);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', resetInput);
    };
  }, [screen, gameMode, isGuestCoop]);

  // Online Co-op WebSocket relay (Host pushes 30 Hz compact delta frames; Guest pushes instant 2P input)
  useEffect(() => {
    if (screen !== 'play' || gameMode !== 'coop') {
      flushHostSnapshotRef.current = () => {};
      sendGuestInputRef.current = () => {};
      return;
    }

    let cancelled = false;
    let reconnectTimer = 0;
    let pingTimer = 0;
    let reconnectDelay = 600;
    let lastNeedFullAt = 0;

    const setPeerStatus = (online: boolean, name: string) => {
      coopPeerOnlineRef.current = online;
      setCoopPeerOnline((prev) => (prev === online ? prev : online));
      setCoopPeerName((prev) => (prev === name ? prev : name));
    };

    const flushHostSnapshot = (forceFull = false) => {
      const ws = wsRef.current;
      const st = stateRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !st) return;
      if (!forceFull && !coopPeerOnlineRef.current) return;
      if (!forceFull && ws.bufferedAmount > WS_BACKPRESSURE_BYTES) return;
      const doFull = forceFull || forceFullSendRef.current;
      forceFullSendRef.current = false;
      const evs = pendingNetEventsRef.current;
      pendingNetEventsRef.current = [];
      const packet = hostEncoderRef.current.encode(st, evs, doFull);
      try {
        ws.send(JSON.stringify(packet));
      } catch {
        // handled by reconnect on close
      }
    };

    const sendGuestInputNow = () => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const kbDir =
        pressedDirsRef.current.length > 0
          ? pressedDirsRef.current[pressedDirsRef.current.length - 1]
          : null;
      const localInput: PlayerInput = {
        moveDir: touchDirRef.current ?? kbDir,
        fire: fireHeldRef.current,
        useSmoke: pendingAbilityRef.current.smoke,
        useWall: pendingAbilityRef.current.wall,
        useAp: pendingAbilityRef.current.ap,
      };
      pendingAbilityRef.current.smoke = false;
      pendingAbilityRef.current.wall = false;
      pendingAbilityRef.current.ap = false;
      try {
        ws.send(JSON.stringify({ type: 'input', p2_input: localInput }));
      } catch {
        // handled by reconnect on close
      }
    };

    flushHostSnapshotRef.current = flushHostSnapshot;
    sendGuestInputRef.current = sendGuestInputNow;

    const connect = () => {
      if (cancelled) return;
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams();
      qs.set('role', netRole);
      qs.set('name', playerName);
      if (initDataRef.current) qs.set('init_data', initDataRef.current);
      if (guestTokenRef.current) qs.set('guest_token', guestTokenRef.current);

      const ws = new WebSocket(
        `${wsProto}//${window.location.host}/api/inner-world/game/battle-city/ws?${qs.toString()}`,
      );
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        reconnectDelay = 600;
        if (netRole === 'host') {
          forceFullSendRef.current = true;
          if (coopPeerOnlineRef.current) {
            flushHostSnapshot(true);
          }
        } else {
          sendGuestInputNow();
        }
      };

      ws.onmessage = (ev) => {
        if (cancelled) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const mtype = String(msg.type || '');
        if (mtype === 'pong') return;

        if (netRole === 'host') {
          if (mtype === 'welcome' || mtype === 'peer') {
            const p2On = Boolean(msg.p2_online);
            const p2Name = typeof msg.p2_name === 'string' ? msg.p2_name : '';
            setPeerStatus(p2On, p2On ? p2Name : '');
            if (!p2On) {
              remoteP2InputRef.current = {
                moveDir: null,
                fire: false,
                useSmoke: false,
                useWall: false,
                useAp: false,
              };
            } else {
              forceFullSendRef.current = true;
              flushHostSnapshot(true);
            }
          } else if (mtype === 'need_full') {
            forceFullSendRef.current = true;
            flushHostSnapshot(true);
          } else if (mtype === 'input' && msg.p2_input && typeof msg.p2_input === 'object') {
            const inp = msg.p2_input as Partial<PlayerInput>;
            const md = inp.moveDir;
            remoteP2InputRef.current = {
              moveDir: md === 'up' || md === 'down' || md === 'left' || md === 'right' ? md : null,
              fire: Boolean(inp.fire),
              useSmoke: remoteP2InputRef.current.useSmoke || Boolean(inp.useSmoke),
              useWall: remoteP2InputRef.current.useWall || Boolean(inp.useWall),
              useAp: remoteP2InputRef.current.useAp || Boolean(inp.useAp),
            };
          }
          return;
        }

        // Guest (2P) messages
        if (mtype === 'welcome' || mtype === 'peer') {
          const hostOn = Boolean(msg.host_online);
          const hostName = typeof msg.host_name === 'string' ? msg.host_name : '';
          setPeerStatus(hostOn, hostOn ? hostName : '');
          if (hostOn && !stateRef.current && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'need_full' }));
          }
        } else if (mtype === 'host_offline') {
          setPeerStatus(false, '');
          stateRef.current = null;
          smootherRef.current.reset();
        } else if (mtype === 'full' || mtype === 'tick') {
          const pkt = msg as unknown as CoopNetPacket;
          if (typeof pkt.seq === 'number' && pkt.seq === lastGuestSeqRef.current) return;
          const prevStatus = stateRef.current?.status;
          const applied = applyNetPacket(stateRef.current, pkt);
          if (applied.needFull) {
            const nowMs = performance.now();
            if (nowMs - lastNeedFullAt > 500 && ws.readyState === WebSocket.OPEN) {
              lastNeedFullAt = nowMs;
              ws.send(JSON.stringify({ type: 'need_full' }));
            }
            return;
          }
          if (applied.state) {
            if (typeof pkt.seq === 'number') {
              lastGuestSeqRef.current = pkt.seq;
            }
            stateRef.current = applied.state;
            smootherRef.current.ingestSnapshot(applied.state);
            if (!coopPeerOnlineRef.current) {
              coopPeerOnlineRef.current = true;
              setCoopPeerOnline(true);
            }
            if (applied.events.length > 0) {
              retroAudio.playEvents(applied.events);
              rendererRef.current.ingestEvents(applied.events);
            }
            if (prevStatus !== applied.state.status) {
              setHud(makeHudSnapshot(applied.state, 2));
            }
          }
        }
      };

      ws.onclose = (ev) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (cancelled) return;
        // Replaced by a newer tab/session or forbidden auth: don't spin tightly
        if (ev.code === 4001 || ev.code === 4403) return;
        reconnectTimer = window.setTimeout(() => {
          reconnectDelay = Math.min(2000, Math.round(reconnectDelay * 1.5));
          connect();
        }, reconnectDelay);
      };

      ws.onerror = () => {
        // onclose will trigger clean reconnect
      };
    };

    connect();
    pingTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping' }));
        } catch {
          // ignore
        }
      }
    }, WS_PING_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(pingTimer);
      flushHostSnapshotRef.current = () => {};
      sendGuestInputRef.current = () => {};
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        if (netRole === 'host' && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'stop' }));
          } catch {
            // ignore
          }
        }
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [screen, gameMode, netRole, playerName, authRev]);

  // Fixed-timestep simulation loop for silky-smooth motion across any refresh rate
  useEffect(() => {
    if (screen !== 'play') return;

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let hudTimer = 0;

    const frame = (now: number) => {
      const frameDt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      const state = stateRef.current;
      const canvas = canvasRef.current;

      if (state && canvas) {
        if (!isGuestCoop && !pausedRef.current && state.status === 'playing') {
          accumulator += frameDt;
          while (accumulator >= FIXED_DT) {
            const kbDir =
              pressedDirsRef.current.length > 0
                ? pressedDirsRef.current[pressedDirsRef.current.length - 1]
                : null;

            const input: PlayerInput = {
              moveDir: touchDirRef.current ?? kbDir,
              fire: fireHeldRef.current,
              useSmoke: pendingAbilityRef.current.smoke,
              useWall: pendingAbilityRef.current.wall,
              useAp: pendingAbilityRef.current.ap,
            };

            pendingAbilityRef.current.smoke = false;
            pendingAbilityRef.current.wall = false;
            pendingAbilityRef.current.ap = false;

            const p2Input =
              state.mode === 'coop'
                ? {
                    ...remoteP2InputRef.current,
                  }
                : null;
            if (state.mode === 'coop') {
              // Consume one-shot remote abilities after applying
              remoteP2InputRef.current.useSmoke = false;
              remoteP2InputRef.current.useWall = false;
              remoteP2InputRef.current.useAp = false;
            }

            stepGame(state, input, FIXED_DT, p2Input);
            retroAudio.playEvents(state.events);
            rendererRef.current.ingestEvents(state.events);

            if (state.mode === 'coop') {
              if (state.events.length > 0) {
                const buf = pendingNetEventsRef.current;
                for (let i = 0; i < state.events.length && buf.length < 64; i += 1) {
                  buf.push(state.events[i]);
                }
              }
              hostSendTicksRef.current += 1;
            }

            if (state.status !== 'playing') {
              saveHighScore(state.score);
              setHighScore((prev) => Math.max(prev, state.score));
              setHud(makeHudSnapshot(state, 1));
              if (state.mode === 'coop') {
                flushHostSnapshotRef.current(false);
                hostSendTicksRef.current = 0;
              }
              accumulator = 0;
              break;
            }

            accumulator -= FIXED_DT;
          }

          if (
            state.mode === 'coop' &&
            (hostSendTicksRef.current >= 2 || forceFullSendRef.current)
          ) {
            hostSendTicksRef.current = 0;
            flushHostSnapshotRef.current(false);
          }
        }

        const renderState = isGuestCoop
          ? smootherRef.current.advanceAndBuildDisplayState(frameDt, state)
          : state;
        rendererRef.current.updateFx(frameDt, renderState);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          rendererRef.current.render(ctx, renderState);
        }

        hudTimer += frameDt;
        if (hudTimer >= 0.1) {
          hudTimer = 0;
          setHud(makeHudSnapshot(state, isGuestCoop ? 2 : 1));
        }
      } else if (canvas && isGuestCoop) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#09090b';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [screen, isGuestCoop]);

  const toggleMute = () => {
    const next = !muted;
    retroAudio.muted = next;
    if (!next) retroAudio.unlock();
    setMuted(next);
  };

  if (screen === 'menu') {
    return (
      <div className="app-shell">
        <div className="menu-card">
          <div className="menu-header">
            <div>
              <h1 className="menu-logo">BATTLE CITY: TACTICAL</h1>
              <div className="menu-sub">
                Командир: <strong style={{ color: '#e4e4e7' }}>{playerName}</strong> · Рекорд:{' '}
                <strong style={{ color: '#facc15' }}>{highScore}</strong>
              </div>
            </div>
            <button type="button" className="btn-chip" onClick={toggleMute}>
              {muted ? 'Звук: ВЫКЛ' : 'Звук: ВКЛ'}
            </button>
          </div>

          <div className="mode-picker">
            <button
              type="button"
              className={`mode-btn ${gameMode === 'aelita' ? 'active' : ''}`}
              onClick={() => setGameMode('aelita')}
            >
              <strong>⚡ С Аэлитой (2P ИИ)</strong>
              <span>Бирюзовый напарник · Защита / Атака</span>
            </button>
            <button
              type="button"
              className={`mode-btn ${gameMode === 'coop' ? 'active' : ''}`}
              onClick={() => setGameMode('coop')}
            >
              <strong>🧑‍🚀 Вдвоём онлайн</strong>
              <span>{netRole === 'guest' ? 'Подключиться как 2P к Хосту' : 'Кооп с гостем 3D-комнаты'}</span>
            </button>
            <button
              type="button"
              className={`mode-btn ${gameMode === 'solo' ? 'active' : ''}`}
              onClick={() => setGameMode('solo')}
            >
              <strong>👤 Соло</strong>
              <span>Классический одиночный режим</span>
            </button>
          </div>

          <div className="class-grid">
            {(Object.keys(TANK_CLASSES) as TankClassId[]).map((id) => {
              const spec = TANK_CLASSES[id];
              const isSelected = selectedClass === id;
              const speedPct = Math.round((spec.speed / 72) * 100);
              const firePct = Math.round((spec.damage / 38) * 100);
              const armorPct = Math.round(((spec.armor.front + spec.armor.side) / 5) * 100);

              return (
                <button
                  key={id}
                  type="button"
                  className={`class-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => setSelectedClass(id)}
                >
                  <div className="class-head">
                    <TankPreview tankClass={id} active={isSelected} />
                    <div>
                      <strong style={{ fontSize: 15, color: isSelected ? '#facc15' : '#f4f4f5' }}>
                        {spec.name}
                      </strong>
                      <div style={{ fontSize: 11, color: '#a1a1aa' }}>{spec.tagline}</div>
                      <div style={{ fontSize: 11, color: '#4ade80', marginTop: 2 }}>
                        {spec.maxHp} HP · КД {spec.reloadTime}с
                      </div>
                    </div>
                  </div>

                  <div className="stat-bars">
                    <div className="stat-bar-row">
                      <div className="stat-bar-head">
                        <span>Огонь / Пробитие</span>
                        <span>
                          {spec.damage} / P{spec.penetration}
                        </span>
                      </div>
                      <div className="stat-track">
                        <div className="stat-fill" style={{ width: `${firePct}%` }} />
                      </div>
                    </div>

                    <div className="stat-bar-row">
                      <div className="stat-bar-head">
                        <span>Броня (Лоб/Борт/Корма)</span>
                        <span>
                          {spec.armor.front}/{spec.armor.side}/{spec.armor.rear}
                        </span>
                      </div>
                      <div className="stat-track">
                        <div
                          className="stat-fill"
                          style={{ width: `${armorPct}%`, background: '#38bdf8' }}
                        />
                      </div>
                    </div>

                    <div className="stat-bar-row">
                      <div className="stat-bar-head">
                        <span>Подвижность</span>
                        <span>{spec.speed}</span>
                      </div>
                      <div className="stat-track">
                        <div
                          className="stat-fill"
                          style={{ width: `${speedPct}%`, background: '#4ade80' }}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="level-picker">
            <span style={{ fontSize: 12, color: '#d4d4d8' }}>Сектор высадки:</span>
            <div className="level-pills">
              {LEVELS.map((lvl, idx) => (
                <button
                  key={lvl.name}
                  type="button"
                  className={`level-pill ${startLevel === idx ? 'active' : ''}`}
                  onClick={() => setStartLevel(idx)}
                >
                  {idx + 1}. {lvl.name}
                </button>
              ))}
            </div>
          </div>

          <div className="legend-grid">
            <div className="legend-item">
              <strong style={{ color: '#facc15' }}>★ Звезда</strong> — тир пушки (3★ берёт сталь)
            </div>
            <div className="legend-item">
              <strong style={{ color: '#38bdf8' }}>⛨ Каска</strong> — щит неуязвимости (8с)
            </div>
            <div className="legend-item">
              <strong style={{ color: '#4ade80' }}>+ Ремкомплект</strong> — +40 HP танку / +35 Орлу
            </div>
            <div className="legend-item">
              <strong style={{ color: '#fb923c' }}>⚒ Лопата</strong> — стальной бункер Орлу (12с)
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 11, color: '#a1a1aa' }}>
              ПК: WASD/Стрелки · Пробел Огонь · 1/Q Дым · 2/E Стена · 3/R ББ
              {gameMode === 'aelita' ? ' · T Тактика Аэлиты' : ''}
            </div>
            <button type="button" className="primary-btn" onClick={() => startBattle(startLevel)}>
              {gameMode === 'coop' && netRole === 'guest'
                ? 'ПОДКЛЮЧИТЬСЯ 2P'
                : gameMode === 'aelita'
                  ? `В БОЙ С АЭЛИТОЙ (ЭТАП ${startLevel + 1})`
                  : gameMode === 'coop'
                    ? `ЗАПУСТИТЬ КООП (ЭТАП ${startLevel + 1})`
                    : `В БОЙ (ЭТАП ${startLevel + 1})`}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const p2Label =
    gameMode === 'aelita'
      ? '2P · ⚡ Аэлита'
      : coopPeerOnline && coopPeerName
        ? `2P · ${coopPeerName}`
        : '2P · Гость';

  return (
    <div className="app-shell">
      <div className="top-bar">
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>
            УР.{hud.levelIndex + 1}: {hud.levelName} · СЧЁТ:{' '}
            <strong style={{ color: '#facc15' }}>{hud.score}</strong>
          </span>
          {gameMode === 'aelita' && (
            <button
              type="button"
              className="btn-chip"
              style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
              onClick={toggleAllyTactic}
              title="Клавиша T"
            >
              {allyTactic === 'defend' ? '⚡ Аэлита: 🛡 Защита' : '⚡ Аэлита: ⚔ Атака'}
            </button>
          )}
          {gameMode === 'coop' && (
            <span className="coop-pill">
              {netRole === 'host'
                ? coopPeerOnline
                  ? `🟢 2P: ${coopPeerName || 'Гость'}`
                  : '⏳ Ждём гостя 2P...'
                : coopPeerOnline
                  ? `🟢 2P · Хост: ${coopPeerName || '1P'}`
                  : '⏳ Ждём старт Хоста...'}
            </span>
          )}
        </span>
        <div className="top-actions">
          <button
            type="button"
            className="btn-chip"
            onClick={() => setShowTouchPad((prev) => !prev)}
          >
            {showTouchPad ? 'Скрыть кнопки' : 'Сенсор'}
          </button>
          {!isGuestCoop && (
            <button type="button" className="btn-chip" onClick={() => setPaused((p) => !p)}>
              {paused ? 'Продолжить' : 'Пауза'}
            </button>
          )}
          <button type="button" className="btn-chip" onClick={toggleMute}>
            {muted ? 'Звук OFF' : 'Звук ON'}
          </button>
          <button type="button" className="btn-chip" onClick={() => setScreen('menu')}>
            Ангар
          </button>
        </div>
      </div>

      {/* Mobile compact HUD */}
      <div className="mobile-hud">
        <span>ВРАГИ: {hud.enemiesRemaining}</span>
        <span>
          HP: {isGuestCoop ? hud.p2Hp : hud.playerHp}/{isGuestCoop ? hud.p2MaxHp : hud.playerMaxHp} · ★
          {hud.buffs.stars}
        </span>
        <span>ОРЁЛ: {hud.eagleHp}%</span>
        <span>♥ {isGuestCoop ? hud.p2Lives : hud.lives}</span>
        {gameMode !== 'solo' && (
          <span style={{ color: '#38bdf8' }}>
            {gameMode === 'aelita' ? '⚡' : '2P'} ♥{hud.p2Lives}
          </span>
        )}
        {hud.buffs.shieldTimer > 0 && (
          <span style={{ color: '#38bdf8' }}>⛨ {hud.buffs.shieldTimer.toFixed(0)}с</span>
        )}
        {hud.buffs.eagleArmorTimer > 0 && (
          <span style={{ color: '#fb923c' }}>⚒ {hud.buffs.eagleArmorTimer.toFixed(0)}с</span>
        )}
      </div>

      <div className="battle-stage">
        <div className="arena-wrap">
          <canvas
            ref={canvasRef}
            width={CANVAS_PX}
            height={CANVAS_PX}
            className="arena-canvas"
          />

          {gameMode === 'aelita' && hud.allyCallout && hud.status === 'playing' && (
            <div className="ally-callout-banner">⚡ Аэлита: {hud.allyCallout}</div>
          )}

          {isGuestCoop && !coopPeerOnline && (
            <div className="overlay-modal">
              <div style={{ fontSize: 18, fontWeight: 800, color: '#38bdf8', textAlign: 'center' }}>
                ЖДЁМ ЗАПУСК ХОСТА
              </div>
              <div style={{ fontSize: 12, color: '#d4d4d8', textAlign: 'center', maxWidth: 260 }}>
                Когда хозяин 3D-комнаты запустит кооп Battle City, ты сразу появишься на бирюзовом танке 2P.
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    setGameMode('aelita');
                    startBattle(startLevel, 0, 3, 3, 'aelita');
                  }}
                >
                  ⚡ Сыграть с Аэлитой
                </button>
                <button type="button" className="btn-chip" onClick={() => setScreen('menu')}>
                  В Ангар
                </button>
              </div>
            </div>
          )}

          {!isGuestCoop && paused && hud.status === 'playing' && (
            <div className="overlay-modal">
              <div style={{ fontSize: 24, fontWeight: 800, color: '#eab308' }}>ПАУЗА</div>
              <button type="button" className="primary-btn" onClick={() => setPaused(false)}>
                ПРОДОЛЖИТЬ
              </button>
            </div>
          )}

          {hud.status === 'level_clear' && (
            <div className="overlay-modal">
              <div style={{ fontSize: 22, fontWeight: 800, color: '#4ade80' }}>
                СЕКТОР ЗАЧИЩЕН!
              </div>
              <div style={{ fontSize: 13, color: '#d4d4d8' }}>Счёт: {hud.score}</div>
              {!isGuestCoop ? (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() =>
                    startBattle(
                      hud.levelIndex + 1,
                      hud.score,
                      Math.max(1, hud.lives),
                      Math.max(1, hud.p2Lives),
                    )
                  }
                >
                  УРОВЕНЬ {hud.levelIndex + 2}
                </button>
              ) : (
                <div style={{ fontSize: 12, color: '#38bdf8' }}>Ждём переход Хоста на этап {hud.levelIndex + 2}...</div>
              )}
            </div>
          )}

          {(hud.status === 'victory' || hud.status === 'gameover') && (
            <div className="overlay-modal">
              <div
                style={{
                  fontSize: 24,
                  fontWeight: 800,
                  color: hud.status === 'victory' ? '#facc15' : '#ef4444',
                }}
              >
                {hud.status === 'victory' ? 'ПОБЕДА!' : 'GAME OVER'}
              </div>
              <div style={{ fontSize: 13, color: '#d4d4d8' }}>
                Счёт: {hud.score} · Рекорд: {highScore}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                {!isGuestCoop && (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => startBattle(startLevel)}
                  >
                    ЗАНОВО
                  </button>
                )}
                <button type="button" className="btn-chip" onClick={() => setScreen('menu')}>
                  В АНГАР
                </button>
              </div>
            </div>
          )}
        </div>

        <SidePanel
          mode={gameMode}
          allyTactic={allyTactic}
          onToggleAllyTactic={toggleAllyTactic}
          selectedClass={selectedClass}
          enemiesRemaining={hud.enemiesRemaining}
          enemyQueueFlags={hud.enemyQueueFlags}
          lives={hud.lives}
          playerHp={hud.playerHp}
          playerMaxHp={hud.playerMaxHp}
          p2Lives={hud.p2Lives}
          p2Hp={hud.p2Hp}
          p2MaxHp={hud.p2MaxHp}
          p2Label={p2Label}
          eagleHp={hud.eagleHp}
          levelIndex={hud.levelIndex}
          cooldowns={hud.cooldowns}
          buffs={hud.buffs}
          onTriggerAbility={triggerAbility}
        />
      </div>

      {/* Mobile-only ability buttons (on desktop they live inside SidePanel) */}
      <div className="ability-strip">
        {(['smoke', 'wall', 'ap'] as AbilityId[]).map((id) => {
          const cfg = ABILITY_CONFIG[id];
          const cd = hud.cooldowns[id];
          const isApActive = id === 'ap' && hud.buffs.apLoaded;
          const cls = isApActive ? 'active' : cd <= 0 ? 'ready' : 'cooling';
          return (
            <button
              key={id}
              type="button"
              className={`ability-pill ${cls}`}
              onClick={() => triggerAbility(id)}
            >
              <span>{cfg.name}</span>
              <strong>{isApActive ? 'ЗАРЯЖЕН' : cd > 0 ? `${cd.toFixed(1)}с` : 'OK'}</strong>
            </button>
          );
        })}
      </div>

      {showTouchPad && (
        <TouchControls
          onDirChange={(dir) => {
            if (touchDirRef.current !== dir) {
              touchDirRef.current = dir;
              if (isGuestCoop) sendGuestInputRef.current();
            }
          }}
          onFireChange={(firing) => {
            retroAudio.unlock();
            if (fireHeldRef.current !== firing) {
              fireHeldRef.current = firing;
              if (isGuestCoop) sendGuestInputRef.current();
            }
          }}
        />
      )}
    </div>
  );
}
