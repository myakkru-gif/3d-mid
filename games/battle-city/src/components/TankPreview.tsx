import { useEffect, useRef } from 'react';
import type { TankClassId } from '../core/types';
import { renderTankSprite } from '../render/canvasRenderer';

interface TankPreviewProps {
  tankClass: TankClassId;
  active: boolean;
}

export function TankPreview({ tankClass, active }: TankPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const t = (now - start) / 1000;
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.setTransform(2.5, 0, 0, 2.5, 0, 0);
          renderTankSprite(ctx, 10, 10, tankClass, 'player', 0, t, active, active && tankClass === 'heavy');
          ctx.restore();
        }
      }
      if (active) {
        rafId = requestAnimationFrame(draw);
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [tankClass, active]);

  return <canvas ref={canvasRef} width={50} height={50} className="tank-preview-canvas" />;
}
