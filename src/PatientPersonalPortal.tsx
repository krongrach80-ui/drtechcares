import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DynamicExerciseSessionView } from '@apps/kiosk';
import { CLINICAL_EXERCISES, parseExerciseCodeAndSide, type BodySide } from '@drtechcares/pose-engine';
import {
  formatLocalIsoDate,
  type DrTechCaresApiClient,
  type PatientCourseRecord,
  type PatientRecord,
  type RehabSessionRecord,
  type TreatmentReportRecord,
  type UserAccount,
} from '@drtechcares/api-client';
import { Activity, Brain, Calendar, KeyRound, LogOut, Sparkles, User } from 'lucide-react';
import { MorTechMascot } from './components/MorTechMascot';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import { UiStyleModeToggle } from './components/UiStyleModeToggle';
import { convertRehabSessionToAssessment } from './lib/clinicalAssessmentStore';
import { computeLongitudinalProgressSummary, type PatientClinicalAssessmentRecord } from './types/clinicalAssessment';
import {
  buildPatientProgressSummaryReport,
  buildUnifiedRehabMinigameSummary,
} from './utils/unifiedRehabMinigameSummary';
import { PatientProgressSummaryModal } from './components/PatientProgressSummaryModal';

interface PatientPersonalPortalProps {
  apiClient: DrTechCaresApiClient;
  currentUser: UserAccount;
  onLogout: () => void;
}

export function PatientPersonalPortal({ apiClient, currentUser, onLogout }: PatientPersonalPortalProps) {
  const [patient, setPatient] = useState<PatientRecord | null>(null);
  const [course, setCourse] = useState<PatientCourseRecord | null>(null);
  const [sessions, setSessions] = useState<RehabSessionRecord[]>([]);
  const [reports, setReports] = useState<TreatmentReportRecord[]>([]);
  const [phone, setPhone] = useState(currentUser.phone ?? '');
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const mountedRef = useRef(true);

  const loadOwnData = useCallback(async () => {
    try {
      setErrorMsg(null);
      const [pts, sess, reps] = await Promise.all([
        apiClient.listPatients(),
        apiClient.listRehabSessions(),
        apiClient.listTreatmentReports(),
      ]);
      if (!mountedRef.current) return;
      const own =
        pts.find((p) => p.id === currentUser.patientId || p.hn === currentUser.username) ??
        null;
      setPatient(own);
      setSessions(own ? sess.filter((s) => s.patientId === own.id) : []);
      setReports(own ? reps.filter((r) => r.patientId === own.id) : []);
      if (own) {
        setPhone(own.phone ?? '');
        const c = await apiClient.getPatientCourse(own.id).catch(() => null);
        if (!mountedRef.current) return;
        setCourse(c);
      } else {
        setCourse(null);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลส่วนตัวได้');
      }
    }
  }, [apiClient, currentUser.patientId, currentUser.username]);

  useEffect(() => {
    mountedRef.current = true;
    void loadOwnData();
    return () => {
      mountedRef.current = false;
    };
  }, [loadOwnData]);

  const prescribedExercise = useMemo(() => {
    const resolveExerciseWithSide = (rawId: string | undefined, explicitSide?: string | null) => {
      if (!rawId) return null;
      const { baseCode, side, hasExplicitSide } = parseExerciseCodeAndSide(rawId, explicitSide);
      const matched = CLINICAL_EXERCISES.find(
        (ex) =>
          ex.id === rawId ||
          ex.code === rawId ||
          ex.code === baseCode ||
          parseExerciseCodeAndSide(ex.code || ex.id).baseCode === baseCode,
      );
      if (!matched) return null;
      if (!hasExplicitSide && !explicitSide) return matched;
      const nextSide: BodySide | 'both' = side === 'LEFT' ? 'left' : side === 'RIGHT' ? 'right' : 'both';
      return {
        ...matched,
        detection: {
          ...matched.detection,
          side: nextSide,
        },
      };
    };

    const todayIso = formatLocalIsoDate(new Date());
    const schedules = patient?.rehabSchedules ?? [];
    const todayCustom =
      schedules.find((s) => s.scheduledDate === todayIso && s.status === 'ACTIVE') ??
      schedules.find((s) => s.scheduledDate === todayIso && s.status === 'COMPLETED') ??
      schedules.find((s) => s.status === 'ACTIVE');
    if (todayCustom) {
      const fromSchedule = resolveExerciseWithSide(
        todayCustom.effectiveCode || todayCustom.exerciseCode || todayCustom.exerciseId,
        todayCustom.side,
      );
      if (fromSchedule) return fromSchedule;
    }

    const todayIdx = new Date().getDay();
    const days = course?.weeklySchedule ?? [];
    const todayRoutine = days.find((d) => d.dayIndex === todayIdx && d.dayType === 'training' && d.exercises.length > 0);
    const anyRoutine = days.find((d) => d.dayType === 'training' && d.exercises.length > 0);
    const firstId = todayRoutine?.exercises[0]?.exerciseId ?? anyRoutine?.exercises[0]?.exerciseId;
    if (firstId) {
      const fromCourse = resolveExerciseWithSide(firstId);
      if (fromCourse) return fromCourse;
    }
    return CLINICAL_EXERCISES[0];
  }, [patient, course]);

  const ownSessions = useMemo(
    () => (patient ? sessions.filter((s) => s.patientId === patient.id) : []),
    [patient, sessions],
  );
  const ownReports = useMemo(
    () => (patient ? reports.filter((r) => r.patientId === patient.id) : []),
    [patient, reports],
  );

  const { personalUnifiedSummary, personalSummaryReport } = useMemo(() => {
    if (!patient) {
      return { personalUnifiedSummary: null, personalSummaryReport: null };
    }
    const derivedAssessments: PatientClinicalAssessmentRecord[] = [];
    for (const s of ownSessions) {
      const converted = convertRehabSessionToAssessment(s, patient);
      if (converted) derivedAssessments.push(converted);
    }
    const longitudinalSummary = computeLongitudinalProgressSummary(derivedAssessments, 'ALL');
    const unified = buildUnifiedRehabMinigameSummary({
      patientId: patient.id,
      longitudinalSummary,
      sessions: ownSessions,
    });
    const report = buildPatientProgressSummaryReport({
      patientName: patient.fullName,
      patientHn: patient.hn,
      unifiedSummary: unified,
      assessments: derivedAssessments,
    });
    return { personalUnifiedSummary: unified, personalSummaryReport: report };
  }, [patient, ownSessions]);

  if (cameraActive && patient) {
    return (
      <div className="mx-auto max-w-6xl p-4 animate-view-enter">
        <DynamicExerciseSessionView
          patient={patient}
          exercise={prescribedExercise}
          apiClient={apiClient}
          onFinished={() => {
            setCameraActive(false);
            void loadOwnData();
          }}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 animate-view-enter">
      <div className="azure-header-shimmer flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] p-5 shadow-lg border border-sky-200/40 text-white">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="animate-float-gentle h-12 w-12 rounded-2xl bg-white/15 p-1 ring-1 ring-sky-200/50 shadow-sm shrink-0 flex items-center justify-center">
            <DrTechCareLogo variant="icon" className="h-full w-full" />
          </div>
          <div className="min-w-0">
            <span className="inline-block rounded-full bg-white/20 border border-sky-200/45 px-3 py-1 text-xs font-bold text-white">
              หมอเทค Dr.Tech.Care • PATIENT PORTAL (ดูได้เฉพาะข้อมูลของตัวเอง)
            </span>
            <h1 className="mt-1 text-xl font-extrabold text-white">{currentUser.fullName}</h1>
            {patient && (
              <p className="text-xs text-sky-100">
                HN: {patient.hn} • การวินิจฉัย: {patient.diagnosis} • นัดหมายครั้งต่อไป: {patient.nextAppointmentDate}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <UiStyleModeToggle lang="th" variant="glass" size="sm" />
          <button
            onClick={onLogout}
            className="btn-azure-glass inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold text-white cursor-pointer"
          >
            <LogOut className="h-4 w-4" /> ออกจากระบบ
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2 text-xs font-bold text-[#0F4C81] animate-toast-in">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2 text-xs font-bold text-rose-700 animate-toast-in">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 animate-stagger-children">
        {/* ข้อมูลส่วนตัว & เปลี่ยนรหัสผ่าน */}
        <div className="rounded-3xl bg-white p-6 shadow-md border-2 border-sky-100 space-y-4 card-hover-lift animate-card-enter">
          <h2 className="text-base font-bold text-[#0B2545] flex items-center gap-2">
            <User className="h-5 w-5 text-[#0284C7]" />
            ข้อมูลส่วนตัว (แก้ไขเบอร์โทร / เปลี่ยนรหัสผ่าน)
          </h2>
          <div className="flex gap-2">
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={10}
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="เบอร์โทรศัพท์"
              className="flex-1 rounded-xl border border-sky-200 bg-sky-50/40 px-3 py-2 text-sm text-[#0B2545] focus:bg-white focus:border-[#0284C7] focus:outline-none"
            />
            <button
              type="button"
              disabled={savingPhone}
              onClick={async () => {
                setErrorMsg(null);
                setNotice(null);
                setSavingPhone(true);
                try {
                  if (patient) await apiClient.updatePatient(patient.id, { phone });
                  await apiClient.updateUser(currentUser.id, { phone });
                  if (mountedRef.current) setNotice('บันทึกเบอร์โทรศัพท์เรียบร้อย');
                } catch (err) {
                  if (mountedRef.current) {
                    setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถบันทึกเบอร์โทรศัพท์ได้');
                  }
                } finally {
                  if (mountedRef.current) setSavingPhone(false);
                }
              }}
              className="btn-azure-sky rounded-xl px-4 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
            >
              {savingPhone ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
          </div>
          <div className="pt-2 border-t border-sky-100 space-y-2">
            <p className="text-xs font-bold text-[#0F4C81] flex items-center gap-1">
              <KeyRound className="h-3.5 w-3.5 text-[#0284C7]" /> เปลี่ยนรหัสผ่านส่วนตัว
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={currentPw}
                onChange={(e) => setCurrentPw(e.target.value)}
                placeholder="รหัสผ่านเดิม"
                className="flex-1 rounded-xl border border-sky-200 bg-sky-50/40 px-3 py-2 text-xs text-[#0B2545] focus:bg-white focus:border-[#0284C7] focus:outline-none"
              />
              <input
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="รหัสผ่านใหม่ (>=6 ตัว)"
                className="flex-1 rounded-xl border border-sky-200 bg-sky-50/40 px-3 py-2 text-xs text-[#0B2545] focus:bg-white focus:border-[#0284C7] focus:outline-none"
              />
              <button
                type="button"
                disabled={savingPw}
                onClick={async () => {
                  setErrorMsg(null);
                  setNotice(null);
                  if (!currentPw || newPw.length < 6) {
                    setErrorMsg('กรุณากรอกรหัสผ่านเดิมและรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร');
                    return;
                  }
                  setSavingPw(true);
                  try {
                    await apiClient.changePassword(currentPw, newPw);
                    if (mountedRef.current) {
                      setCurrentPw('');
                      setNewPw('');
                      setNotice('เปลี่ยนรหัสผ่านเรียบร้อย');
                    }
                  } catch (err) {
                    if (mountedRef.current) {
                      setErrorMsg(err instanceof Error ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ');
                    }
                  } finally {
                    if (mountedRef.current) setSavingPw(false);
                  }
                }}
                className="btn-azure-primary rounded-xl px-3.5 py-2 text-xs font-extrabold text-white cursor-pointer disabled:opacity-50"
              >
                {savingPw ? 'กำลังเปลี่ยน...' : 'เปลี่ยนรหัส'}
              </button>
            </div>
          </div>
        </div>

        {/* แผนการรักษา & ฝึกผ่านกล้อง */}
        <div
          style={{ animationDelay: '60ms' }}
          className="rounded-3xl bg-white p-6 shadow-md border-2 border-sky-100 space-y-4 card-hover-lift animate-card-enter"
        >
          <h2 className="text-base font-bold text-[#0B2545] flex items-center gap-2">
            <Calendar className="h-5 w-5 text-[#0284C7]" />
            ข้อมูลการรักษา & ตารางฝึกของฉัน
          </h2>
          <p className="text-sm text-slate-600">{course?.title ?? 'แผนฟื้นฟูสมรรถภาพ'}</p>
          <button
            onClick={() => setCameraActive(true)}
            disabled={!patient}
            className="btn-azure-primary btn-azure-glow w-full inline-flex items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-black text-white cursor-pointer disabled:opacity-50"
          >
            <Activity className="h-4 w-4" /> ทำท่ากายภาพตามโปรแกรมผ่านกล้อง
          </button>
        </div>
      </div>

      {/* ผลการรักษา & ผลวิเคราะห์จาก AI (ซิงก์กายภาพ + มินิเกม) */}
      <div className="rounded-3xl bg-white p-6 shadow-md border-2 border-sky-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#0B2545] flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#0284C7]" />
            สรุปผลการกายภาพบำบัดและการเล่นมินิเกม (ซิงก์อัตโนมัติ)
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {personalUnifiedSummary && personalUnifiedSummary.overall.combinedScorePct !== null && (
              <span className="rounded-full bg-sky-50 border border-sky-200 px-3 py-1 text-xs font-black text-[#0F4C81]">
                คะแนนรวมซิงก์ {personalUnifiedSummary.overall.combinedScorePct.toFixed(1)}%
              </span>
            )}
            {personalSummaryReport && (
              <button
                type="button"
                data-testid="personal-portal-open-summary-btn"
                onClick={() => setShowSummaryModal(true)}
                className="btn-azure-sky inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-black text-white cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>ดูสรุปผลรายสัปดาห์ &amp; กราฟเทียบครั้งก่อน</span>
              </button>
            )}
          </div>
        </div>

        {personalUnifiedSummary && (
          <div className="rounded-2xl border-2 border-sky-200 bg-gradient-to-br from-sky-50/85 to-white p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-3 py-0.5 text-xs font-black text-white ${
                  personalUnifiedSummary.overall.verdict.tone === 'emerald'
                    ? 'bg-[#0284C7]'
                    : personalUnifiedSummary.overall.verdict.tone === 'amber'
                      ? 'bg-[#0F4C81]'
                      : 'bg-[#0B2545]'
                }`}
              >
                {personalUnifiedSummary.overall.verdict.badgeTh}
              </span>
              <span className="text-xs font-bold text-slate-600">
                กายภาพ {personalUnifiedSummary.rehab.totalVisits} ครั้ง • มินิเกม {personalUnifiedSummary.minigame.totalRounds} รอบ
              </span>
            </div>
            <p className="text-sm font-black text-[#0B2545]">
              {personalUnifiedSummary.overall.verdict.headlineTh}
            </p>
            <p className="text-xs font-semibold text-slate-700">
              {personalUnifiedSummary.overall.verdict.detailTh}
            </p>
            <p className="text-xs font-bold text-[#0284C7]">
              คำแนะนำ: {personalUnifiedSummary.overall.verdict.adviceTh}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
              <div className="rounded-xl border border-sky-200 bg-white/95 p-3 text-xs">
                <div className="flex items-center justify-between gap-2 font-black text-[#0F4C81]">
                  <span className="inline-flex items-center gap-1">
                    <Activity className="h-3.5 w-3.5 text-[#0284C7]" />
                    กายภาพบำบัด
                  </span>
                  <span className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] text-[#0F4C81]">
                    {personalUnifiedSummary.rehab.verdict.badgeTh}
                  </span>
                </div>
                <p className="mt-1 font-semibold text-slate-700">
                  {personalUnifiedSummary.rehab.totalVisits > 0
                    ? `ระดับ ${personalUnifiedSummary.rehab.latestScore0To6}/6 • ROM ${personalUnifiedSummary.rehab.latestRomDeg?.toFixed(1)}° (${personalUnifiedSummary.rehab.latestTargetPct?.toFixed(0)}%)`
                    : 'ยังไม่มีประวัติกายภาพ ROM'}
                </p>
              </div>
              <div className="rounded-xl border border-blue-200 bg-white/95 p-3 text-xs">
                <div className="flex items-center justify-between gap-2 font-black text-[#0B3A66]">
                  <span className="inline-flex items-center gap-1">
                    <Brain className="h-3.5 w-3.5 text-[#0284C7]" />
                    มินิเกมฝึกสมอง
                  </span>
                  <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] text-[#0B3A66]">
                    {personalUnifiedSummary.minigame.verdict.badgeTh}
                  </span>
                </div>
                <p className="mt-1 font-semibold text-slate-700">
                  {personalUnifiedSummary.minigame.latestSession
                    ? `ล่าสุด ${personalUnifiedSummary.minigame.latestSession.correct}/${personalUnifiedSummary.minigame.latestSession.total} (${personalUnifiedSummary.minigame.latestSession.accuracyPct}%) • เฉลี่ย ${personalUnifiedSummary.minigame.averageAccuracyPct?.toFixed(0)}%`
                    : 'ยังไม่มีประวัติการเล่นมินิเกม'}
                </p>
              </div>
            </div>
          </div>
        )}

        {ownSessions.length === 0 && <p className="text-xs text-slate-500">ยังไม่มีผลคะแนนการฝึก</p>}
        <div className="space-y-2">
          {ownSessions.map((s) => (
            <div key={s.id} className="rounded-2xl border border-slate-200 p-4 text-xs">
              <div className="flex justify-between font-bold text-slate-900">
                <span>{s.exerciseName}</span>
                <span>{new Date(s.createdAt).toLocaleString()}</span>
              </div>
              <p className="mt-1 text-slate-700">
                ความแม่นยำ: <b>{s.accuracyPercent}%</b> • มุม ROM สูงสุด: <b>{s.maxRomDeg}°</b>
              </p>
              <p className="mt-1 font-semibold text-indigo-700">AI คำแนะนำ: {s.aiFeedback}</p>
            </div>
          ))}
        </div>
        {ownReports.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <p className="text-xs font-bold text-slate-700">รายงานจากนักกายภาพบำบัด</p>
            {ownReports.map((r) => (
              <div key={r.id} className="rounded-xl bg-slate-50 p-3 text-xs">
                <p className="font-bold text-slate-900">{r.summary}</p>
                <p className="text-slate-600">{r.aiRecommendation}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {personalSummaryReport && (
        <PatientProgressSummaryModal
          open={showSummaryModal}
          report={personalSummaryReport}
          onClose={() => setShowSummaryModal(false)}
        />
      )}

      <MorTechMascot mode="patient-portal" hidden={cameraActive} />
    </div>
  );
}

