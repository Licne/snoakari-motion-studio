import type { StudioLib } from '@snoakari/core';

export function drawSnoAkariEmblem(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  enter: number,
  accent: string,
  lib: StudioLib
): void {
  const markScale = lib.lerp(0.65, 1.0, enter);
  const markRot = Math.PI / 4 + lib.lerp(-0.35, 0, enter);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(markScale, markScale);
  ctx.rotate(markRot);

  const grad = ctx.createLinearGradient(-24, -24, 24, 24);
  grad.addColorStop(0, '#f8fafc');
  grad.addColorStop(1, accent);

  ctx.strokeStyle = grad;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.roundRect(-22, -22, 44, 44, 6);
  ctx.stroke();

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(-7, -7, 14, 14, 2.5);
  ctx.fill();
  ctx.restore();
}
