import React from 'react';
import { Gamepad2, Sparkles } from 'lucide-react';
import { useUiStyleMode, type UiStyleMode } from '../lib/uiStyleMode';

export interface UiStyleModeToggleProps {
  lang?: 'th' | 'en' | 'cn';
  variant?: 'glass' | 'light';
  size?: 'sm' | 'md';
  className?: string;
}

export function getUiStyleToggleCopy(lang: 'th' | 'en' | 'cn', mode: UiStyleMode): {
  label: string;
  title: string;
  badge: string;
} {
  if (lang === 'en') {
    return mode === '8bit'
      ? {
          label: '8-Bit UI',
          badge: 'ON',
          title: '8-Bit Pixel UI active (click to switch to Modern UI)',
        }
      : {
          label: 'Modern UI',
          badge: '8-BIT',
          title: 'Modern UI active (click to switch to 8-Bit Pixel UI)',
        };
  }
  if (lang === 'cn') {
    return mode === '8bit'
      ? {
          label: '8-Bit 界面',
          badge: '开',
          title: '当前为 8-Bit 像素界面（点击切换现代界面）',
        }
      : {
          label: '现代界面',
          badge: '8-BIT',
          title: '当前为现代界面（点击切换 8-Bit 像素界面）',
        };
  }
  return mode === '8bit'
    ? {
        label: 'ธีม 8-Bit',
        badge: 'เปิดอยู่',
        title: 'กำลังใช้หน้าตา 8-Bit (กดเพื่อสลับเป็นโหมด Modern)',
      }
    : {
        label: 'ธีม Modern',
        badge: 'สลับ 8-Bit',
        title: 'กำลังใช้โหมด Modern (กดเพื่อสลับเป็นหน้าตา 8-Bit)',
      };
}

export function UiStyleModeToggle({
  lang = 'th',
  variant = 'glass',
  size = 'md',
  className = '',
}: UiStyleModeToggleProps) {
  const { uiStyle, is8Bit, toggleStyle } = useUiStyleMode();
  const copy = getUiStyleToggleCopy(lang, uiStyle);

  const baseTone =
    variant === 'glass'
      ? is8Bit
        ? 'btn-azure-sky text-white'
        : 'btn-azure-glass text-white'
      : is8Bit
        ? 'btn-azure-primary text-white'
        : 'btn-azure-soft text-[#0B2545]';

  const sizeClass =
    size === 'sm'
      ? 'h-9 px-3 rounded-xl text-xs font-extrabold gap-1.5'
      : 'h-11 sm:h-12 px-3.5 sm:px-4 rounded-2xl text-sm sm:text-base font-black gap-2';

  return (
    <button
      type="button"
      data-testid="ui-style-mode-toggle"
      data-ui-style-active={uiStyle}
      aria-pressed={is8Bit}
      title={copy.title}
      onClick={toggleStyle}
      className={`${baseTone} ${sizeClass} azure-btn-stagger-3 inline-flex items-center justify-center whitespace-nowrap cursor-pointer shrink-0 ${className}`}
    >
      {is8Bit ? (
        <Gamepad2 className={size === 'sm' ? 'h-4 w-4 shrink-0 icon-bounce-hover' : 'h-5 w-5 shrink-0 icon-bounce-hover'} aria-hidden="true" />
      ) : (
        <Sparkles className={size === 'sm' ? 'h-4 w-4 shrink-0 icon-spin-hover' : 'h-5 w-5 shrink-0 icon-spin-hover'} aria-hidden="true" />
      )}
      <span>{copy.label}</span>
      <span
        className={`px-1.5 py-0.5 text-[10px] sm:text-xs font-black tracking-wide uppercase ${
          variant === 'glass' || is8Bit
            ? 'bg-white/22 text-white border border-white/35'
            : 'bg-sky-200/70 text-[#0B2545] border border-sky-300'
        } ${is8Bit ? 'rounded-[2px]' : 'rounded-full'}`}
      >
        {copy.badge}
      </span>
    </button>
  );
}

