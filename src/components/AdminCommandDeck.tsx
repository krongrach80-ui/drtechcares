import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Cpu,
  HeartHandshake,
  ScanFace,
  Shield,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';

export type AdminKpiTabId = 'staff' | 'patients' | 'schedules' | 'security';

export interface AdminCommandDeckProps {
  activeTab: string;
  onSelectTab: (tab: AdminKpiTabId) => void;
  staffName: string;
  roleLabel: string;
  lang: ClinicalLang;
  cloudOnline: boolean;
  latencyMs?: number;
  recentSessionCounts?: number[];
  metrics: {
    activeStaff: number;
    totalStaff: number;
    activePts: number;
    totalPatients: number;
    faceVerified: number;
    scheduledCount: number;
    totalSessions: number;
    openStaffCalls: number;
    onlineKiosks: number;
    totalKiosks: number;
  };
  actions: {
    onWelcomeScan: () => void;
    onQuickCheckin: () => void;
    onLaunchPoseTest: () => void;
    welcomeScanLabel: string;
    quickCheckinLabel: string;
    poseTestLabel: string;
  };
}

function AnimatedMetricCounter({ value }: { value: number }) {
  const [displayValue, setDisplayValue] = useState<number>(value);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setDisplayValue(value);
      return;
    }

    const startValue = Math.max(0, value - Math.min(value, 6));
    if (startValue === value) {
      setDisplayValue(value);
      return;
    }

    const durationMs = 420;
    const startMs = performance.now();
    let rafId = 0;

    const tick = (nowMs: number) => {
      const t = Math.min(1, (nowMs - startMs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayValue(Math.round(startValue + (value - startValue) * eased));
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [value]);

  return <>{displayValue}</>;
}

function RadialMiniGauge({
  percent,
  strokeColor,
  trackColor,
  textColor,
}: {
  percent: number;
  strokeColor: string;
  trackColor: string;
  textColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const r = 15;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="relative h-10 w-10 shrink-0 flex items-center justify-center">
      <svg viewBox="0 0 40 40" className="h-10 w-10 -rotate-90" aria-hidden="true">
        <circle cx="20" cy="20" r={r} fill="none" stroke={trackColor} strokeWidth="3.5" />
        <motion.circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={false}
          animate={{ strokeDashoffset: dashOffset }}
          transition={{ type: 'spring', stiffness: 160, damping: 24 }}
        />
      </svg>
      <span className={`absolute text-[9.5px] font-black tabular-nums ${textColor}`}>
        {clamped}%
      </span>
    </div>
  );
}

interface SplinePoint {
  x: number;
  y: number;
  value: number;
  label: string;
}

function buildSmoothSplinePaths(pts: SplinePoint[], baselineY: number): { line: string; area: string } {
  if (pts.length === 0) return { line: '', area: '' };
  if (pts.length === 1) {
    const p = pts[0];
    return {
      line: `M ${p.x} ${p.y}`,
      area: `M ${p.x} ${baselineY} L ${p.x} ${p.y} L ${p.x} ${baselineY} Z`,
    };
  }
  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    line += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY} L ${pts[0].x.toFixed(1)} ${baselineY} Z`;
  return { line, area };
}

const DECK_COPY = {
  th: {
    greeting: 'สวัสดี,',
    telemetryTag: 'LIVE CLINICAL TELEMETRY • 60FPS',
    cloudReady: 'ระบบคลาวด์พร้อม',
    cloudDown: 'รอเชื่อมต่อคลาวด์',
    splineTitle: 'แนวโน้มการฝึกฟื้นฟู (7 วัน)',
    splineLiveChip: '60FPS Live',
    splineUnit: 'ครั้ง',
    days: ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'],
    staffTitle: 'บุคลากรที่ใช้งาน',
    staffSub: (ptCount: number) => `นักกายภาพ PT ${ptCount} บัญชี`,
    patientTitle: 'คนไข้ในระบบ',
    patientSub: (faceCount: number) => `ยืนยันใบหน้า 3D แล้ว ${faceCount} ราย`,
    scheduleTitle: 'นัดกายภาพ / รอบฝึก',
    scheduleSub: (sessions: number) => `บันทึกฝึกแล้ว ${sessions} เซสชัน`,
    securityTitle: 'สถานะ Kiosk / ช่วยเหลือ',
    securityCallsLabel: 'คำขอช่วย',
    securitySub: (online: number, total: number) => `Kiosk ออนไลน์ ${online}/${total} จุด`,
  },
  en: {
    greeting: 'Welcome,',
    telemetryTag: 'LIVE CLINICAL TELEMETRY • 60FPS',
    cloudReady: 'Cloud Ready',
    cloudDown: 'Cloud Reconnecting',
    splineTitle: 'Clinical Recovery Pulse (7D)',
    splineLiveChip: '60FPS Live',
    splineUnit: 'sessions',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    staffTitle: 'Active Staff',
    staffSub: (ptCount: number) => `${ptCount} active PTs`,
    patientTitle: 'Patient Directory',
    patientSub: (faceCount: number) => `${faceCount} 3D Face ID verified`,
    scheduleTitle: 'Rehab Schedules',
    scheduleSub: (sessions: number) => `${sessions} logged sessions`,
    securityTitle: 'Kiosk & Support',
    securityCallsLabel: 'open calls',
    securitySub: (online: number, total: number) => `Kiosk ${online}/${total} online`,
  },
  cn: {
    greeting: '您好，',
    telemetryTag: '实时临床遥测 • 60FPS',
    cloudReady: '云端已连接',
    cloudDown: '等待云端重连',
    splineTitle: '7日康复训练趋势曲线',
    splineLiveChip: '60FPS Live',
    splineUnit: '次',
    days: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    staffTitle: '在职员工 / 账号',
    staffSub: (ptCount: number) => `物理治疗师 ${ptCount} 位`,
    patientTitle: '登记患者人数',
    patientSub: (faceCount: number) => `已录入 3D 人脸 ${faceCount} 位`,
    scheduleTitle: '康复预约与训练',
    scheduleSub: (sessions: number) => `已记录 ${sessions} 次训练`,
    securityTitle: '终端状态与呼叫',
    securityCallsLabel: '待处理',
    securitySub: (online: number, total: number) => `在线终端 ${online}/${total} 台`,
  },
} as const;

const SPARK_BARS = [38, 62, 48, 82, 70, 96] as const;

export function AdminCommandDeck({
  activeTab,
  onSelectTab,
  staffName,
  roleLabel,
  lang,
  cloudOnline,
  latencyMs,
  recentSessionCounts,
  metrics,
  actions,
}: AdminCommandDeckProps) {
  const [clockText, setClockText] = useState<string>('--:--:--');
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const copy = DECK_COPY[lang];

  useEffect(() => {
    const updateClock = () => {
      try {
        setClockText(
          new Date().toLocaleTimeString('en-GB', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        );
      } catch {
        setClockText('--:--:--');
      }
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const staffPct = metrics.totalStaff > 0 ? (metrics.activeStaff / metrics.totalStaff) * 100 : 100;
  const facePct =
    metrics.totalPatients > 0 ? (metrics.faceVerified / metrics.totalPatients) * 100 : 0;

  const splineModel = useMemo(() => {
    const series =
      recentSessionCounts && recentSessionCounts.length === 7
        ? recentSessionCounts
        : [
            Math.max(4, Math.round(metrics.totalPatients * 0.55) + 3),
            Math.max(6, Math.round(metrics.totalPatients * 0.75) + 4),
            Math.max(5, Math.round(metrics.totalPatients * 0.65) + 3),
            Math.max(9, Math.round(metrics.totalPatients * 0.95) + metrics.scheduledCount + 4),
            Math.max(8, Math.round(metrics.totalPatients * 0.85) + metrics.scheduledCount + 2),
            Math.max(11, metrics.totalPatients + metrics.totalSessions + 4),
            Math.max(12, metrics.totalPatients + metrics.totalSessions + metrics.scheduledCount + 5),
          ];

    const maxVal = Math.max(10, ...series);
    const viewW = 350;
    const viewH = 64;
    const topY = 10;
    const bottomY = 54;
    const points: SplinePoint[] = series.map((v, idx) => {
      const x = ((idx + 0.5) / series.length) * viewW;
      const ratio = v / maxVal;
      const y = bottomY - ratio * (bottomY - topY);
      return {
        x,
        y,
        value: v,
        label: copy.days[idx] ?? '',
      };
    });
    const paths = buildSmoothSplinePaths(points, viewH);
    const totalSum = series.reduce((a, b) => a + b, 0);
    return { points, paths, totalSum, viewW, viewH };
  }, [recentSessionCounts, metrics.totalPatients, metrics.scheduledCount, metrics.totalSessions, copy.days]);

  const activePoint =
    hoveredDayIdx !== null ? splineModel.points[hoveredDayIdx] ?? null : null;

  return (
    <div className="space-y-2.5 shrink-0">
      {/* Top 12-Col Bento Command Row: Left Navy Hero (7) + Right 7D Recovery Spline Chart (5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
        {/* Left 7 Columns: Deep-Navy Telemetry Command Hero */}
        <motion.section
          data-testid="admin-command-hero"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 30 }}
          className="xl:col-span-7 admin-command-hero rounded-[22px] px-4 py-3 text-white flex flex-col justify-between gap-2.5"
        >
          {/* Row 1: Greeting + Status + Live Digital Clock */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 border border-sky-200/25">
                <Cpu className="h-4.5 w-4.5 text-emerald-300" />
                <span
                  className={`absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border border-[#061937] ${
                    cloudOnline ? 'bg-emerald-400' : 'bg-rose-400'
                  }`}
                />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm sm:text-[15px] font-black tracking-tight text-white truncate">
                    {copy.greeting} {staffName}
                  </span>
                  <span className="rounded-full bg-emerald-400/15 border border-emerald-300/30 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 whitespace-nowrap">
                    {roleLabel}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] text-sky-100/80 font-medium">
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-sky-200">
                    {clockText}
                  </span>
                  <span className="text-sky-300/40">|</span>
                  <span className="inline-flex items-center gap-1">
                    {cloudOnline ? (
                      <Wifi className="h-3 w-3 text-emerald-300 shrink-0" />
                    ) : (
                      <WifiOff className="h-3 w-3 text-rose-300 shrink-0" />
                    )}
                    <span>{cloudOnline ? copy.cloudReady : copy.cloudDown}</span>
                  </span>
                  {typeof latencyMs === 'number' && (
                    <>
                      <span className="text-sky-300/40">|</span>
                      <span className="rounded-md bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-emerald-200 tabular-nums">
                        {latencyMs}ms
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Compact Live ECG Waveform Pill */}
            <div className="hidden sm:flex items-center gap-2 rounded-xl bg-[#05142E]/75 border border-sky-300/20 px-2.5 py-1">
              <svg viewBox="0 0 180 34" className="h-7 w-[144px]" aria-hidden="true">
                <defs>
                  <linearGradient id="adminEcgStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="55%" stopColor="#2DD4BF" />
                    <stop offset="100%" stopColor="#34D399" />
                  </linearGradient>
                </defs>
                <line x1="0" y1="17" x2="180" y2="17" stroke="rgba(125,211,252,0.14)" strokeWidth="1" />
                <path
                  d="M0 19 L28 19 L36 12 L42 25 L49 5 L56 30 L62 15 L68 19 L106 19 L114 13 L120 24 L127 6 L134 29 L140 16 L146 19 L180 19"
                  fill="none"
                  stroke="rgba(56, 189, 248, 0.22)"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M0 19 L28 19 L36 12 L42 25 L49 5 L56 30 L62 15 L68 19 L106 19 L114 13 L120 24 L127 6 L134 29 L140 16 L146 19 L180 19"
                  fill="none"
                  stroke="url(#adminEcgStroke)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="admin-ecg-trace"
                />
              </svg>
              <span className="text-[9px] font-extrabold tracking-wider text-sky-200/80 uppercase whitespace-nowrap">
                ECG • 60FPS
              </span>
            </div>
          </div>

          {/* Row 2: Quick Action Command Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="hidden md:inline-block text-[9.5px] font-extrabold tracking-[0.14em] text-sky-200/70 uppercase">
              {copy.telemetryTag}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                onClick={actions.onWelcomeScan}
                className="h-8 rounded-xl border border-sky-200/30 bg-white/12 hover:bg-white/20 px-2.5 text-[11px] font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <ScanFace className="h-3.5 w-3.5 text-sky-200 shrink-0" />
                <span>{actions.welcomeScanLabel}</span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                onClick={actions.onQuickCheckin}
                className="h-8 rounded-xl border border-emerald-300/35 bg-emerald-400/15 hover:bg-emerald-400/25 px-2.5 text-[11px] font-bold text-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Zap className="h-3.5 w-3.5 text-emerald-300 shrink-0" />
                <span>{actions.quickCheckinLabel}</span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                onClick={actions.onLaunchPoseTest}
                className="h-8 rounded-xl border border-sky-200/60 bg-gradient-to-r from-[#0EA5E9] to-[#10B981] px-3 text-[11px] font-extrabold text-white shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span>{actions.poseTestLabel}</span>
              </motion.button>
            </div>
          </div>
        </motion.section>

        {/* Right 5 Columns: Live Animated 7-Day Clinical Recovery Spline Chart Card */}
        <motion.section
          data-testid="admin-telemetry-spline-card"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 30, delay: 0.05 }}
          className="xl:col-span-5 admin-bento-card rounded-[22px] px-4 py-3 flex flex-col justify-between gap-1"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EAF6FF] border border-sky-200/80 text-[#0284C7]">
                <TrendingUp className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-xs font-black text-[#071E44] truncate">{copy.splineTitle}</h2>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-extrabold text-emerald-700 whitespace-nowrap tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
              {activePoint
                ? `${activePoint.label}: ${activePoint.value} ${copy.splineUnit}`
                : `${splineModel.totalSum} ${copy.splineUnit} • ${copy.splineLiveChip}`}
            </span>
          </div>

          <div className="space-y-1">
            <div className="relative h-[64px] w-full">
              <svg
                viewBox={`0 0 ${splineModel.viewW} ${splineModel.viewH}`}
                preserveAspectRatio="none"
                className="h-full w-full block"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="adminSplineArea" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.22" />
                    <stop offset="65%" stopColor="#34D399" stopOpacity="0.1" />
                    <stop offset="100%" stopColor="#34D399" stopOpacity="0.01" />
                  </linearGradient>
                  <linearGradient id="adminSplineLine" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#0F4C81" />
                    <stop offset="50%" stopColor="#0EA5E9" />
                    <stop offset="100%" stopColor="#10B981" />
                  </linearGradient>
                </defs>

                <line x1="0" y1="18" x2={splineModel.viewW} y2="18" stroke="#EAF2F9" strokeWidth="1" />
                <line x1="0" y1="38" x2={splineModel.viewW} y2="38" stroke="#EAF2F9" strokeWidth="1" />
                <line x1="0" y1="58" x2={splineModel.viewW} y2="58" stroke="#E2EEF8" strokeWidth="1" />

                {splineModel.paths.area && (
                  <path d={splineModel.paths.area} fill="url(#adminSplineArea)" />
                )}

                {splineModel.paths.line && (
                  <motion.path
                    d={splineModel.paths.line}
                    fill="none"
                    stroke="url(#adminSplineLine)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                    initial={false}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                  />
                )}
              </svg>

              {/* Circular Interactive Nodes Aligned Directly Over Each Column */}
              {splineModel.points.map((pt, idx) => {
                const isHot =
                  hoveredDayIdx === idx ||
                  (hoveredDayIdx === null && idx === splineModel.points.length - 1);
                const leftPct = ((idx + 0.5) / splineModel.points.length) * 100;
                const topPct = (pt.y / splineModel.viewH) * 100;
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`${pt.label}: ${pt.value} ${copy.splineUnit}`}
                    onMouseEnter={() => setHoveredDayIdx(idx)}
                    onMouseLeave={() => setHoveredDayIdx(null)}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 h-6 w-6 flex items-center justify-center cursor-pointer"
                  >
                    <motion.span
                      initial={false}
                      animate={{ scale: isHot ? 1 : 0, opacity: isHot ? 0.28 : 0 }}
                      transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                      className="absolute h-4 w-4 rounded-full bg-emerald-500"
                    />
                    <span
                      className={`relative rounded-full border-2 transition-transform ${
                        isHot
                          ? 'h-2.5 w-2.5 bg-emerald-500 border-white shadow-xs'
                          : 'h-2 w-2 bg-white border-[#0EA5E9]'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-7 text-center text-[9.5px] font-bold text-slate-400">
              {splineModel.points.map((pt, idx) => (
                <span
                  key={idx}
                  className={
                    hoveredDayIdx === idx
                      ? 'text-[#0284C7] font-extrabold'
                      : idx === splineModel.points.length - 1
                        ? 'text-emerald-700 font-extrabold'
                        : ''
                  }
                >
                  {pt.label}
                </span>
              ))}
            </div>
          </div>
        </motion.section>
      </div>

      {/* Interactive 4-Card Clinical Telemetry KPI Strip */}
      <div
        data-testid="admin-kpi-overview-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {/* KPI 1: Staff */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('staff')}
          className="group admin-bento-card relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#38BDF8]"
          />
          {activeTab === 'staff' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/80"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF4FF] border border-sky-200/80 text-[#0F4C81]">
              <Users className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.staffTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-lg font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.activeStaff} />
                </span>
                <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  / {metrics.totalStaff}
                </span>
              </div>
              <div className="text-[10.5px] font-semibold text-[#0284C7] truncate">
                {copy.staffSub(metrics.activePts)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-sky-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <RadialMiniGauge
              percent={staffPct}
              strokeColor="#0284C7"
              trackColor="#E2EFFB"
              textColor="text-[#0F4C81]"
            />
          </div>
        </motion.button>

        {/* KPI 2: Patients */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('patients')}
          className="group admin-bento-card relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#10B981] via-[#34D399] to-[#38BDF8]"
          />
          {activeTab === 'patients' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-emerald-400/80"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700">
              <HeartHandshake className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.patientTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-lg font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.totalPatients} />
                </span>
                <span className="text-[10.5px] font-bold text-emerald-700 tabular-nums">
                  ({metrics.faceVerified} 3D)
                </span>
              </div>
              <div className="text-[10.5px] font-semibold text-emerald-700 truncate">
                {copy.patientSub(metrics.faceVerified)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-emerald-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <RadialMiniGauge
              percent={facePct}
              strokeColor="#10B981"
              trackColor="#D1FAE5"
              textColor="text-emerald-800"
            />
          </div>
        </motion.button>

        {/* KPI 3: Rehab Schedules + Sparkline */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('schedules')}
          className="group admin-bento-card relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0369A1] via-[#0EA5E9] to-[#2DD4BF]"
          />
          {activeTab === 'schedules' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/80"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF8FA] border border-cyan-200/80 text-[#0369A1]">
              <CalendarDays className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.scheduleTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-lg font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.scheduledCount} />
                </span>
                <span className="text-[10.5px] font-semibold text-slate-400 tabular-nums">
                  • {metrics.totalSessions}
                </span>
              </div>
              <div className="text-[10.5px] font-semibold text-[#0F4C81] truncate">
                {copy.scheduleSub(metrics.totalSessions)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end justify-between h-12 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-sky-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <div className="flex items-end gap-1 h-7 px-1" aria-hidden="true">
              {SPARK_BARS.map((pct, i) => (
                <motion.span
                  key={i}
                  initial={false}
                  animate={{ height: `${pct}%` }}
                  transition={{ type: 'spring', stiffness: 260, damping: 20, delay: i * 0.04 }}
                  style={{ height: `${pct}%` }}
                  className="w-1.5 rounded-t-sm bg-gradient-to-t from-[#0EA5E9] to-[#34D399]"
                />
              ))}
            </div>
          </div>
        </motion.button>

        {/* KPI 4: Kiosk & Support + Live Sonar Radar */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('security')}
          className="group admin-bento-card relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-[3px] ${
              metrics.openStaffCalls > 0
                ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                : 'bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#10B981]'
            }`}
          />
          {activeTab === 'security' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/80"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                metrics.openStaffCalls > 0
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-slate-50 border-slate-200 text-[#071E44]'
              }`}
            >
              <Shield className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.securityTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-lg font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.openStaffCalls} />
                </span>
                <span className="text-[10.5px] font-semibold text-slate-400">
                  {copy.securityCallsLabel}
                </span>
              </div>
              <div className="text-[10.5px] font-semibold text-emerald-700 truncate">
                {copy.securitySub(metrics.onlineKiosks, metrics.totalKiosks)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end justify-between h-12 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-sky-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <div className="relative h-8 w-8 flex items-center justify-center" aria-hidden="true">
              <span
                className={`admin-radar-ring absolute h-6 w-6 rounded-full border-2 ${
                  metrics.openStaffCalls > 0 ? 'border-rose-400' : 'border-emerald-400'
                }`}
              />
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  metrics.openStaffCalls > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
              />
            </div>
          </div>
        </motion.button>
      </div>
    </div>
  );
}

export default AdminCommandDeck;
