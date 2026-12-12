import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

import {
  applyDoctorOtter3DPose,
  buildDoctorOtter3DRig,
  type DoctorOtter3DPose,
} from '../utils/doctorOtter3DModel';

export interface DoctorOtter3DCanvasProps {
  pose?: DoctorOtter3DPose;
  speaking?: boolean;
  energetic?: boolean;
  facing?: -1 | 0 | 1;
  className?: string;
  testId?: string;
  onWebglReady?: (ready: boolean) => void;
}

export const DoctorOtter3DCanvas: React.FC<DoctorOtter3DCanvasProps> = ({
  pose = 'auto',
  speaking = false,
  energetic = false,
  facing = 0,
  className = '',
  testId = 'doctor-otter-3d-canvas',
  onWebglReady,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onReadyRef = useRef(onWebglReady);
  onReadyRef.current = onWebglReady;

  const liveParamsRef = useRef<{
    pose: DoctorOtter3DPose;
    speaking: boolean;
    energetic: boolean;
    facing: -1 | 0 | 1;
  }>({ pose, speaking, energetic, facing });

  liveParamsRef.current = { pose, speaking, energetic, facing };

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas || typeof window === 'undefined') {
      onReadyRef.current?.(false);
      return;
    }

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onReadyRef.current?.(false);
      return;
    }

    const glCtx = renderer.getContext();
    if (!glCtx) {
      renderer.dispose();
      onReadyRef.current?.(false);
      return;
    }

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.94, 3.24);
    camera.lookAt(0, 0.87, 0);

    // 3-Point Pixar Kiosk Lighting + Soft Cyan/Mint Fur Rim Backlight
    const hemi = new THREE.HemisphereLight(0xf8fcff, 0x164e63, 1.38);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5ea, 2.05);
    keyLight.position.set(2.3, 3.4, 3.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xbae6fd, 0.85);
    fillLight.position.set(-2.6, 1.6, 2.4);
    scene.add(fillLight);

    const rimCyan = new THREE.DirectionalLight(0x67e8f9, 1.35);
    rimCyan.position.set(-2.2, 2.4, -3.0);
    scene.add(rimCyan);

    const rimWarm = new THREE.DirectionalLight(0xfde68a, 0.72);
    rimWarm.position.set(2.4, 2.2, -2.8);
    scene.add(rimWarm);

    const rig = buildDoctorOtter3DRig();
    scene.add(rig.root);

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(64, Math.round(rect.width || container.clientWidth || 240));
      const height = Math.max(64, Math.round(rect.height || container.clientHeight || 320));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer?.setPixelRatio(dpr);
      renderer?.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    syncSize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncSize);
      resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', syncSize);
    }

    let rafId = 0;
    let disposed = false;
    let firstFrameNotified = false;
    let prevMs = performance.now();
    const startMs = prevMs;

    const tick = (nowMs: number) => {
      if (disposed) return;

      if (typeof document !== 'undefined' && document.hidden) {
        prevMs = nowMs;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const timeSec = (nowMs - startMs) / 1000;

      const p = liveParamsRef.current;
      applyDoctorOtter3DPose(rig, {
        pose: p.pose,
        timeSec,
        dtSec,
        speaking: p.speaking,
        energetic: p.energetic,
        facing: p.facing,
      });

      renderer?.render(scene, camera);

      if (!firstFrameNotified) {
        firstFrameNotified = true;
        onReadyRef.current?.(true);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    // Render immediate frame 0 before RAF so hero mounts seamlessly
    applyDoctorOtter3DPose(rig, {
      pose: liveParamsRef.current.pose,
      timeSec: 0,
      dtSec: 1 / 60,
      speaking: liveParamsRef.current.speaking,
      energetic: liveParamsRef.current.energetic,
      facing: liveParamsRef.current.facing,
    });
    renderer.render(scene, camera);
    firstFrameNotified = true;
    onReadyRef.current?.(true);

    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener('resize', syncSize);
      }
      scene.remove(rig.root);
      rig.dispose();
      renderer?.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full pointer-events-none select-none ${className}`}
    >
      <canvas
        ref={canvasRef}
        data-testid={testId}
        data-render-mode="webgl-3d"
        className="block h-full w-full pointer-events-none"
        style={{ background: 'transparent' }}
      />
    </div>
  );
};

export default DoctorOtter3DCanvas;

