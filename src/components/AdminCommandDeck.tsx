import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Cpu,
  HeartHandshake,
  ScanFace,
  Shield,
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

const DECK_COPY = {
  th: {
    greeting: 'สวัสดี,',
    telemetryTag: 'LIVE CLINICAL TELEMETRY • 60FPS',
    cloudReady: 'ระบบคลาวด์พร้อม',
    cloudDown: 'รอเชื่อมต่อคลาวด์',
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
  metrics,
  actions,
}: AdminCommandDeckProps) {
  const [clockText, setClockText] = useState<string>('--:--:--');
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

  return (
    <div className="space-y-2.5 shrink-0">
      {/* Compact Executive Deep-Navy Telemetry Command Banner */}
      <motion.section
        data-testid="admin-command-hero"
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 360, damping: 30 }}
        className="admin-command-hero rounded-2xl px-4 py-2.5 text-white flex flex-wrap xl:flex-nowrap items-center justify-between gap-3"
      >
        {/* Left Greeting & Live Node Status */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 border border-sky-200/25">
            <Cpu className="h-5 w-5 text-emerald-300" />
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
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px] text-sky-100/80 font-medium">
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

        {/* Center Live 60FPS Clinical ECG Waveform */}
        <div className="hidden xl:flex flex-col items-center justify-center px-3 shrink-0">
          <div className="relative h-10 w-[236px] rounded-xl bg-[#05142E]/70 border border-sky-300/20 px-2 py-1 overflow-hidden">
            <svg viewBox="0 0 260 44" className="h-full w-full" aria-hidden="true">
              <defs>
                <linearGradient id="adminEcgStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#38BDF8" />
                  <stop offset="55%" stopColor="#2DD4BF" />
                  <stop offset="100%" stopColor="#34D399" />
                </linearGradient>
              </defs>
              <line x1="0" y1="22" x2="260" y2="22" stroke="rgba(125,211,252,0.14)" strokeWidth="1" />
              <line x1="65" y1="0" x2="65" y2="44" stroke="rgba(125,211,252,0.08)" strokeWidth="1" />
              <line x1="130" y1="0" x2="130" y2="44" stroke="rgba(125,211,252,0.08)" strokeWidth="1" />
              <line x1="195" y1="0" x2="195" y2="44" stroke="rgba(125,211,252,0.08)" strokeWidth="1" />
              <path
                d="M0 24 L42 24 L52 24 L58 17 L64 29 L72 6 L80 39 L87 20 L94 24 L148 24 L158 16 L164 28 L172 8 L180 37 L188 21 L195 24 L260 24"
                fill="none"
                stroke="rgba(56, 189, 248, 0.22)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M0 24 L42 24 L52 24 L58 17 L64 29 L72 6 L80 39 L87 20 L94 24 L148 24 L158 16 L164 28 L172 8 L180 37 L188 21 L195 24 L260 24"
                fill="none"
                stroke="url(#adminEcgStroke)"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="admin-ecg-trace"
              />
            </svg>
          </div>
          <span className="mt-0.5 text-[9px] font-extrabold tracking-[0.14em] text-sky-200/75 uppercase">
            {copy.telemetryTag}
          </span>
        </div>

        {/* Right Quick Command Pills */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
      </motion.section>

      {/* Interactive 4-Card Clinical Telemetry KPI Strip */}
      <div
        data-testid="admin-kpi-overview-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
      >
        {/* KPI 1: Staff */}
        <motion.button
          type="button"
          whileHover={{ y: -4, scale: 1.014 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('staff')}
          className="group admin-kpi-card relative overflow-hidden rounded-2xl p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#38BDF8]"
          />
          {activeTab === 'staff' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-inset ring-sky-400/75"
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
          whileHover={{ y: -4, scale: 1.014 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('patients')}
          className="group admin-kpi-card relative overflow-hidden rounded-2xl p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#10B981] via-[#34D399] to-[#38BDF8]"
          />
          {activeTab === 'patients' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-inset ring-emerald-400/80"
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
          whileHover={{ y: -4, scale: 1.014 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('schedules')}
          className="group admin-kpi-card relative overflow-hidden rounded-2xl p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0369A1] via-[#0EA5E9] to-[#2DD4BF]"
          />
          {activeTab === 'schedules' && (
            <motion.span
              layoutId="admin-kpi-active-ring"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-inset ring-sky-400/75"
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
              {SPARK_BARS.map((pct, i) => {
                const scaled = Math.max(24, Math.min(100, pct));
                return (
                  <motion.span
                    key={i}
                    initial={false}
                    animate={{ height: `${scaled}%` }}
                    transition={{ type: 'spring', stiffness: 260, damping: 20, delay: i * 0.04 }}
                    style={{ height: `${scaled}%` }}
                    className="w-1.5 rounded-t-sm bg-gradient-to-t from-[#0EA5E9] to-[#34D399]"
                  />
                );
              })}
            </div>
          </div>
        </motion.button>

        {/* KPI 4: Kiosk & Support + Live Sonar Radar */}
        <motion.button
          type="button"
          whileHover={{ y: -4, scale: 1.014 }}
          whileTap={{ scale: 0.985 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelectTab('security')}
          className="group admin-kpi-card relative overflow-hidden rounded-2xl p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer"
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
              className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-inset ring-sky-400/75"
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

