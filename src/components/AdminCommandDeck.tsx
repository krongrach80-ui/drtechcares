import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Cpu,
  HeartHandshake,
  Monitor,
  ScanFace,
  Shield,
  TrendingUp,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import { AzureNeuralCanvas } from './AzureNeuralCanvas';

export type AdminKpiTabId = 'staff' | 'patients' | 'schedules' | 'security';
type TelemetryChartMode = 'trend' | 'biometric' | 'kiosk';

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

    const startValue = Math.max(0, value - Math.min(value, 8));
    if (startValue === value) {
      setDisplayValue(value);
      return;
    }

    const durationMs = 460;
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
  const r = 16;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="relative h-11 w-11 shrink-0 flex items-center justify-center">
      <svg viewBox="0 0 42 42" className="h-11 w-11 -rotate-90" aria-hidden="true">
        <circle cx="21" cy="21" r={r} fill="none" stroke={trackColor} strokeWidth="3.8" />
        <motion.circle
          cx="21"
          cy="21"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3.8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={false}
          animate={{ strokeDashoffset: dashOffset }}
          transition={{ type: 'spring', stiffness: 150, damping: 22 }}
        />
      </svg>
      <span className={`absolute text-[10px] font-black tabular-nums ${textColor}`}>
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

function resolveShiftInfo(hour: number, lang: ClinicalLang): { greeting: string; shift: string } {
  if (hour >= 5 && hour < 12) {
    return lang === 'en'
      ? { greeting: 'Good morning,', shift: 'Morning Shift' }
      : lang === 'cn'
        ? { greeting: '早上好，', shift: '早班运行中' }
        : { greeting: 'สวัสดีช่วงเช้า,', shift: 'เวรเช้าคลินิก' };
  }
  if (hour >= 12 && hour < 17) {
    return lang === 'en'
      ? { greeting: 'Good afternoon,', shift: 'Afternoon Shift' }
      : lang === 'cn'
        ? { greeting: '下午好，', shift: '午班运行中' }
        : { greeting: 'สวัสดีช่วงบ่าย,', shift: 'เวรบ่ายคลินิก' };
  }
  return lang === 'en'
    ? { greeting: 'Good evening,', shift: 'Evening Shift' }
    : lang === 'cn'
      ? { greeting: '晚上好，', shift: '晚班值守中' }
      : { greeting: 'สวัสดีช่วงเย็น,', shift: 'เวรเย็นคลินิก' };
}

const DECK_COPY = {
  th: {
    cloudReady: 'คลาวด์พร้อม',
    cloudDown: 'รอเชื่อมต่อ',
    oscLabel: 'BIO-ENGINE • 60FPS',
    oscSub: 'ECG + ROM DUAL TELEMETRY',
    chartTabs: { trend: '7 วัน', biometric: 'ใบหน้า 3D', kiosk: 'Kiosk' },
    chartTitles: {
      trend: 'แนวโน้มการฝึกฟื้นฟู (7 วัน)',
      biometric: 'ความครอบคลุมยืนยันตัวตน 3D',
      kiosk: 'สถานะเครื่อง Kiosk เรียลไทม์',
    },
    splineUnit: 'ครั้ง',
    days: ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'],
    bioFaceLabel: 'ยืนยันใบหน้า 3D',
    bioStaffLabel: 'บุคลากรออนไลน์',
    kioskReadyLabel: 'ความพร้อมสถานี Kiosk',
    kioskNodes: ['OPD-1', 'REH-2', 'NEU-3', 'GER-4', 'VIP-5', 'AI-6'],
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
    cloudReady: 'Cloud Ready',
    cloudDown: 'Reconnecting',
    oscLabel: 'BIO-ENGINE • 60FPS',
    oscSub: 'ECG + ROM DUAL TELEMETRY',
    chartTabs: { trend: '7D Pulse', biometric: '3D Face', kiosk: 'Kiosk' },
    chartTitles: {
      trend: 'Clinical Recovery Pulse (7D)',
      biometric: '3D Biometric Coverage',
      kiosk: 'Live Kiosk Telemetry',
    },
    splineUnit: 'sessions',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    bioFaceLabel: '3D Face Verified',
    bioStaffLabel: 'Active Staff',
    kioskReadyLabel: 'Kiosk Fleet Readiness',
    kioskNodes: ['OPD-1', 'REH-2', 'NEU-3', 'GER-4', 'VIP-5', 'AI-6'],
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
    cloudReady: '云端在线',
    cloudDown: '重连中',
    oscLabel: 'BIO-ENGINE • 60FPS',
    oscSub: '心电 + 关节双通道遥测',
    chartTabs: { trend: '7日趋势', biometric: '3D人脸', kiosk: '终端' },
    chartTitles: {
      trend: '7日康复训练趋势曲线',
      biometric: '3D 生物识别覆盖率',
      kiosk: 'Kiosk 实时负载状态',
    },
    splineUnit: '次',
    days: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    bioFaceLabel: '已录入 3D 人脸',
    bioStaffLabel: '在职账号比例',
    kioskReadyLabel: '终端在线就绪度',
    kioskNodes: ['OPD-1', 'REH-2', 'NEU-3', 'GER-4', 'VIP-5', 'AI-6'],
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

const SPARK_BARS = [42, 68, 52, 86, 74, 98] as const;
const EQ_DELAYS = ['0s', '0.18s', '0.36s', '0.12s', '0.28s'] as const;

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
  const [shiftHour, setShiftHour] = useState<number>(14);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<TelemetryChartMode>('trend');
  const copy = DECK_COPY[lang];

  useEffect(() => {
    const updateClock = () => {
      try {
        const now = new Date();
        setShiftHour(now.getHours());
        setClockText(
          now.toLocaleTimeString('en-GB', {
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

  const shiftInfo = resolveShiftInfo(shiftHour, lang);
  const staffPct = metrics.totalStaff > 0 ? Math.round((metrics.activeStaff / metrics.totalStaff) * 100) : 100;
  const facePct =
    metrics.totalPatients > 0 ? Math.round((metrics.faceVerified / metrics.totalPatients) * 100) : 0;
  const kioskPct =
    metrics.totalKiosks > 0 ? Math.round((metrics.onlineKiosks / metrics.totalKiosks) * 100) : 100;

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
    const viewH = 68;
    const topY = 12;
    const bottomY = 58;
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

  const activePointIdx = hoveredDayIdx ?? splineModel.points.length - 1;
  const activePoint = splineModel.points[activePointIdx] ?? null;

  return (
    <div className="space-y-2.5 shrink-0">
      {/* Top 12-Col Flagship Asymmetric Bento Cockpit */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
        {/* Left 7 Columns: Living Neural Constellation Telemetry Command Hero */}
        <motion.section
          data-testid="admin-command-hero"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 340, damping: 28 }}
          className="xl:col-span-7 admin-command-hero relative overflow-hidden rounded-[22px] px-4 py-3 text-white flex flex-col justify-between gap-2.5"
        >
          {/* Living 60FPS Sky-Mint Neural Constellation Backdrop (Zero glare on text) */}
          <AzureNeuralCanvas nodeCount={20} className="opacity-65" />

          {/* Row 1: Orbital Core + Shift Greeting + Sculpted Clock Pod */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#072146]/90 border border-sky-300/30 shadow-md">
                <svg
                  viewBox="0 0 44 44"
                  className="admin-orb-spin pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                >
                  <circle
                    cx="22"
                    cy="22"
                    r="19"
                    fill="none"
                    stroke="rgba(52, 211, 153, 0.55)"
                    strokeWidth="1.5"
                    strokeDasharray="6 6"
                  />
                </svg>
                <Cpu className="h-5 w-5 text-emerald-300" />
                <span
                  className={`absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#061937] ${cloudOnline ? 'bg-emerald-400' : 'bg-rose-400'
                    }`}
                />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[15px] font-black tracking-tight text-white truncate">
                    {shiftInfo.greeting} {staffName}
                  </span>
                  <span className="rounded-full bg-emerald-400/18 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 whitespace-nowrap">
                    {roleLabel}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] text-sky-100/85 font-semibold">
                  <span className="inline-flex items-center gap-1 text-sky-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-sky-300 shrink-0" />
                    {shiftInfo.shift}
                  </span>
                  <span className="text-sky-300/35">|</span>
                  <span className="inline-flex items-center gap-1">
                    {cloudOnline ? (
                      <Wifi className="h-3 w-3 text-emerald-300 shrink-0" />
                    ) : (
                      <WifiOff className="h-3 w-3 text-rose-300 shrink-0" />
                    )}
                    <span>{cloudOnline ? copy.cloudReady : copy.cloudDown}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Live Digital Telemetry Clock Pod */}
            <div className="flex items-center gap-2 rounded-xl bg-[#041229]/80 border border-sky-300/25 px-3 py-1.5 shrink-0">
              <div className="flex items-end gap-[2.5px] h-4" aria-hidden="true">
                {EQ_DELAYS.map((delay, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: delay }}
                    className="admin-eq-bar w-[2.5px] h-full rounded-full bg-gradient-to-t from-[#38BDF8] to-[#34D399]"
                  />
                ))}
              </div>
              <div className="font-mono text-xs font-black tracking-wider text-white tabular-nums">
                {clockText}
              </div>
              {typeof latencyMs === 'number' && (
                <span className="rounded-md bg-emerald-400/18 border border-emerald-300/30 px-1.5 py-0.5 font-mono text-[9.5px] font-extrabold text-emerald-200 tabular-nums">
                  {latencyMs}ms
                </span>
              )}
            </div>
          </div>

          {/* Row 2: Dual-Channel Live Oscilloscope + Magnetic Quick Command Launchpad */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            {/* Dual-Channel Bio-Oscilloscope (Cyan ECG + Mint ROM Wave) */}
            <div className="hidden sm:flex items-center gap-2.5 rounded-xl bg-[#041229]/80 border border-sky-300/20 px-2.5 py-1.5 min-w-[225px]">
              <svg viewBox="0 0 180 32" className="h-7 w-[142px]" aria-hidden="true">
                <defs>
                  <linearGradient id="adminEcgStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="55%" stopColor="#2DD4BF" />
                    <stop offset="100%" stopColor="#34D399" />
                  </linearGradient>
                </defs>
                <line x1="0" y1="16" x2="180" y2="16" stroke="rgba(125,211,252,0.12)" strokeWidth="1" />
                {/* Channel 2: Soft Mint ROM Sine Bio-Wave */}
                <path
                  d="M0 22 Q 22 10, 45 20 T 90 18 T 135 20 T 180 18"
                  fill="none"
                  stroke="rgba(52, 211, 153, 0.55)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  className="admin-rom-wave"
                />
                {/* Channel 1: Cyan-Mint ECG Trace */}
                <path
                  d="M0 17 L28 17 L36 10 L42 24 L49 4 L56 28 L62 14 L68 17 L106 17 L114 11 L120 23 L127 5 L134 27 L140 15 L146 17 L180 17"
                  fill="none"
                  stroke="url(#adminEcgStroke)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="admin-ecg-trace"
                />
              </svg>
              <div className="leading-tight">
                <div className="text-[9px] font-black tracking-wider text-emerald-300 uppercase">
                  {copy.oscLabel}
                </div>
                <div className="text-[8px] font-bold tracking-wider text-sky-200/65 uppercase">
                  {copy.oscSub}
                </div>
              </div>
            </div>

            {/* Magnetic Quick Command Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.04 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 460, damping: 26 }}
                onClick={actions.onWelcomeScan}
                className="btn-tactile h-8.5 rounded-xl border border-sky-200/35 bg-white/12 hover:bg-white/22 px-3 text-[11px] font-bold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <ScanFace className="h-3.5 w-3.5 text-sky-200 shrink-0" />
                <span>{actions.welcomeScanLabel}</span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.04 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 460, damping: 26 }}
                onClick={actions.onQuickCheckin}
                className="btn-tactile h-8.5 rounded-xl border border-emerald-300/40 bg-emerald-400/18 hover:bg-emerald-400/28 px-3 text-[11px] font-bold text-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Zap className="h-3.5 w-3.5 text-emerald-300 shrink-0" />
                <span>{actions.quickCheckinLabel}</span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ y: -2, scale: 1.04 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 460, damping: 26 }}
                onClick={actions.onLaunchPoseTest}
                className="btn-tactile h-8.5 rounded-xl border border-sky-200/65 bg-gradient-to-r from-[#0EA5E9] to-[#10B981] px-3.5 text-[11px] font-extrabold text-white shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span>{actions.poseTestLabel}</span>
              </motion.button>
            </div>
          </div>
        </motion.section>

        {/* Right 5 Columns: Interactive 3-Mode Clinical Intelligence Hub */}
        <motion.section
          data-testid="admin-telemetry-spline-card"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 340, damping: 28, delay: 0.05 }}
          className="xl:col-span-5 admin-bento-card rounded-[22px] px-4 py-3 flex flex-col justify-between gap-1.5"
        >
          {/* Card Header + 3-Mode Spring Tab Switcher */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EAF6FF] border border-sky-200/80 text-[#0284C7]">
                {chartMode === 'trend' ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : chartMode === 'biometric' ? (
                  <ScanFace className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Monitor className="h-3.5 w-3.5 text-[#0F4C81]" />
                )}
              </span>
              <h2 className="text-xs font-black text-[#071E44] truncate">
                {copy.chartTitles[chartMode]}
              </h2>
            </div>

            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100/90 p-0.5 text-[10px] font-bold shrink-0">
              {(['trend', 'biometric', 'kiosk'] as const).map((modeKey) => {
                const isSelected = chartMode === modeKey;
                return (
                  <button
                    key={modeKey}
                    type="button"
                    onClick={() => setChartMode(modeKey)}
                    className={`relative px-2 h-6 rounded-lg inline-flex items-center justify-center whitespace-nowrap transition-colors cursor-pointer ${isSelected ? 'text-white font-extrabold' : 'text-slate-600 hover:text-[#071E44]'
                      }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="admin-chart-mode-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                        className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-r from-[#071E44] to-[#0284C7] shadow-2xs"
                      />
                    )}
                    <span className="relative z-10">{copy.chartTabs[modeKey]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Animated Multi-Mode Visualization Canvas */}
          <div className="min-h-[82px] flex flex-col justify-center">
            <AnimatePresence mode="wait">
              {chartMode === 'trend' && (
                <motion.div
                  key="chart-trend"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  className="space-y-1"
                >
                  <div className="relative h-[68px] w-full">
                    <svg
                      viewBox={`0 0 ${splineModel.viewW} ${splineModel.viewH}`}
                      preserveAspectRatio="none"
                      className="h-full w-full block"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id="adminSplineArea" x1="0%" y1="0%" x2="0%" y2="100%">
                          <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.24" />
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

                      {/* Interactive Vertical Crosshair Tracking Active Day */}
                      {activePoint && (
                        <line
                          x1={activePoint.x}
                          y1="6"
                          x2={activePoint.x}
                          y2={splineModel.viewH}
                          stroke="rgba(16, 185, 129, 0.45)"
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}

                      {splineModel.paths.area && (
                        <path d={splineModel.paths.area} fill="url(#adminSplineArea)" />
                      )}

                      {splineModel.paths.line && (
                        <motion.path
                          d={splineModel.paths.line}
                          fill="none"
                          stroke="url(#adminSplineLine)"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                          initial={false}
                          animate={{ pathLength: 1 }}
                          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
                        />
                      )}
                    </svg>

                    {/* Floating Navy Tooltip Pill above active node */}
                    {activePoint && (
                      <motion.div
                        key={activePointIdx}
                        initial={{ opacity: 0, y: 4, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                        style={{
                          left: `${Math.min(84, Math.max(16, ((activePointIdx + 0.5) / splineModel.points.length) * 100))}%`,
                        }}
                        className="pointer-events-none absolute -top-1 -translate-x-1/2 rounded-full bg-[#071E44] text-white px-2 py-0.5 text-[9.5px] font-black shadow-sm whitespace-nowrap tabular-nums"
                      >
                        {activePoint.label} • {activePoint.value} {copy.splineUnit}
                      </motion.div>
                    )}

                    {/* Circular Interactive Nodes */}
                    {splineModel.points.map((pt, idx) => {
                      const isHot = idx === activePointIdx;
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
                            animate={{ scale: isHot ? 1 : 0, opacity: isHot ? 0.3 : 0 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                            className="absolute h-4.5 w-4.5 rounded-full bg-emerald-500"
                          />
                          <span
                            className={`relative rounded-full border-2 transition-transform ${isHot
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
                          idx === activePointIdx ? 'text-emerald-700 font-black' : ''
                        }
                      >
                        {pt.label}
                      </span>
                    ))}
                  </div>
                </motion.div>
              )}

              {chartMode === 'biometric' && (
                <motion.div
                  key="chart-biometric"
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                  className="flex items-center justify-between gap-4 px-2 py-0.5"
                >
                  {/* Concentric Dual-Ring SVG Donut */}
                  <div className="relative h-20 w-20 shrink-0 flex items-center justify-center">
                    <svg viewBox="0 0 84 84" className="h-20 w-20 -rotate-90" aria-hidden="true">
                      <circle cx="42" cy="42" r="34" fill="none" stroke="#D1FAE5" strokeWidth="6" />
                      <motion.circle
                        cx="42"
                        cy="42"
                        r="34"
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="6"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 34}
                        initial={{ strokeDashoffset: 2 * Math.PI * 34 }}
                        animate={{ strokeDashoffset: 2 * Math.PI * 34 * (1 - facePct / 100) }}
                        transition={{ type: 'spring', stiffness: 120, damping: 20 }}
                      />
                      <circle cx="42" cy="42" r="24" fill="none" stroke="#E0F2FE" strokeWidth="5.5" />
                      <motion.circle
                        cx="42"
                        cy="42"
                        r="24"
                        fill="none"
                        stroke="#0284C7"
                        strokeWidth="5.5"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 24}
                        initial={{ strokeDashoffset: 2 * Math.PI * 24 }}
                        animate={{ strokeDashoffset: 2 * Math.PI * 24 * (1 - staffPct / 100) }}
                        transition={{ type: 'spring', stiffness: 120, damping: 20, delay: 0.08 }}
                      />
                    </svg>
                    <div className="absolute text-center leading-none">
                      <div className="text-xs font-black text-[#071E44] tabular-nums">{facePct}%</div>
                      <div className="text-[8px] font-bold text-emerald-700 mt-0.5">3D ID</div>
                    </div>
                  </div>

                  {/* Biometric Coverage Breakdown */}
                  <div className="flex-1 space-y-2 text-[11px]">
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        {copy.bioFaceLabel}
                      </span>
                      <span className="font-black text-emerald-700 tabular-nums">
                        {metrics.faceVerified}/{metrics.totalPatients} ({facePct}%)
                      </span>
                    </div>
                    <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#071E44]">
                        <span className="h-2 w-2 rounded-full bg-[#0284C7]" />
                        {copy.bioStaffLabel}
                      </span>
                      <span className="font-black text-[#0284C7] tabular-nums">
                        {metrics.activeStaff}/{metrics.totalStaff} ({staffPct}%)
                      </span>
                    </div>
                  </div>
                </motion.div>
              )}

              {chartMode === 'kiosk' && (
                <motion.div
                  key="chart-kiosk"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                  className="space-y-2 px-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-600">{copy.kioskReadyLabel}</span>
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-black text-emerald-700 tabular-nums">
                      {metrics.onlineKiosks}/{metrics.totalKiosks} Online ({kioskPct}%)
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-2 items-end h-12 pt-1">
                    {copy.kioskNodes.map((nodeName, idx) => {
                      const heightPct = SPARK_BARS[idx] ?? 60;
                      return (
                        <div key={nodeName} className="flex flex-col items-center gap-1 h-full justify-end">
                          <motion.div
                            initial={{ scaleY: 0 }}
                            animate={{ scaleY: 1 }}
                            transition={{ type: 'spring', stiffness: 320, damping: 22, delay: idx * 0.04 }}
                            style={{ height: `${heightPct}%`, transformOrigin: 'bottom' }}
                            className="w-full max-w-[26px] rounded-t-md bg-gradient-to-t from-[#0F4C81] via-[#0EA5E9] to-[#34D399]"
                          />
                          <span className="font-mono text-[8.5px] font-extrabold text-slate-500">
                            {nodeName}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.section>
      </div>

      {/* 4 Sculpted 3D-Tilt Interactive Clinical Telemetry KPI Cards */}
      <div
        data-testid="admin-kpi-overview-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {/* KPI 1: Staff */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          onClick={() => onSelectTab('staff')}
          className="group admin-bento-card azure-tilt-3d relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#38BDF8]"
          />
          {activeTab === 'staff' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/85"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#071E44] to-[#0284C7] text-white shadow-sm transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6">
              <Users className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.staffTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-[22px] leading-none font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.activeStaff} />
                </span>
                <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                  / {metrics.totalStaff}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] font-bold text-[#0284C7] truncate">
                {copy.staffSub(metrics.activePts)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-0.5 shrink-0">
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
          whileTap={{ scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          onClick={() => onSelectTab('patients')}
          className="group admin-bento-card azure-tilt-3d relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#10B981] via-[#34D399] to-[#38BDF8]"
          />
          {activeTab === 'patients' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-emerald-400/85"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#059669] to-[#34D399] text-white shadow-sm transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6">
              <HeartHandshake className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.patientTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-[22px] leading-none font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.totalPatients} />
                </span>
                <span className="text-[10.5px] font-extrabold text-emerald-700 tabular-nums">
                  ({metrics.faceVerified} 3D)
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] font-bold text-emerald-700 truncate">
                {copy.patientSub(metrics.faceVerified)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-0.5 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-emerald-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <RadialMiniGauge
              percent={facePct}
              strokeColor="#10B981"
              trackColor="#D1FAE5"
              textColor="text-emerald-800"
            />
          </div>
        </motion.button>

        {/* KPI 3: Rehab Schedules + Spring Sparkline */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          onClick={() => onSelectTab('schedules')}
          className="group admin-bento-card azure-tilt-3d relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0369A1] via-[#0EA5E9] to-[#2DD4BF]"
          />
          {activeTab === 'schedules' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/85"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0284C7] to-[#2DD4BF] text-white shadow-sm transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6">
              <CalendarDays className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.scheduleTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-[22px] leading-none font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.scheduledCount} />
                </span>
                <span className="text-[10.5px] font-bold text-slate-400 tabular-nums">
                  • {metrics.totalSessions}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] font-bold text-[#0F4C81] truncate">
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

        {/* KPI 4: Kiosk & Support + Live Dual Sonar Radar */}
        <motion.button
          type="button"
          whileHover={{ y: -5, scale: 1.018 }}
          whileTap={{ scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          onClick={() => onSelectTab('security')}
          className="group admin-bento-card azure-tilt-3d relative overflow-hidden rounded-[20px] p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className={`absolute inset-x-0 top-0 h-[3px] ${metrics.openStaffCalls > 0
                ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                : 'bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#10B981]'
              }`}
          />
          {activeTab === 'security' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-[20px] ring-2 ring-inset ring-sky-400/85"
            />
          )}
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6 ${metrics.openStaffCalls > 0
                  ? 'bg-gradient-to-br from-rose-500 to-amber-500'
                  : 'bg-gradient-to-br from-[#071E44] to-[#0D9488]'
                }`}
            >
              <Shield className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-500 truncate">{copy.securityTitle}</div>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-[22px] leading-none font-black text-[#071E44] tabular-nums">
                  <AnimatedMetricCounter value={metrics.openStaffCalls} />
                </span>
                <span className="text-[10.5px] font-bold text-slate-400">
                  {copy.securityCallsLabel}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] font-bold text-emerald-700 truncate">
                {copy.securitySub(metrics.onlineKiosks, metrics.totalKiosks)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end justify-between h-12 shrink-0">
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-sky-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            <div className="relative h-9 w-9 flex items-center justify-center" aria-hidden="true">
              <span
                className={`admin-radar-ring absolute h-7 w-7 rounded-full border-2 ${metrics.openStaffCalls > 0 ? 'border-rose-400' : 'border-emerald-400'
                  }`}
              />
              <span
                className={`h-3 w-3 rounded-full shadow-xs ${metrics.openStaffCalls > 0 ? 'bg-rose-500' : 'bg-emerald-500'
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
