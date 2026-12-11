import React, { memo } from 'react';
import { MotionConfig, motion } from 'framer-motion';

export const OTTER_RIG_TAIL_SRC = '/mascot/rig/otter-rig-tail.png';
export const OTTER_RIG_BODY_SRC = '/mascot/rig/otter-rig-body.png';
export const OTTER_RIG_ARM_RIGHT_SRC = '/mascot/rig/otter-rig-arm-right.png';
export const OTTER_RIG_ARM_LEFT_SRC = '/mascot/rig/otter-rig-arm-left.png';
export const OTTER_RIG_HEAD_SRC = '/mascot/rig/otter-rig-head.png';
export const OTTER_RIG_HEAD_TALK_SRC = '/mascot/rig/otter-rig-head-talk.png';
export const OTTER_RIG_HEAD_BLINK_SRC = '/mascot/rig/otter-rig-head-blink.png';

/** Exact anatomical joint pivot origins calibrated to the 318x420 rig canvas. */
export const OTTER_RIG_PIVOTS = {
  root: '50% 95%',
  tail: '69.18% 84.52%',
  body: '50% 72%',
  armRight: '24.53% 44.76%',
  armLeft: '64.78% 48.57%',
  head: '49.69% 40.95%',
} as const;

export interface DoctorOtterLiveRigProps {
  /** Enables natural multi-syllable mouth lip-sync and expressive speaking head nods. */
  speaking?: boolean;
  /** Amplifies gesture arc and bounce amplitude for the full-screen welcome showcase. */
  energetic?: boolean;
  /** Optional `data-testid` applied to the speaking mouth layer (used by welcome intro tests). */
  mouthTestId?: string;
  /** Optional accessible alt text on the base character frame. */
  altText?: string;
  /** Additional classes applied to the root rig wrapper. */
  className?: string;
}

/**
 * Hierarchical 7-part Live2D/Spine2D-style GPU anime puppet rig for Doctor Nong MorTech.
 * Drives independent joint kinematics for tail wagging, chest breathing, shoulder-pivoted
 * right-arm waving, left-arm patient-record clipboard counter-gestures, neck-pivoted head
 * tilting and nodding, realistic 140ms anime eye blinks, and 60FPS speaking mouth lip-sync.
 */
export const DoctorOtterLiveRig = memo(function DoctorOtterLiveRig({
  speaking = false,
  energetic = false,
  mouthTestId = 'otter-rig-mouth-layer',
  altText = 'น้องหมอเทค คุณหมอนากทะเล 3 มิติ',
  className = '',
}: DoctorOtterLiveRigProps) {
  return (
    <MotionConfig reducedMotion="never">
      <div
        data-testid="doctor-otter-live-rig"
        data-rig-speaking={speaking ? 'true' : 'false'}
        className={`relative h-full w-full select-none pointer-events-none ${className}`}
      >
        {/* Root Skeletal Container: flat 2D stacking prevents Z-buffer clipping over head/mouth */}
        <motion.div
          className="relative h-full w-full"
          style={{
            isolation: 'isolate',
            transformOrigin: OTTER_RIG_PIVOTS.root,
            willChange: 'transform',
          }}
          animate={
            energetic
              ? {
                  rotateZ: [-2.2, 2.4, -2.2],
                  y: [0, -5, 0, -3, 0],
                  scaleX: [1.01, 0.985, 1.01],
                  scaleY: [0.99, 1.02, 0.99],
                }
              : {
                  rotateZ: [-1.4, 1.6, -1.4],
                  y: [0, -2.5, 0],
                }
          }
          transition={{
            duration: energetic ? 2.2 : 2.6,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
        >
          {/* Layer 1 (Back): Fluffy Tail Wagging From Hip Socket */}
          <motion.img
            data-testid="otter-rig-tail"
            src={OTTER_RIG_TAIL_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.tail,
              willChange: 'transform',
            }}
            animate={{
              rotate: energetic ? [-12, 16, -10, 14, -12] : [-10, 13, -10],
            }}
            transition={{
              duration: energetic ? 1.15 : 1.5,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Layer 2 (Back-Socket): Right Waving Arm Pivoting Cleanly Behind Lapel Shoulder */}
          <motion.img
            data-testid="otter-rig-arm-right"
            src={OTTER_RIG_ARM_RIGHT_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.armRight,
              willChange: 'transform',
            }}
            animate={{
              rotate: energetic ? [-15, 18, -12, 17, -15] : [-12, 15, -12],
            }}
            transition={{
              duration: energetic ? 0.92 : 1.18,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Layer 3 (Mid): Clean Inpainted Doctor Torso (Scrubs + White Lab Coat + Stethoscope + Legs) */}
          <motion.img
            data-testid="otter-rig-body"
            src={OTTER_RIG_BODY_SRC}
            alt={altText}
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.body,
              willChange: 'transform',
            }}
            animate={{
              scaleY: [1, 1.02, 1],
              scaleX: [1, 1.012, 1],
            }}
            transition={{
              duration: 2.2,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Layer 4 (Front): Left Forearm + Patient-Record Clipboard Subtle Counter-Gesture */}
          <motion.img
            data-testid="otter-rig-arm-left"
            src={OTTER_RIG_ARM_LEFT_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.armLeft,
              willChange: 'transform',
            }}
            animate={{
              rotate: energetic ? [-6, 4, -5, 3, -6] : [-4.5, 3, -4.5],
            }}
            transition={{
              duration: 1.55,
              delay: 0.12,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
          />

          {/* Layer 5 (Top Child): Articulated 3D Head With Tilts, Nods, Anime Eye Blinks & Lip-Sync */}
          <motion.div
            data-testid="otter-rig-head"
            className="pointer-events-none absolute inset-0 z-[5]"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.head,
              transformPerspective: 900,
              willChange: 'transform',
            }}
            animate={{
              rotateZ: energetic ? [-6.5, 6, -4.5, 6.5, -6.5] : [-4.5, 4.5, -4.5],
              rotateY: energetic ? [-9, 9, -7, 8, -9] : [-6, 6, -6],
              rotateX: speaking ? [0, 6, -3, 5, 0] : [0, 3, 0],
              y: speaking ? [0, 3.5, -2, 2.5, 0] : [0, 1.5, 0],
            }}
            transition={{
              duration: energetic ? 2.4 : 2.9,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
          >
            {/* Base Open-Eyes Head Frame */}
            <img
              src={OTTER_RIG_HEAD_SRC}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none relative z-[1] h-full w-full select-none object-contain object-bottom"
            />

            {/* 60FPS Pixel-Aligned Speaking Mouth Layer (Lower Muzzle Only) */}
            {speaking && (
              <motion.img
                data-testid={mouthTestId}
                src={OTTER_RIG_HEAD_TALK_SRC}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 1, 0.2, 1, 0.88, 0.06, 1, 0.35, 1, 0] }}
                transition={{
                  duration: 1.15,
                  times: [0, 0.1, 0.22, 0.34, 0.48, 0.6, 0.72, 0.82, 0.92, 1],
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
              />
            )}

            {/* Realistic Quick Anime Eyelid Blink Layer (Upper Eyes Only) */}
            <motion.img
              data-testid="otter-rig-blink-layer"
              src={OTTER_RIG_HEAD_BLINK_SRC}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 0, 1, 0, 0, 1, 0, 0] }}
              transition={{
                duration: 3.4,
                times: [0, 0.42, 0.45, 0.48, 0.84, 0.87, 0.9, 1],
                repeat: Infinity,
                ease: 'easeInOut',
              }}
            />
          </motion.div>
        </motion.div>
      </div>
    </MotionConfig>
  );
});

export default DoctorOtterLiveRig;

