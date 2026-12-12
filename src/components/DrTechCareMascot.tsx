import React, { useId, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import DoctorOtter3DCanvas from './DoctorOtter3DCanvas';
import type { DoctorOtter3DPose } from '../utils/doctorOtter3DModel';
import {
  MOR_TECH_OTTER_3D_CHEER_SRC,
  MOR_TECH_OTTER_3D_HEART_SRC,
  MOR_TECH_OTTER_3D_TALKING_SRC,
  MOR_TECH_OTTER_3D_WAI_SRC,
  MOR_TECH_OTTER_3D_WAVING_SRC,
} from './MorTechMascot';

export interface DrTechCareMascotProps {
  pose?: 'idle' | 'explaining' | 'celebrating' | 'encouraging' | 'speaking' | 'greeting';
  isSpeaking?: boolean;
  size?: 'sm' | 'md' | 'lg';
  /** When true, animates Nong MorTech popping up out of a centered 2.5D burrow hole and waving hello. */
  popFromBurrow?: boolean;
  className?: string;
}

const SIZE_DIMENSIONS: Record<NonNullable<DrTechCareMascotProps['size']>, number> = {
  sm: 76,
  md: 104,
  lg: 136,
};

const BURROW_STAGE_DIMENSIONS: Record<
  NonNullable<DrTechCareMascotProps['size']>,
  { width: number; height: number }
> = {
  sm: { width: 128, height: 104 },
  md: { width: 158, height: 124 },
  lg: { width: 186, height: 146 },
};

function mapCardPoseTo3D(
  pose: NonNullable<DrTechCareMascotProps['pose']>,
): DoctorOtter3DPose {
  switch (pose) {
    case 'greeting':
      return 'wai';
    case 'celebrating':
      return 'cheer';
    case 'encouraging':
      return 'heart';
    case 'speaking':
    case 'explaining':
      return 'auto';
    case 'idle':
    default:
      return 'waving';
  }
}

/**
 * Unified 3D Clinical Rehab Mascot ("Nong MorTech" — Dr.Tech.Care 3D Sea Otter) with zero Unicode emojis.
 * Renders the Pixar-style real-time WebGL Three.js 3D sea otter across all clinical poses and the glowing burrow welcome stage.
 */
export function DrTechCareMascot({
  pose = 'explaining',
  isSpeaking = false,
  size = 'sm',
  popFromBurrow = false,
  className = '',
}: DrTechCareMascotProps) {
  const uid = useId().replace(/:/g, '');
  const px = SIZE_DIMENSIONS[size];
  const isJoyful = pose === 'celebrating' || pose === 'greeting';
  const [webglReady, setWebglReady] = useState(false);

  if (popFromBurrow) {
    const dims = BURROW_STAGE_DIMENSIONS[size];
    return (
      <MotionConfig reducedMotion="never">
        <div
          className={`relative inline-flex items-center justify-center shrink-0 select-none mx-auto ${className}`}
          style={{ width: dims.width, height: dims.height }}
          data-testid="drtechcare-mascot"
          data-character="mortech-sea-otter"
          data-render-style="3d"
          data-render-mode={webglReady ? 'webgl-3d' : 'fallback'}
          data-pose={pose}
          data-burrow="true"
          data-speaking={isSpeaking ? 'true' : 'false'}
        >
          <svg
            width={dims.width}
            height={dims.height}
            viewBox="0 0 168 136"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            role="img"
            aria-label="น้องหมอเทค 3 มิติโผล่ขึ้นมาจากหลุมและโบกมือต้อนรับ"
            className="block overflow-visible"
            data-testid="mascot-burrow-popup"
          >
            <defs>
              <radialGradient id={`bhole-${uid}`} cx="50%" cy="42%" r="58%">
                <stop offset="0%" stopColor="#052E2B" />
                <stop offset="68%" stopColor="#0B4A58" />
                <stop offset="100%" stopColor="#0F766E" />
              </radialGradient>
              <linearGradient id={`brim-${uid}`} x1="24" y1="100" x2="144" y2="124" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#A7F3D0" />
                <stop offset="50%" stopColor="#6EE7B7" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
              {/* 2.5D Burrow Opening Mask: clips otter strictly below the curved front lip of the hole */}
              <clipPath id={`bclip-${uid}`}>
                <path d="M0 -24 H168 V110 H137 A53 15 0 0 1 31 110 H0 Z" />
              </clipPath>
            </defs>

            {/* Expanding Welcome Ripple Ring Around Burrow */}
            <motion.ellipse
              cx="84"
              cy="110"
              rx="56"
              ry="16.5"
              stroke="#34D399"
              strokeWidth="2.5"
              fill="none"
              style={{ transformOrigin: '84px 110px', transformBox: 'view-box' }}
              initial={{ scale: 0.45, opacity: 0.85 }}
              animate={{ scale: [0.55, 1.24], opacity: [0.8, 0] }}
              transition={{ duration: 0.95, delay: 0.12, ease: 'easeOut' }}
            />

            {/* Layer 1: Burrow Outer Halo + Deep 3D Cavity */}
            <motion.g
              data-testid="mascot-burrow-hole"
              style={{ transformOrigin: '84px 110px', transformBox: 'view-box' }}
              initial={{ scaleX: 0.2, scaleY: 0.3, opacity: 0 }}
              animate={{ scaleX: 1, scaleY: 1, opacity: 1 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              {/* Soft ground shadow around hole */}
              <ellipse cx="84" cy="113" rx="64" ry="18.5" fill="#D1FAE5" opacity="0.85" />
              <ellipse cx="84" cy="111.5" rx="59" ry="16.8" fill={`url(#brim-${uid})`} opacity="0.7" />
              {/* Deep burrow cavity interior */}
              <ellipse
                cx="84"
                cy="110"
                rx="53"
                ry="14.5"
                fill={`url(#bhole-${uid})`}
                stroke="#0D9488"
                strokeWidth="2.2"
              />
              {/* Inner depth ring */}
              <ellipse cx="84" cy="112" rx="44" ry="9.5" fill="#04242A" opacity="0.7" />
            </motion.g>

            {/* Celebratory Sparkle Stars Popping Out When Nong MorTech Emerges */}
            <motion.g
              aria-hidden="true"
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.35, delay: 0.28, ease: 'easeOut' }}
              style={{ transformOrigin: '84px 58px', transformBox: 'view-box' }}
            >
              <path
                d="M27 28 L29.4 33.6 L35 36 L29.4 38.4 L27 44 L24.6 38.4 L19 36 L24.6 33.6 Z"
                fill="#F59E0B"
                className="game-star-twinkle"
              />
              <path
                d="M142 22 L144 26.8 L148.8 28.8 L144 30.8 L142 35.6 L140 30.8 L135.2 28.8 L140 26.8 Z"
                fill="#10B981"
                className="game-star-twinkle"
                style={{ animationDelay: '0.45s' }}
              />
              <circle
                cx="148"
                cy="76"
                r="3.4"
                fill="#38BDF8"
                className="game-star-twinkle"
                style={{ animationDelay: '0.85s' }}
              />
              <polygon
                points="22,78 26,82 22,86 18,82"
                fill="#10B981"
                className="game-star-twinkle"
                style={{ animationDelay: '0.65s' }}
              />
            </motion.g>

            {/* Acoustic speaking waves */}
            {isSpeaking && (
              <g stroke="#10B981" strokeWidth="2.6" strokeLinecap="round" className="game-wave-pulse">
                <path d="M126 43 C132 48 132 56 126 61" opacity="0.9">
                  <animate attributeName="opacity" values="0.25;1;0.25" dur="0.9s" repeatCount="indefinite" />
                </path>
                <path d="M133 37 C141 46 141 58 133 67" opacity="0.65">
                  <animate attributeName="opacity" values="0.15;0.9;0.15" dur="0.9s" begin="0.25s" repeatCount="indefinite" />
                </path>
              </g>
            )}

            {/* Layer 2: Clipped Nong MorTech Sea Otter Emerging From Inside The Burrow */}
            <g clipPath={`url(#bclip-${uid})`}>
              <motion.g
                data-testid="mascot-burrow-otter-pop"
                style={{ transformOrigin: '84px 110px', transformBox: 'view-box' }}
                initial={{ y: 98, scale: 0.84 }}
                animate={{ y: 0, scale: 1 }}
                transition={{
                  type: 'spring',
                  stiffness: 270,
                  damping: 16,
                  mass: 0.9,
                  delay: 0.14,
                }}
              >
                {/* Gentle happy 3D swaying bounce after emergence */}
                <g className="game-mascot-float">
                  <motion.g
                    data-testid="mascot-burrow-waving-arm"
                    style={{ transformOrigin: '84px 104px', transformBox: 'view-box' }}
                    initial={{ rotate: -4 }}
                    animate={{ rotate: [-5, 6, -5] }}
                    transition={{
                      delay: 0.34,
                      duration: 1.15,
                      repeat: Infinity,
                      ease: 'easeInOut',
                    }}
                  >
                    {!webglReady && (
                      <image
                        href={MOR_TECH_OTTER_3D_WAVING_SRC}
                        x="24"
                        y="4"
                        width="120"
                        height="120"
                        preserveAspectRatio="xMidYMid meet"
                      />
                    )}
                    {!webglReady && isSpeaking && (
                      <image
                        href={MOR_TECH_OTTER_3D_TALKING_SRC}
                        x="24"
                        y="4"
                        width="120"
                        height="120"
                        preserveAspectRatio="xMidYMid meet"
                        opacity="0"
                      >
                        <animate
                          attributeName="opacity"
                          values="0;1;0.15;1;0.85;0.1;1;0"
                          dur="1.1s"
                          repeatCount="indefinite"
                        />
                      </image>
                    )}
                  </motion.g>
                </g>
              </motion.g>
            </g>

            {/* Layer 3: Front Curved Rim Lip of the Burrow (occludes otter's lower body for true 2.5D depth) */}
            <motion.g
              aria-hidden="true"
              style={{ transformOrigin: '84px 110px', transformBox: 'view-box' }}
              initial={{ scaleX: 0.25, opacity: 0 }}
              animate={{ scaleX: 1, opacity: 1 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              <path
                d="M31 110 A53 14.5 0 0 0 137 110"
                stroke="#10B981"
                strokeWidth="4.2"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M38 115.5 A47 11.5 0 0 0 130 115.5"
                stroke="#A7F3D0"
                strokeWidth="2.2"
                strokeLinecap="round"
                fill="none"
                opacity="0.9"
              />
            </motion.g>
          </svg>
          {/* Real-Time 3D WebGL Sea Otter emerging out of the clipped burrow */}
          <motion.div
            initial={{ y: Math.round(dims.height * 0.56), scale: 0.84 }}
            animate={{ y: 0, scale: 1 }}
            transition={{
              type: 'spring',
              stiffness: 270,
              damping: 16,
              mass: 0.9,
              delay: 0.14,
            }}
            className={`pointer-events-none absolute inset-x-[10%] top-[-4%] h-[92%] transition-opacity duration-200 ${
              webglReady ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              clipPath: 'polygon(0% -25%, 100% -25%, 100% 84%, 82% 89%, 50% 93%, 18% 89%, 0% 84%)',
            }}
          >
            <DoctorOtter3DCanvas
              pose="waving"
              speaking={isSpeaking}
              energetic
              onWebglReady={setWebglReady}
            />
          </motion.div>
        </div>
      </MotionConfig>
    );
  }

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: px, height: px }}
      data-testid="drtechcare-mascot"
      data-character="mortech-sea-otter"
      data-render-style="3d"
      data-render-mode={webglReady ? 'webgl-3d' : 'fallback'}
      data-pose={pose}
      data-speaking={isSpeaking ? 'true' : 'false'}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 132 132"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="น้องหมอเทค นากทะเล 3 มิติผู้ช่วยกายภาพบำบัด Dr.Tech.Care"
        className="overflow-visible"
      >
        <defs>
          <radialGradient id={`aura-${uid}`} cx="50%" cy="48%" r="52%">
            <stop offset="0%" stopColor={isJoyful ? '#fef3c7' : '#ecfdf5'} stopOpacity="0.96" />
            <stop offset="68%" stopColor="#ecfdf5" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#d1fae5" stopOpacity="0.72" />
          </radialGradient>
        </defs>

        {/* Soft clinical emerald aura */}
        <circle
          cx="66"
          cy="68"
          r="58"
          fill={`url(#aura-${uid})`}
          stroke={isJoyful ? '#34d399' : '#a7f3d0'}
          strokeWidth="2.4"
        />

        {/* Soft floor contact shadow */}
        <ellipse cx="66" cy="121" rx="28" ry="4.8" fill="#0F4C81" opacity="0.13" />

        {/* Celebratory / Greeting Sparkle Stars (Pure SVG Geometry) */}
        {isJoyful && (
          <g aria-hidden="true">
            <path
              d="M17 26 L19.2 31.3 L24.5 33.5 L19.2 35.7 L17 41 L14.8 35.7 L9.5 33.5 L14.8 31.3 Z"
              fill="#f59e0b"
              className="game-star-twinkle"
            />
            <path
              d="M114 20 L115.8 24.2 L120 26 L115.8 27.8 L114 32 L112.2 27.8 L108 26 L112.2 24.2 Z"
              fill="#10b981"
              className="game-star-twinkle"
              style={{ animationDelay: '0.55s' }}
            />
            <circle
              cx="116"
              cy="92"
              r="3.2"
              fill="#38bdf8"
              className="game-star-twinkle"
              style={{ animationDelay: '1.1s' }}
            />
            <polygon
              points="15,92 18.5,95.5 15,99 11.5,95.5"
              fill="#10b981"
              className="game-star-twinkle"
              style={{ animationDelay: '0.85s' }}
            />
          </g>
        )}

        {/* Acoustic speaking waves */}
        {isSpeaking && (
          <g stroke="#10b981" strokeWidth="2.6" strokeLinecap="round" className="game-wave-pulse">
            <path d="M106 41 C112 46 112 54 106 59" opacity="0.9">
              <animate attributeName="opacity" values="0.25;1;0.25" dur="0.9s" repeatCount="indefinite" />
            </path>
            <path d="M113 35 C121 44 121 56 113 65" opacity="0.65">
              <animate attributeName="opacity" values="0.15;0.9;0.15" dur="0.9s" begin="0.25s" repeatCount="indefinite" />
            </path>
          </g>
        )}

        {/* Animated Floating 3D Nong MorTech Sea Otter (distinct 3D pose per clinical context + live lip-sync) */}
        <g className="game-mascot-float">
          <g
            transform={
              pose === 'celebrating'
                ? 'translate(66 64) scale(1.06) rotate(-3) translate(-66 -64)'
                : pose === 'greeting'
                  ? 'translate(66 64) scale(1.03) rotate(2) translate(-66 -64)'
                  : pose === 'encouraging'
                    ? 'translate(66 64) scale(1.04) rotate(-2) translate(-66 -64)'
                    : undefined
            }
          >
            {!webglReady && (
              <image
                href={
                  pose === 'greeting'
                    ? MOR_TECH_OTTER_3D_WAI_SRC
                    : pose === 'celebrating'
                      ? MOR_TECH_OTTER_3D_CHEER_SRC
                      : pose === 'encouraging'
                        ? MOR_TECH_OTTER_3D_HEART_SRC
                        : MOR_TECH_OTTER_3D_WAVING_SRC
                }
                x="12"
                y="10"
                width="108"
                height="108"
                preserveAspectRatio="xMidYMid meet"
              />
            )}
            {!webglReady &&
              isSpeaking &&
              pose !== 'greeting' &&
              pose !== 'celebrating' &&
              pose !== 'encouraging' && (
                <image
                  href={MOR_TECH_OTTER_3D_TALKING_SRC}
                  x="12"
                  y="10"
                  width="108"
                  height="108"
                  preserveAspectRatio="xMidYMid meet"
                  opacity="0"
                >
                  <animate
                    attributeName="opacity"
                    values="0;1;0.2;1;0.9;0.1;1;0"
                    dur="1.05s"
                    repeatCount="indefinite"
                  />
                </image>
              )}
          </g>
        </g>
      </svg>
      <div
        className={`pointer-events-none absolute inset-[6%] transition-opacity duration-200 ${
          webglReady ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <DoctorOtter3DCanvas
          pose={mapCardPoseTo3D(pose)}
          speaking={isSpeaking}
          energetic={isJoyful}
          onWebglReady={setWebglReady}
        />
      </div>
    </div>
  );
}
