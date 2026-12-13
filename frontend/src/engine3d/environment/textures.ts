/** Procedural canvas textures for the environments (concrete, corrugated metal, floors, pads). */
import * as THREE from 'three';

export function makeCanvasTex(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1,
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
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createConcreteTexture(repeat = 24): THREE.CanvasTexture | null {
  return makeCanvasTex(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#4b5563';
      ctx.fillRect(0, 0, s, s);
      // Subtle concrete speckle
      for (let i = 0; i < 650; i++) {
        const x = (i * 73) % s;
        const y = (i * 137) % s;
        const shade = 65 + (i % 28);
        ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
        ctx.fillRect(x, y, 2, 2);
      }
      // Expansion joint grid
      ctx.strokeStyle = 'rgba(15,23,42,0.45)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, s - 3, s - 3);
      ctx.strokeStyle = 'rgba(226,232,240,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(s / 2, s);
      ctx.moveTo(0, s / 2);
      ctx.lineTo(s, s / 2);
      ctx.stroke();
    },
    repeat,
    repeat,
  );
}

export function createCorrugatedTexture(baseHex: string, darkHex: string): THREE.CanvasTexture | null {
  return makeCanvasTex(
    128,
    (ctx, s) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, s, s);
      for (let x = 0; x < s; x += 8) {
        ctx.fillStyle = darkHex;
        ctx.fillRect(x, 0, 3, s);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 3, 0, 2, s);
      }
    },
    4,
    2,
  );
}

export function createWorkshopFloorTexture(): THREE.CanvasTexture | null {
  return makeCanvasTex(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#2c3545';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#3b475c';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, s - 4, s - 4);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(10, 10, s - 20, s - 20);
    },
    14,
    14,
  );
}

export function createLaunchpadTexture(accent = '#38bdf8'): THREE.CanvasTexture | null {
  return makeCanvasTex(256, (ctx, s) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, s, s);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
    ctx.stroke();

    // Bold 'H' helipad / launchpad marking
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(s * 0.34, s * 0.28, s * 0.08, s * 0.44);
    ctx.fillRect(s * 0.58, s * 0.28, s * 0.08, s * 0.44);
    ctx.fillRect(s * 0.34, s * 0.46, s * 0.32, s * 0.08);
  });
}
