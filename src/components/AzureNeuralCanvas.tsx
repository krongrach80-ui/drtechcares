import React, { memo, useEffect, useRef } from 'react';

export interface AzureNeuralNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  depth: number;
  hue: 'sky' | 'cerulean' | 'mint' | 'navy' | 'white';
  phase: number;
}

export interface AzureShockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

export interface AzureNeuralCanvasProps {
  /** Number of floating neural nodes (auto-scaled safely for compact viewports). */
  nodeCount?: number;
  /** Pause the 60FPS rAF loop immediately (e.g., while live webcam inference is active). */
  paused?: boolean;
  /** Optional className for sizing/positioning. */
  className?: string;
}

const NODE_COLORS: Record<AzureNeuralNode['hue'], string> = {
  sky: 'rgba(56, 189, 248, 0.88)',
  cerulean: 'rgba(2, 132, 199, 0.82)',
  mint: 'rgba(52, 211, 153, 0.88)',
  navy: 'rgba(15, 76, 129, 0.72)',
  white: 'rgba(255, 255, 255, 0.96)',
};

const NODE_GLOW: Record<AzureNeuralNode['hue'], string> = {
  sky: 'rgba(56, 189, 248, 0.34)',
  cerulean: 'rgba(14, 165, 233, 0.3)',
  mint: 'rgba(110, 231, 183, 0.42)',
  navy: 'rgba(15, 76, 129, 0.22)',
  white: 'rgba(186, 230, 253, 0.45)',
};

const HUE_CYCLE: readonly AzureNeuralNode['hue'][] = ['sky', 'mint', 'cerulean', 'white', 'mint', 'navy'];

/**
 * Pure deterministic seed generator so particle layout is crisp, balanced, and easily unit-testable.
 */
export function createNeuralNodes(width: number, height: number, count: number): AzureNeuralNode[] {
  const safeW = Math.max(160, Number.isFinite(width) ? width : 800);
  const safeH = Math.max(160, Number.isFinite(height) ? height : 500);
  const clampedCount = Math.max(8, Math.min(72, Math.floor(count)));
  const nodes: AzureNeuralNode[] = [];

  for (let i = 0; i < clampedCount; i += 1) {
    // Golden-ratio quasi-random scatter for uniform organic distribution
    const gx = ((i * 0.61803398875) % 1);
    const gy = (((i + 0.5) / clampedCount) + ((i * 0.38196601125) % 0.25)) % 1;
    const angle = (i * 2.3999632297) % (Math.PI * 2);
    const depth = 0.45 + ((i % 7) / 6) * 0.85;
    const speed = (12 + (i % 5) * 4.5) * depth;

    nodes.push({
      x: gx * safeW,
      y: gy * safeH,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 1.8 + depth * 2.1,
      depth,
      hue: HUE_CYCLE[i % HUE_CYCLE.length],
      phase: i * 0.72,
    });
  }

  return nodes;
}

/**
 * Steps neural particle kinematics & cursor magnetic filaments for one frame (frame-rate independent).
 */
export function stepNeuralNodes(
  nodes: AzureNeuralNode[],
  width: number,
  height: number,
  dtSec: number,
  pointer: { x: number; y: number; active: boolean },
  shockwaves: AzureShockwave[],
): void {
  const clampedDt = Math.min(0.05, Math.max(0.004, dtSec));
  const safeW = Math.max(160, width);
  const safeH = Math.max(160, height);
  const margin = 24;

  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    n.phase += clampedDt * 1.9;

    // Gentle cursor magnetic orbital sway
    if (pointer.active) {
      const dx = pointer.x - n.x;
      const dy = pointer.y - n.y;
      const distSq = dx * dx + dy * dy;
      const attractRadius = 210;
      if (distSq > 64 && distSq < attractRadius * attractRadius) {
        const dist = Math.sqrt(distSq);
        const pull = ((1 - dist / attractRadius) * 28 * n.depth) * clampedDt;
        n.vx += (dx / dist) * pull;
        n.vy += (dy / dist) * pull;
      }
    }

    // Shockwave radial push impulse on click
    for (let s = 0; s < shockwaves.length; s += 1) {
      const sw = shockwaves[s];
      const dx = n.x - sw.x;
      const dy = n.y - sw.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 1 && Math.abs(dist - sw.radius) < 34) {
        const push = 95 * sw.alpha * clampedDt;
        n.vx += (dx / dist) * push;
        n.vy += (dy / dist) * push;
      }
    }

    // Gentle velocity damping toward silky cruise speed
    const speedSq = n.vx * n.vx + n.vy * n.vy;
    const maxSpeed = 48 * n.depth;
    if (speedSq > maxSpeed * maxSpeed) {
      const damp = Math.pow(0.88, clampedDt * 60);
      n.vx *= damp;
      n.vy *= damp;
    }

    n.x += n.vx * clampedDt;
    n.y += n.vy * clampedDt;

    if (n.x < -margin) n.x = safeW + margin;
    else if (n.x > safeW + margin) n.x = -margin;

    if (n.y < -margin) n.y = safeH + margin;
    else if (n.y > safeH + margin) n.y = -margin;
  }

  // Advance expanding holographic click shockwaves
  for (let s = shockwaves.length - 1; s >= 0; s -= 1) {
    const sw = shockwaves[s];
    sw.radius += 340 * clampedDt;
    sw.alpha = Math.max(0, 1 - sw.radius / sw.maxRadius);
    if (sw.alpha <= 0.01) {
      shockwaves.splice(s, 1);
    }
  }
}

/**
 * Interactive 60FPS HiDPI Neural-Biometric Constellation Canvas.
 * Renders glowing White-Sky-Navy floating nodes, dynamic neural filaments,
 * cursor magnetic light web, and concentric holographic click shockwaves.
 */
export const AzureNeuralCanvas = memo(function AzureNeuralCanvas({
  nodeCount = 40,
  paused = false,
  className = '',
}: AzureNeuralCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (paused || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = Math.max(300, canvas.clientWidth || window.innerWidth);
    let height = Math.max(240, canvas.clientHeight || window.innerHeight);
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(300, rect.width || window.innerWidth);
      height = Math.max(240, rect.height || window.innerHeight);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncCanvasSize();
    const scaledCount = width < 640 ? Math.min(24, nodeCount) : nodeCount;
    const nodes = createNeuralNodes(width, height, scaledCount);
    const shockwaves: AzureShockwave[] = [];
    const pointer = { x: width * 0.5, y: height * 0.5, active: false };

    const handlePointerMove = (evt: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = evt.clientX - rect.left;
      const y = evt.clientY - rect.top;
      if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) {
        pointer.x = x;
        pointer.y = y;
        pointer.active = true;
      } else {
        pointer.active = false;
      }
    };

    const handlePointerDown = (evt: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = evt.clientX - rect.left;
      const y = evt.clientY - rect.top;
      if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) {
        if (shockwaves.length >= 4) shockwaves.shift();
        shockwaves.push({
          x,
          y,
          radius: 10,
          maxRadius: Math.min(340, Math.max(190, Math.min(width, height) * 0.42)),
          alpha: 0.9,
        });
      }
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    const handleResize = () => {
      syncCanvasSize();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('blur', handlePointerLeave);
    window.addEventListener('resize', handleResize, { passive: true });

    let rafId: number | null = null;
    let lastMs = 0;
    let disposed = false;

    const renderFrame = (nowMs: number) => {
      if (disposed) return;
      rafId = null;

      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        lastMs = 0;
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      const dtSec = lastMs > 0 ? Math.min(0.05, Math.max(0.004, (nowMs - lastMs) / 1000)) : 1 / 60;
      lastMs = nowMs;

      if (!prefersReduced) {
        stepNeuralNodes(nodes, width, height, dtSec, pointer, shockwaves);
      }

      ctx.clearRect(0, 0, width, height);

      // 1. Draw subtle matte-friendly cursor sky-mint aura
      if (pointer.active) {
        const aura = ctx.createRadialGradient(pointer.x, pointer.y, 4, pointer.x, pointer.y, 170);
        aura.addColorStop(0, 'rgba(110, 231, 183, 0.11)');
        aura.addColorStop(0.45, 'rgba(56, 189, 248, 0.06)');
        aura.addColorStop(1, 'rgba(14, 165, 233, 0)');
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 170, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Draw neural constellation connections between nearby nodes
      const linkDist = width < 640 ? 115 : 148;
      const linkDistSq = linkDist * linkDist;
      ctx.lineWidth = 1.1;

      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j += 1) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < linkDistSq) {
            const alpha = (1 - Math.sqrt(dSq) / linkDist) * 0.18;
            ctx.strokeStyle = `rgba(14, 165, 233, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }

        // Dynamic luminous filaments linking cursor to nearby bio-nodes
        if (pointer.active) {
          const pdx = pointer.x - a.x;
          const pdy = pointer.y - a.y;
          const pDistSq = pdx * pdx + pdy * pdy;
          const cursorLinkDist = 185;
          if (pDistSq < cursorLinkDist * cursorLinkDist) {
            const pAlpha = (1 - Math.sqrt(pDistSq) / cursorLinkDist) * 0.26;
            ctx.strokeStyle = `rgba(2, 132, 199, ${pAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.35;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(pointer.x, pointer.y);
            ctx.stroke();
            ctx.lineWidth = 1.1;
          }
        }
      }

      // 3. Draw expanding holographic shockwaves from clicks
      for (let s = 0; s < shockwaves.length; s += 1) {
        const sw = shockwaves[s];
        ctx.save();
        ctx.strokeStyle = `rgba(14, 165, 233, ${(sw.alpha * 0.55).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.stroke();

        if (sw.radius > 24) {
          ctx.strokeStyle = `rgba(52, 211, 153, ${(sw.alpha * 0.56).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(sw.x, sw.y, sw.radius * 0.72, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Draw luminous bio-nodes with soft breathing halo
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        const pulse = 0.86 + Math.sin(n.phase) * 0.24;
        const r = n.radius * pulse;

        // Soft outer sky glow
        ctx.fillStyle = NODE_GLOW[n.hue];
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Crisp glowing core
        ctx.fillStyle = NODE_COLORS[n.hue];
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('blur', handlePointerLeave);
      window.removeEventListener('resize', handleResize);
    };
  }, [nodeCount, paused]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="azure-neural-canvas"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  );
});

export default AzureNeuralCanvas;

