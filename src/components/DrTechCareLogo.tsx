import React from 'react';

export interface DrTechCareLogoProps {
  /**
   * - `icon`: Glossy blue-teal rounded-square emblem (otter inside heart-ECG stethoscope)
   * - `full`: Complete vertical brand lockup (emblem + "หมอเทค" + "Dr.Tech.Care")
   */
  variant?: 'icon' | 'full';
  alt?: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  'data-testid'?: string;
}

export const DRTECHCARE_LOGO_ICON_SRC = '/logo-icon.png';
export const DRTECHCARE_LOGO_FULL_SRC = '/logo-full.png';

/**
 * Official หมอเทค Dr.Tech.Care Brand Logo component shared across Kiosk,
 * Staff/Admin/PT Portals, Patient Portal, Login, Splash, and Clinical PDF Reports.
 */
export function DrTechCareLogo({
  variant = 'icon',
  alt = 'หมอเทค Dr.Tech.Care',
  className = 'w-10 h-10',
  loading = 'eager',
  'data-testid': dataTestId,
}: DrTechCareLogoProps) {
  const src = variant === 'full' ? DRTECHCARE_LOGO_FULL_SRC : DRTECHCARE_LOGO_ICON_SRC;
  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      draggable={false}
      data-testid={dataTestId}
      className={`object-contain select-none shrink-0 ${className}`}
    />
  );
}
