import React from 'react';

export type AppleFaceIdGlyphState = 'idle' | 'scanning' | 'verified' | 'error';

export interface AppleFaceIdGlyphProps {
  state: AppleFaceIdGlyphState;
  size?: number;
  className?: string;
}

/**
 * Apple iPhone Face ID animated vector icon:
 * - idle / scanning: rounded 4-corner biometric brackets with minimalist face glyph & subtle sweep pulse
 * - verified: Apple Emerald (#30D158) circle + crisp checkmark spring burst
 * - error: Apple Coral Red (#FF453A) alert ring with gentle shake
 */
export function AppleFaceIdGlyph({
  state,
  size = 32,
  className = '',
}: AppleFaceIdGlyphProps) {
  const strokeColor =
    state === 'verified'
      ? '#30D158'
      : state === 'error'
        ? '#FF453A'
        : state === 'scanning'
          ? '#38BDF8'
          : '#94A3B8';

  if (state === 'verified') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        aria-label="Face ID Verified"
        data-testid="apple-faceid-glyph-verified"
        className={`shrink-0 ${className}`}
      >
        <circle
          cx="20"
          cy="20"
          r="17"
          stroke="#30D158"
          strokeWidth="2.8"
          fill="rgba(48, 209, 88, 0.16)"
        />
        <path
          d="M12.5 20.5L17.8 25.8L28 14.8"
          stroke="#30D158"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-label={state === 'error' ? 'Face ID Alert' : 'Apple-style Face ID'}
      data-testid={`apple-faceid-glyph-${state}`}
      className={`shrink-0 ${state === 'scanning' ? 'animate-pulse' : ''} ${className}`}
    >
      {/* 4 Rounded iPhone Face ID Corner Brackets */}
      <path
        d="M13 5H9.5C7.015 5 5 7.015 5 9.5V13"
        stroke={strokeColor}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M27 5H30.5C32.985 5 35 7.015 35 9.5V13"
        stroke={strokeColor}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M13 35H9.5C7.015 35 5 32.985 5 30.5V27"
        stroke={strokeColor}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M27 35H30.5C32.985 35 35 32.985 35 30.5V27"
        stroke={strokeColor}
        strokeWidth="2.8"
        strokeLinecap="round"
      />

      {/* Minimalist Eyes */}
      <line
        x1="14.5"
        y1="14"
        x2="14.5"
        y2="17.8"
        stroke={strokeColor}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <line
        x1="25.5"
        y1="14"
        x2="25.5"
        y2="17.8"
        stroke={strokeColor}
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Minimalist Nose Hook */}
      <path
        d="M20 14.2V21.5C20 22.3 19.4 22.8 18.6 22.8H18.2"
        stroke={strokeColor}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Smile (calm) or Neutral/Frown (error) */}
      {state === 'error' ? (
        <path
          d="M15 28.2C16.5 26.8 18.1 26.2 20 26.2C21.9 26.2 23.5 26.8 25 28.2"
          stroke={strokeColor}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M14.5 25.8C16 27.6 17.8 28.5 20 28.5C22.2 28.5 24 27.6 25.5 25.8"
          stroke={strokeColor}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
