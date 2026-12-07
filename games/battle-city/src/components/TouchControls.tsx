import { useRef, useState } from 'react';
import type { Direction } from '../core/types';

interface TouchControlsProps {
  onDirChange: (dir: Direction | null) => void;
  onFireChange: (firing: boolean) => void;
}

const DEAD_ZONE_PX = 12;

export function TouchControls({ onDirChange, onFireChange }: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const movePtrIdRef = useRef<number | null>(null);
  const firePtrIdRef = useRef<number | null>(null);
  const lastDirRef = useRef<Direction | null>(null);

  const [activeDir, setActiveDir] = useState<Direction | null>(null);
  const [knobPos, setKnobPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [firing, setFiring] = useState(false);

  const updateDirection = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const maxR = rect.width * 0.32;
    const clampedX = dist > maxR ? (dx / dist) * maxR : dx;
    const clampedY = dist > maxR ? (dy / dist) * maxR : dy;
    setKnobPos({ x: clampedX, y: clampedY });

    let nextDir: Direction | null = null;
    if (dist >= DEAD_ZONE_PX) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        nextDir = dx > 0 ? 'right' : 'left';
      } else {
        nextDir = dy > 0 ? 'down' : 'up';
      }
    }
    if (nextDir !== lastDirRef.current) {
      lastDirRef.current = nextDir;
      setActiveDir(nextDir);
      onDirChange(nextDir);
    }
  };

  const releaseMove = () => {
    movePtrIdRef.current = null;
    lastDirRef.current = null;
    setActiveDir(null);
    setKnobPos({ x: 0, y: 0 });
    onDirChange(null);
  };

  const releaseFire = () => {
    firePtrIdRef.current = null;
    setFiring(false);
    onFireChange(false);
  };

  return (
    <div className="touch-dock">
      <div
        ref={padRef}
        className={`stick-pad ${activeDir ? 'active' : ''}`}
        aria-label="Сенсорный джойстик направления"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          movePtrIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          updateDirection(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== movePtrIdRef.current) return;
          e.preventDefault();
          updateDirection(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== movePtrIdRef.current) return;
          e.preventDefault();
          releaseMove();
        }}
        onPointerCancel={(e) => {
          if (e.pointerId !== movePtrIdRef.current) return;
          releaseMove();
        }}
        onLostPointerCapture={() => {
          if (movePtrIdRef.current !== null) releaseMove();
        }}
      >
        <div className="stick-ring">
          <span className={`stick-arrow up ${activeDir === 'up' ? 'lit' : ''}`}>▲</span>
          <span className={`stick-arrow down ${activeDir === 'down' ? 'lit' : ''}`}>▼</span>
          <span className={`stick-arrow left ${activeDir === 'left' ? 'lit' : ''}`}>◀</span>
          <span className={`stick-arrow right ${activeDir === 'right' ? 'lit' : ''}`}>▶</span>
          <div
            className="stick-knob"
            style={{
              transform: `translate(calc(-50% + ${knobPos.x.toFixed(1)}px), calc(-50% + ${knobPos.y.toFixed(1)}px))`,
            }}
          />
        </div>
      </div>

      <div className="fire-cluster">
        <button
          type="button"
          className={`fire-btn ${firing ? 'pressed' : ''}`}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            firePtrIdRef.current = e.pointerId;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            setFiring(true);
            onFireChange(true);
          }}
          onPointerUp={(e) => {
            if (e.pointerId !== firePtrIdRef.current) return;
            e.preventDefault();
            releaseFire();
          }}
          onPointerCancel={(e) => {
            if (e.pointerId !== firePtrIdRef.current) return;
            releaseFire();
          }}
          onLostPointerCapture={() => {
            if (firePtrIdRef.current !== null) releaseFire();
          }}
        >
          ОГОНЬ
        </button>
      </div>
    </div>
  );
}
