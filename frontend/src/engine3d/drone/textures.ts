/** Procedural canvas textures for the drone models (carbon weave, PCB, rotor blur). */
import * as THREE from 'three';

export function createCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeat = 1,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (repeat > 1) tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCarbonTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(
    128,
    (ctx, s) => {
      ctx.fillStyle = '#181b20';
      ctx.fillRect(0, 0, s, s);
      const cell = 16;
      for (let y = 0; y < s; y += cell) {
        for (let x = 0; x < s; x += cell) {
          const alt = ((x + y) / cell) % 2 === 0;
          const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
          if (alt) {
            grad.addColorStop(0, '#2a303a');
            grad.addColorStop(0.5, '#191d24');
            grad.addColorStop(1, '#313844');
          } else {
            grad.addColorStop(0, '#14171c');
            grad.addColorStop(0.5, '#252b34');
            grad.addColorStop(1, '#12151a');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, cell - 1, cell - 1);
        }
      }
    },
    3,
  );
}

export function createPcbTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#0e6b3a';
    ctx.fillRect(0, 0, s, s);

    // Copper traces under solder mask
    ctx.strokeStyle = '#14874b';
    ctx.lineWidth = 3;
    for (let i = 20; i < s; i += 24) {
      ctx.beginPath();
      ctx.moveTo(12, i);
      ctx.lineTo(s * 0.45, i);
      ctx.lineTo(s * 0.55, i + 10);
      ctx.lineTo(s - 12, i + 10);
      ctx.stroke();
    }

    // Gold plated pin header pads along both long edges
    for (let i = 18; i < s - 14; i += 16) {
      ctx.fillStyle = '#e5b84b';
      ctx.beginPath();
      ctx.arc(16, i, 5, 0, Math.PI * 2);
      ctx.arc(s - 16, i, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b1b1b';
      ctx.beginPath();
      ctx.arc(16, i, 2.1, 0, Math.PI * 2);
      ctx.arc(s - 16, i, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // White silkscreen markings
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 22, s - 56, s - 44);
  });
}

export function createRotorDiscTexture(colorHex: string): THREE.CanvasTexture | null {
  return createCanvasTexture(128, (ctx, s) => {
    const cx = s / 2;
    const cy = s / 2;
    const grad = ctx.createRadialGradient(cx, cy, s * 0.08, cx, cy, s * 0.49);
    grad.addColorStop(0, 'rgba(255,255,255,0.12)');
    grad.addColorStop(0.7, colorHex);
    grad.addColorStop(0.92, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.49, 0, Math.PI * 2);
    ctx.fill();
  });
}
