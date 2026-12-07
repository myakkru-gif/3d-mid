import { ABILITY_CONFIG, TANK_CLASSES } from '../core/balance';
import type { AbilityCooldowns, AbilityId, AllyTactic, GameMode, TankClassId } from '../core/types';

export interface ActiveBuffs {
  shieldTimer: number;
  eagleArmorTimer: number;
  smokeTimer: number;
  wallTimer: number;
  apLoaded: boolean;
  stars: number;
}

interface SidePanelProps {
  mode: GameMode;
  allyTactic: AllyTactic;
  onToggleAllyTactic?: () => void;
  selectedClass: TankClassId;
  enemiesRemaining: number;
  enemyQueueFlags: boolean[];
  lives: number;
  playerHp: number;
  playerMaxHp: number;
  p2Lives: number;
  p2Hp: number;
  p2MaxHp: number;
  p2Label: string;
  eagleHp: number;
  levelIndex: number;
  cooldowns: AbilityCooldowns;
  buffs: ActiveBuffs;
  onTriggerAbility: (id: AbilityId) => void;
}

export function SidePanel({
  mode,
  allyTactic,
  onToggleAllyTactic,
  selectedClass,
  enemiesRemaining,
  enemyQueueFlags,
  lives,
  playerHp,
  playerMaxHp,
  p2Lives,
  p2Hp,
  p2MaxHp,
  p2Label,
  eagleHp,
  levelIndex,
  cooldowns,
  buffs,
  onTriggerAbility,
}: SidePanelProps) {
  const activeBuffEntries = [
    buffs.shieldTimer > 0 && {
      key: 'shield',
      label: '⛨ Щит',
      val: `${buffs.shieldTimer.toFixed(1)}с`,
      tone: 'buff-cyan',
    },
    buffs.eagleArmorTimer > 0 && {
      key: 'shovel',
      label: '⚒ Сталь базы',
      val: `${buffs.eagleArmorTimer.toFixed(1)}с`,
      tone: 'buff-amber',
    },
    buffs.smokeTimer > 0 && {
      key: 'smoke',
      label: '☁ Дым',
      val: `${buffs.smokeTimer.toFixed(1)}с`,
      tone: 'buff-slate',
    },
    buffs.wallTimer > 0 && {
      key: 'wall',
      label: '🧱 Щит-стена',
      val: `${buffs.wallTimer.toFixed(1)}с`,
      tone: 'buff-amber',
    },
    buffs.apLoaded && {
      key: 'ap',
      label: '⚡ ББ-заряд',
      val: 'В СТВОЛЕ',
      tone: 'buff-cyan',
    },
  ].filter(Boolean) as { key: string; label: string; val: string; tone: string }[];

  return (
    <aside className="side-panel">
      <div>
        <div className="side-title">ВРАГИ ({enemiesRemaining})</div>
        <div className="enemy-grid">
          {enemyQueueFlags.map((isBonus, idx) => (
            <div
              key={idx}
              className={`enemy-pip ${isBonus ? 'bonus' : ''}`}
              title={isBonus ? 'Бонусный танк' : 'Танк'}
            />
          ))}
        </div>
      </div>

      {/* Tactical boosters inside sidebar */}
      <div className="hud-block">
        <div className="side-title">БУСТЕРЫ</div>
        <div className="side-abilities">
          {(['smoke', 'wall', 'ap'] as AbilityId[]).map((id) => {
            const cfg = ABILITY_CONFIG[id];
            const cd = cooldowns[id];
            const isApLoaded = id === 'ap' && buffs.apLoaded;
            const progress =
              cd > 0 ? Math.max(0, Math.min(100, (1 - cd / cfg.cooldown) * 100)) : 100;

            return (
              <button
                key={id}
                type="button"
                className={`side-ab-btn ${isApLoaded ? 'active' : cd <= 0 ? 'ready' : 'cooling'}`}
                onClick={() => onTriggerAbility(id)}
              >
                <div className="side-ab-bar" style={{ width: `${progress}%` }} />
                <span className="side-ab-text">
                  <span>
                    {cfg.name} <small>[{cfg.keyHint}]</small>
                  </span>
                  <strong>{isApLoaded ? 'ЗАРЯЖЕН' : cd > 0 ? `${cd.toFixed(1)}с` : 'OK'}</strong>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active buffs & field star tier */}
      <div className="hud-block">
        <div className="side-title">БАФЫ / БОНУСЫ</div>
        <div className="side-buffs">
          <div className="buff-chip buff-gold">
            <span>★ Пушка</span>
            <strong>{buffs.stars > 0 ? `Тир ${buffs.stars}/3` : 'База'}</strong>
          </div>
          {activeBuffEntries.length === 0 ? (
            <div className="buff-empty">Активных бафов нет</div>
          ) : (
            activeBuffEntries.map((b) => (
              <div key={b.key} className={`buff-chip ${b.tone}`}>
                <span>{b.label}</span>
                <strong>{b.val}</strong>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="side-footer">
        <div className="hud-block">
          <div>1P · {TANK_CLASSES[selectedClass].name}</div>
          <div className="hud-row">
            <span className="hud-big">♥ {lives}</span>
            <span>
              {playerHp}/{playerMaxHp} HP
            </span>
          </div>
        </div>

        {mode !== 'solo' && (
          <div className="hud-block" style={{ borderTopColor: '#0369a1' }}>
            <div className="hud-row">
              <span style={{ color: '#0c4a6e' }}>{p2Label}</span>
              {mode === 'aelita' && onToggleAllyTactic && (
                <button
                  type="button"
                  className="btn-chip"
                  style={{ padding: '2px 5px', fontSize: 10 }}
                  onClick={onToggleAllyTactic}
                  title="Переключить тактику Аэлиты [T]"
                >
                  {allyTactic === 'defend' ? '🛡 Защита' : '⚔ Атака'}
                </button>
              )}
            </div>
            <div className="hud-row">
              <span className="hud-big" style={{ color: '#0369a1' }}>
                ♥ {p2Lives}
              </span>
              <span>
                {p2Hp}/{p2MaxHp} HP
              </span>
            </div>
          </div>
        )}

        <div className="hud-block hud-row">
          <div>
            <div>ОРЁЛ</div>
            <div className="hud-big">{eagleHp}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div>ЭТАП</div>
            <div className="hud-big">⚑ {levelIndex + 1}</div>
          </div>
        </div>
      </div>
    </aside>
  );
}
