import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { DrTechCaresApiClient, UserAccount } from '@drtechcares/api-client';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Globe,
  Info,
  Lock,
  Phone,
  ScanFace,
  Shield,
  User,
  UserPlus,
  Wifi,
} from 'lucide-react';
import {
  KINETIC_AUTH_HOLD_DELAY_MS,
  KineticAuthStatusBadge,
} from './components/KineticAuthStatusBadge';
import { DrTechCareLogo } from './components/DrTechCareLogo';
import { AzureNeuralCanvas } from './components/AzureNeuralCanvas';
import { playGameSfx } from './lib/gameUiSfx';

export type StaffLoginAnimStatus = 'idle' | 'checking' | 'success' | 'not_found';

export async function executeStaffAuthSubmission(params: {
  runRequest: () => Promise<UserAccount>;
  setAnimStatus: (next: StaffLoginAnimStatus) => void;
  setLoading: (loading: boolean) => void;
  setError: (msg: string | null) => void;
  onSuccess: (user: UserAccount) => void;
  scheduleTimer: (fn: () => void, ms: number) => number;
  isStale?: () => boolean;
  redirectDelayMs?: number;
  treatErrorAsNotFound?: boolean;
  fallbackErrorMsg?: string;
}): Promise<StaffLoginAnimStatus> {
  const isStale = () => Boolean(params.isStale?.());
  params.setError(null);
  params.setLoading(true);
  params.setAnimStatus('checking');
  try {
    const user = await params.runRequest();
    if (isStale()) return 'idle';
    params.setLoading(false);
    params.setAnimStatus('success');
    params.scheduleTimer(() => {
      if (isStale()) return;
      params.onSuccess(user);
    }, params.redirectDelayMs ?? KINETIC_AUTH_HOLD_DELAY_MS);
    return 'success';
  } catch (err) {
    if (isStale()) return 'idle';
    params.setLoading(false);
    if (params.treatErrorAsNotFound !== false) {
      params.setAnimStatus('not_found');
      return 'not_found';
    }
    params.setAnimStatus('idle');
    params.setError(
      err instanceof Error && err.message ? err.message : (params.fallbackErrorMsg ?? 'Auth error'),
    );
    return 'idle';
  }
}

export type StaffAuthIntent = 'general' | 'kiosk_patient_registration';
export type StaffSuccessStage = 'kinetic' | 'welcome';

export const STAFF_SUCCESS_WELCOME_SWITCH_MS = 2150;
export const STAFF_SUCCESS_TOTAL_REDIRECT_MS = 4650;

interface StaffLoginModalOrPageProps {
  apiClient: DrTechCaresApiClient;
  onSuccess: (user: UserAccount) => void;
  onReturnToKiosk?: () => void;
  authIntent?: StaffAuthIntent;
  asModal?: boolean;
  initialLoginAnimStatus?: StaffLoginAnimStatus;
  initialSuccessStage?: StaffSuccessStage;
}

const SUCCESS_FIREWORK_RAYS: ReadonlyArray<{ deg: string; color: string; delay: string }> = [
  { deg: '0deg', color: '#0284c7', delay: '1040ms' },
  { deg: '30deg', color: '#38bdf8', delay: '1070ms' },
  { deg: '60deg', color: '#0f4c81', delay: '1050ms' },
  { deg: '90deg', color: '#0ea5e9', delay: '1080ms' },
  { deg: '120deg', color: '#1d4ed8', delay: '1060ms' },
  { deg: '150deg', color: '#38bdf8', delay: '1090ms' },
  { deg: '180deg', color: '#0284c7', delay: '1045ms' },
  { deg: '210deg', color: '#7dd3fc', delay: '1075ms' },
  { deg: '240deg', color: '#0f4c81', delay: '1055ms' },
  { deg: '270deg', color: '#0ea5e9', delay: '1085ms' },
  { deg: '300deg', color: '#1d4ed8', delay: '1065ms' },
  { deg: '330deg', color: '#38bdf8', delay: '1095ms' },
];

const SUCCESS_CONFETTI_PIECES: ReadonlyArray<{
  cx: string;
  cy: string;
  crot: string;
  cdelay: string;
  color: string;
  shape: 'pill' | 'diamond' | 'ring' | 'dot';
}> = [
  // Wave 1: Initial joyful pop on check draw
  { cx: '-156px', cy: '-128px', crot: '-135deg', cdelay: '180ms', color: '#0f4c81', shape: 'pill' },
  { cx: '-96px', cy: '-162px', crot: '95deg', cdelay: '220ms', color: '#0ea5e9', shape: 'diamond' },
  { cx: '0px', cy: '-174px', crot: '140deg', cdelay: '200ms', color: '#38bdf8', shape: 'pill' },
  { cx: '104px', cy: '-158px', crot: '-115deg', cdelay: '240ms', color: '#1d4ed8', shape: 'diamond' },
  { cx: '162px', cy: '-122px', crot: '135deg', cdelay: '190ms', color: '#7dd3fc', shape: 'pill' },
  { cx: '184px', cy: '-38px', crot: '-90deg', cdelay: '280ms', color: '#0284c7', shape: 'ring' },
  { cx: '172px', cy: '58px', crot: '125deg', cdelay: '310ms', color: '#0b2545', shape: 'pill' },
  { cx: '118px', cy: '128px', crot: '-145deg', cdelay: '340ms', color: '#38bdf8', shape: 'diamond' },
  { cx: '-122px', cy: '124px', crot: '155deg', cdelay: '330ms', color: '#0284c7', shape: 'diamond' },
  { cx: '-174px', cy: '54px', crot: '-110deg', cdelay: '300ms', color: '#0ea5e9', shape: 'pill' },
  { cx: '-184px', cy: '-42px', crot: '85deg', cdelay: '270ms', color: '#7dd3fc', shape: 'ring' },
  { cx: '0px', cy: '148px', crot: '180deg', cdelay: '370ms', color: '#1d4ed8', shape: 'pill' },
  // Wave 2: Grand finale celebration burst right when the outer ring locks
  { cx: '-196px', cy: '-92px', crot: '165deg', cdelay: '1080ms', color: '#0ea5e9', shape: 'pill' },
  { cx: '-136px', cy: '-178px', crot: '-125deg', cdelay: '1100ms', color: '#0f4c81', shape: 'ring' },
  { cx: '-46px', cy: '-188px', crot: '85deg', cdelay: '1120ms', color: '#38bdf8', shape: 'diamond' },
  { cx: '52px', cy: '-186px', crot: '-95deg', cdelay: '1110ms', color: '#7dd3fc', shape: 'diamond' },
  { cx: '142px', cy: '-174px', crot: '145deg', cdelay: '1090ms', color: '#0284c7', shape: 'ring' },
  { cx: '202px', cy: '-84px', crot: '-150deg', cdelay: '1130ms', color: '#1d4ed8', shape: 'pill' },
  { cx: '206px', cy: '18px', crot: '120deg', cdelay: '1140ms', color: '#38bdf8', shape: 'dot' },
  { cx: '152px', cy: '116px', crot: '-130deg', cdelay: '1150ms', color: '#0ea5e9', shape: 'pill' },
  { cx: '-156px', cy: '114px', crot: '130deg', cdelay: '1145ms', color: '#0f4c81', shape: 'pill' },
  { cx: '-206px', cy: '16px', crot: '-120deg', cdelay: '1135ms', color: '#7dd3fc', shape: 'dot' },
];

const WELCOME_CONFETTI_PIECES: ReadonlyArray<{
  cx: string;
  cy: string;
  crot: string;
  cdelay: string;
  color: string;
  shape: 'pill' | 'diamond' | 'ring' | 'dot';
}> = [
  { cx: '-168px', cy: '-116px', crot: '-120deg', cdelay: '120ms', color: '#0B2545', shape: 'pill' },
  { cx: '-104px', cy: '-154px', crot: '105deg', cdelay: '160ms', color: '#0284c7', shape: 'diamond' },
  { cx: '0px', cy: '-166px', crot: '145deg', cdelay: '140ms', color: '#0ea5e9', shape: 'ring' },
  { cx: '108px', cy: '-150px', crot: '-105deg', cdelay: '170ms', color: '#38bdf8', shape: 'diamond' },
  { cx: '170px', cy: '-112px', crot: '125deg', cdelay: '130ms', color: '#0F4C81', shape: 'pill' },
  { cx: '188px', cy: '-16px', crot: '-85deg', cdelay: '210ms', color: '#7dd3fc', shape: 'dot' },
  { cx: '154px', cy: '94px', crot: '135deg', cdelay: '240ms', color: '#1d4ed8', shape: 'pill' },
  { cx: '-154px', cy: '94px', crot: '-135deg', cdelay: '230ms', color: '#0284c7', shape: 'pill' },
  { cx: '-188px', cy: '-18px', crot: '85deg', cdelay: '200ms', color: '#38bdf8', shape: 'dot' },
  { cx: '-64px', cy: '-138px', crot: '-70deg', cdelay: '270ms', color: '#0F4C81', shape: 'dot' },
  { cx: '66px', cy: '-136px', crot: '70deg', cdelay: '280ms', color: '#0ea5e9', shape: 'dot' },
  { cx: '136px', cy: '-66px', crot: '160deg', cdelay: '250ms', color: '#7dd3fc', shape: 'ring' },
];

const SUCCESS_TWINKLE_STARS: ReadonlyArray<{
  className: string;
  sizeClass: string;
  color: string;
  delay: string;
}> = [
  { className: 'top-8 left-10', sizeClass: 'w-6 h-6', color: '#0284c7', delay: '0ms' },
  { className: 'top-12 right-12', sizeClass: 'w-5 h-5', color: '#0ea5e9', delay: '380ms' },
  { className: 'bottom-16 left-14', sizeClass: 'w-4 h-4', color: '#0f4c81', delay: '720ms' },
  { className: 'bottom-14 right-14', sizeClass: 'w-6 h-6', color: '#38bdf8', delay: '520ms' },
  { className: 'top-1/2 left-7 -translate-y-1/2', sizeClass: 'w-4 h-4', color: '#7dd3fc', delay: '900ms' },
  { className: 'top-1/2 right-7 -translate-y-1/2', sizeClass: 'w-5 h-5', color: '#1d4ed8', delay: '260ms' },
];

const LANG_OPTIONS: { code: ClinicalLang; prefix: string; label: string }[] = [
  { code: 'cn', prefix: 'CN', label: '中文' },
  { code: 'th', prefix: 'TH', label: 'ไทย' },
  { code: 'en', prefix: 'GB', label: 'EN' },
];

const STAFF_LOGIN_COPY: Record<
  ClinicalLang,
  {
    badge: string;
    registrationBadge: string;
    title: string;
    registrationTitle: string;
    subtitle: string;
    registrationSubtitle: string;
    usernameLabel: string;
    usernamePlaceholder: string;
    passwordLabel: string;
    passwordPlaceholder: string;
    roleNotice: string;
    loggingIn: string;
    loginBtn: string;
    registrationLoginBtn: string;
    returnToPatientMain: string;
    securityNotice: string;
    requiredFields: string;
    invalidCreds: string;
    tabLogin: string;
    tabRegister: string;
    registerTitle: string;
    registerSubtitle: string;
    roleLabel: string;
    rolePt: string;
    roleAdmin: string;
    fullNameLabel: string;
    fullNamePlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    specialtyLabel: string;
    specialtyPlaceholder: string;
    licenseLabel: string;
    licensePlaceholder: string;
    registerBtn: string;
    registrationRegisterBtn: string;
    registering: string;
    registerRequiredFields: string;
    registerPasswordHint: string;
  }
> = {
  th: {
    badge: '+ Dr.Tech.Care • Hospital Staff Portal',
    registrationBadge: 'เจ้าหน้าที่ลงทะเบียนคนไข้ (STAFF-ASSISTED MODE)',
    title: 'เข้าสู่ระบบบุคลากร Dr.Tech.Care',
    registrationTitle: 'ยืนยันสิทธิ์เจ้าหน้าที่เพื่อสมัครคนไข้ใหม่',
    subtitle: 'เข้าถึงระบบบริหารเวชระเบียนคลินิกและตารางกายภาพบำบัด',
    registrationSubtitle: 'กรุณาเข้าสู่ระบบด้วยบัญชี Admin, ผอ.รพ. หรือ นักกายภาพบำบัด (PT)',
    usernameLabel: 'Username (ชื่อผู้ใช้) *',
    usernamePlaceholder: 'เช่น director หรือ pt_somchai',
    passwordLabel: 'Password (รหัสผ่าน) *',
    passwordPlaceholder: '••••••••••••',
    roleNotice: 'ระบบตรวจสอบสิทธิ์อัตโนมัติ: ผอ.รพ. / Super Admin หรือ นักกายภาพบำบัด PT',
    loggingIn: 'กำลังเข้าสู่ระบบ...',
    loginBtn: 'เข้าสู่ระบบบุคลากร',
    registrationLoginBtn: 'ยืนยันรหัสและเปิดหน้าสมัครคนไข้',
    returnToPatientMain: 'กลับหน้าหลัก (คนไข้)',
    securityNotice: 'Hospital Clinical Grade Security • HttpOnly Session Cookie • Zero-PII Leak',
    requiredFields: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่านให้ครบถ้วน',
    invalidCreds: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
    tabLogin: 'เข้าสู่ระบบ',
    tabRegister: 'สมัครสมาชิก (Admin / PT)',
    registerTitle: 'สมัครบัญชีบุคลากร Dr.Tech.Care',
    registerSubtitle: 'เปิดบัญชี Admin หรือ นักกายภาพบำบัด (PT) เพื่อเข้าใช้งานพอร์ทัลได้ทันที',
    roleLabel: 'ตำแหน่ง / บทบาท *',
    rolePt: 'นักกายภาพบำบัด (PT)',
    roleAdmin: 'ผู้ดูแลระบบ / ผอ. (Admin)',
    fullNameLabel: 'ชื่อ-นามสกุล (Full Name) *',
    fullNamePlaceholder: 'เช่น กภ.สมหญิง รักษาดี',
    phoneLabel: 'เบอร์โทรศัพท์',
    phonePlaceholder: '08X-XXX-XXXX',
    specialtyLabel: 'ความเชี่ยวชาญ / แผนก',
    specialtyPlaceholder: 'เช่น กายภาพบำบัดระบบกระดูกและกล้ามเนื้อ',
    licenseLabel: 'เลขที่ใบประกอบวิชาชีพ',
    licensePlaceholder: 'เช่น กภ. 99421 (ถ้ามี)',
    registerBtn: 'สมัครสมาชิกและเข้าใช้งานทันที',
    registrationRegisterBtn: 'สร้างบัญชีและเปิดหน้าสมัครคนไข้ทันที',
    registering: 'กำลังสร้างบัญชีบุคลากร...',
    registerRequiredFields: 'กรุณากรอกชื่อ-นามสกุล, Username และรหัสผ่านอย่างน้อย 4 ตัวอักษร',
    registerPasswordHint: 'ตั้งรหัสผ่านอย่างน้อย 4 ตัวอักษร',
  },
  en: {
    badge: '+ Dr.Tech.Care • Hospital Staff Portal',
    registrationBadge: 'Staff-Assisted Patient Registration Mode',
    title: 'Dr.Tech.Care Hospital Staff Login',
    registrationTitle: 'Staff Verification for Patient Enrollment',
    subtitle: 'Access clinical medical records and physical therapy schedule management',
    registrationSubtitle:
      'Please sign in with Admin, Hospital Director, or Physical Therapist (PT) credentials',
    usernameLabel: 'Username *',
    usernamePlaceholder: 'e.g. director or pt_somchai',
    passwordLabel: 'Password *',
    passwordPlaceholder: '••••••••••••',
    roleNotice: 'Automatic Role Detection: Hospital Director / Super Admin or PT Specialist',
    loggingIn: 'Logging in...',
    loginBtn: 'Sign In to Staff Portal',
    registrationLoginBtn: 'Verify & Open Patient Registration',
    returnToPatientMain: 'Back to Main (Patient)',
    securityNotice: 'Hospital Clinical Grade Security • HttpOnly Session Cookie • Zero-PII Leak',
    requiredFields: 'Please fill in both username and password',
    invalidCreds: 'Invalid username or password',
    tabLogin: 'Sign In',
    tabRegister: 'Register (Admin / PT)',
    registerTitle: 'Register Dr.Tech.Care Staff Account',
    registerSubtitle: 'Create an Admin or Physical Therapist (PT) account and start immediately',
    roleLabel: 'Role *',
    rolePt: 'Physical Therapist (PT)',
    roleAdmin: 'Hospital Admin / Director',
    fullNameLabel: 'Full Name *',
    fullNamePlaceholder: 'e.g. Dr. Somying Rehab',
    phoneLabel: 'Phone Number',
    phonePlaceholder: '08X-XXX-XXXX',
    specialtyLabel: 'Specialty / Department',
    specialtyPlaceholder: 'e.g. Orthopedic Rehabilitation',
    licenseLabel: 'License Number',
    licensePlaceholder: 'e.g. PT-99421 (Optional)',
    registerBtn: 'Create Account & Enter Portal',
    registrationRegisterBtn: 'Create Account & Open Patient Registration',
    registering: 'Creating staff account...',
    registerRequiredFields: 'Please enter full name, username, and a password of at least 4 characters',
    registerPasswordHint: 'Minimum 4 characters',
  },
  cn: {
    badge: '+ Dr.Tech.Care • Hospital Staff Portal',
    registrationBadge: '医护人员协助建档模式',
    title: 'Dr.Tech.Care 医院员工登录',
    registrationTitle: '医护人员验证 • 患者建档',
    subtitle: '访问临床病历管理系统与物理康复治疗日程',
    registrationSubtitle: '请使用管理员、院长或物理康复理疗师 (PT) 账号登录验证',
    usernameLabel: '用户名 (Username) *',
    usernamePlaceholder: '例如 director 或 pt_somchai',
    passwordLabel: '密码 (Password) *',
    passwordPlaceholder: '••••••••••••',
    roleNotice: '自动权限校验：医院院长 / 超级管理员 或 物理康复理疗师 PT',
    loggingIn: '正在登录...',
    loginBtn: '登录医护系统',
    registrationLoginBtn: '验证并打开患者注册弹窗',
    returnToPatientMain: '返回首页 (患者)',
    securityNotice: 'Hospital Clinical Grade Security • HttpOnly Session Cookie • Zero-PII Leak',
    requiredFields: '请填写完整的用户名和密码',
    invalidCreds: '用户名或密码错误',
    tabLogin: '员工登录',
    tabRegister: '注册账号 (Admin / PT)',
    registerTitle: '注册 Dr.Tech.Care 医护账号',
    registerSubtitle: '创建管理员 (Admin) 或理疗师 (PT) 账号并立即进入管理后台',
    roleLabel: '职位角色 *',
    rolePt: '物理康复理疗师 (PT)',
    roleAdmin: '医院管理员 / 院长 (Admin)',
    fullNameLabel: '姓名 (Full Name) *',
    fullNamePlaceholder: '例如 李医生 / PT 专家',
    phoneLabel: '联系电话',
    phonePlaceholder: '08X-XXX-XXXX',
    specialtyLabel: '专业科室',
    specialtyPlaceholder: '例如 骨科与运动康复',
    licenseLabel: '执业医师/理疗师证号',
    licensePlaceholder: '例如 PT-99421（选填）',
    registerBtn: '注册并立即进入后台',
    registrationRegisterBtn: '创建账号并立即打开患者注册',
    registering: '正在创建账号...',
    registerRequiredFields: '请填写姓名、用户名以及至少 4 位密码',
    registerPasswordHint: '至少 4 位字符',
  },
};

export function StaffLoginModalOrPage({
  apiClient,
  onSuccess,
  onReturnToKiosk,
  authIntent = 'general',
  asModal = false,
  initialLoginAnimStatus = 'idle',
  initialSuccessStage = 'kinetic',
}: StaffLoginModalOrPageProps) {
  const { lang, setLang } = useClinicalI18n();
  const copy = STAFF_LOGIN_COPY[lang];
  const isRegistrationMode = authIntent === 'kiosk_patient_registration';

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [regRole, setRegRole] = useState<'pt' | 'super_admin'>('pt');
  const [regFullName, setRegFullName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regSpecialty, setRegSpecialty] = useState('');
  const [regLicenseNo, setRegLicenseNo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(initialLoginAnimStatus === 'checking');
  const [loginAnimStatus, setLoginAnimStatus] = useState<StaffLoginAnimStatus>(initialLoginAnimStatus);
  const [successStage, setSuccessStage] = useState<StaffSuccessStage>(initialSuccessStage);
  const [isLeavingKinetic, setIsLeavingKinetic] = useState(false);
  const [authenticatedStaff, setAuthenticatedStaff] = useState<UserAccount | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const successTimerRef = useRef<number | null>(null);
  const usernameInputRef = useRef<HTMLInputElement | null>(null);

  const clearPendingSuccessTimer = useCallback(() => {
    if (successTimerRef.current !== null) {
      window.clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      clearPendingSuccessTimer();
    };
  }, [clearPendingSuccessTimer]);

  useEffect(() => {
    if (loginAnimStatus === 'success') {
      setSuccessStage(initialSuccessStage);
      setIsLeavingKinetic(false);
      playGameSfx('unlock');
      if (typeof window !== 'undefined' && initialSuccessStage === 'kinetic') {
        const ringLockSfxId = window.setTimeout(() => {
          playGameSfx('combo', { comboCount: 4 });
        }, 1120);
        const startExitId = window.setTimeout(() => {
          setIsLeavingKinetic(true);
        }, STAFF_SUCCESS_WELCOME_SWITCH_MS - 260);
        const switchToWelcomeId = window.setTimeout(() => {
          setIsLeavingKinetic(false);
          setSuccessStage('welcome');
          playGameSfx('victory');
        }, STAFF_SUCCESS_WELCOME_SWITCH_MS);
        return () => {
          window.clearTimeout(ringLockSfxId);
          window.clearTimeout(startExitId);
          window.clearTimeout(switchToWelcomeId);
        };
      }
    } else if (loginAnimStatus === 'not_found') {
      playGameSfx('wrong');
    }
    return undefined;
  }, [loginAnimStatus, initialSuccessStage]);

  const handleReturn = useCallback(() => {
    requestSeqRef.current += 1;
    clearPendingSuccessTimer();
    if (onReturnToKiosk) {
      onReturnToKiosk();
      return;
    }
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [clearPendingSuccessTimer, onReturnToKiosk]);

  useEffect(() => {
    if (!asModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && loginAnimStatus !== 'checking' && loginAnimStatus !== 'success') {
        handleReturn();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [asModal, handleReturn, loginAnimStatus]);

  const switchMode = (nextMode: 'login' | 'register') => {
    requestSeqRef.current += 1;
    clearPendingSuccessTimer();
    setMode(nextMode);
    setError(null);
    setLoginAnimStatus('idle');
    setLoading(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || loginAnimStatus === 'checking' || loginAnimStatus === 'success') return;

    if (mode === 'register') {
      if (!regFullName.trim() || !username.trim() || password.length < 4) {
        setError(copy.registerRequiredFields);
        return;
      }
      requestSeqRef.current += 1;
      const reqSeq = requestSeqRef.current;
      const isStale = () => !mountedRef.current || requestSeqRef.current !== reqSeq;
      await executeStaffAuthSubmission({
        runRequest: async () => {
          const res = await apiClient.registerStaff({
            username: username.trim(),
            password,
            role: regRole,
            fullName: regFullName.trim(),
            phone: regPhone.trim() || undefined,
            specialty: regSpecialty.trim() || undefined,
            licenseNo: regLicenseNo.trim() || undefined,
          });
          if (!isStale()) {
            setAuthenticatedStaff(res.user);
          }
          return res.user;
        },
        setAnimStatus: setLoginAnimStatus,
        setLoading,
        setError,
        onSuccess,
        isStale,
        redirectDelayMs: STAFF_SUCCESS_TOTAL_REDIRECT_MS,
        scheduleTimer: (fn, ms) => {
          clearPendingSuccessTimer();
          if (isStale()) return -1;
          const tid = window.setTimeout(() => {
            successTimerRef.current = null;
            if (isStale()) return;
            fn();
          }, ms);
          successTimerRef.current = tid;
          return tid;
        },
        treatErrorAsNotFound: false,
        fallbackErrorMsg: copy.invalidCreds,
      });
      return;
    }

    if (!username.trim() || !password) {
      setError(copy.requiredFields);
      return;
    }

    requestSeqRef.current += 1;
    const reqSeq = requestSeqRef.current;
    const isStale = () => !mountedRef.current || requestSeqRef.current !== reqSeq;
    await executeStaffAuthSubmission({
      runRequest: async () => {
        const res = await apiClient.login(username.trim(), password);
        if (!isStale()) {
          setAuthenticatedStaff(res.user);
        }
        return res.user;
      },
      setAnimStatus: setLoginAnimStatus,
      setLoading,
      setError,
      onSuccess,
      isStale,
      redirectDelayMs: STAFF_SUCCESS_TOTAL_REDIRECT_MS,
      scheduleTimer: (fn, ms) => {
        clearPendingSuccessTimer();
        if (isStale()) return -1;
        const tid = window.setTimeout(() => {
          successTimerRef.current = null;
          if (isStale()) return;
          fn();
        }, ms);
        successTimerRef.current = tid;
        return tid;
      },
      treatErrorAsNotFound: true,
      fallbackErrorMsg: copy.invalidCreds,
    });
  };

  const isCheckingOrSuccess = loading || loginAnimStatus === 'checking' || loginAnimStatus === 'success';

  const wrapperClass = asModal
    ? 'fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-[#061838]/48 backdrop-blur-md animate-backdrop-fade'
    : 'animate-view-enter azure-luxury-canvas azure-dot-grid min-h-screen flex items-center justify-center p-2 sm:p-4 relative overflow-hidden';

  return (
    <div
      className={wrapperClass}
      onClick={(e) => {
        if (asModal && !isCheckingOrSuccess && e.target === e.currentTarget) handleReturn();
      }}
    >
      {!asModal && <AzureNeuralCanvas nodeCount={34} />}
      {loginAnimStatus === 'success' ? (
        <div
          data-testid="staff-login-success-stage"
          style={{
            boxShadow: '0 28px 72px -18px rgba(15, 23, 42, 0.22)',
          }}
          className="relative w-full max-w-lg sm:max-w-xl min-h-[430px] sm:min-h-[480px] rounded-[36px] border border-slate-200/90 bg-white px-8 py-12 shadow-2xl overflow-hidden flex flex-col items-center justify-center animate-popup-spring"
        >
          {/* Twinkling 4-Point Crisp Vector Sparkles on Pure Flat White */}
          {SUCCESS_TWINKLE_STARS.map((star, idx) => (
            <svg
              key={idx}
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              style={{ ['--sdelay' as string]: star.delay }}
              className={`auth-success-star pointer-events-none absolute ${star.className} ${star.sizeClass}`}
            >
              <path
                d="M12 1.5 L14.6 9.4 L22.5 12 L14.6 14.6 L12 22.5 L9.4 14.6 L1.5 12 L9.4 9.4 Z"
                fill={star.color}
              />
            </svg>
          ))}

          {successStage === 'kinetic' ? (
            /* ACT 1: Vibrant Multi-Wave Kinetic Success Celebration on Clean White */
            <div
              className={`relative flex flex-col items-center justify-center w-full ${
                isLeavingKinetic ? 'auth-success-stage-exit' : ''
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-[96px] sm:top-[112px] left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
              >
                {/* 3 Crisp Staggered Expanding Sonar Rings */}
                <div className="auth-success-shockwave-1 absolute h-44 w-44 sm:h-52 sm:w-52 rounded-full border-2 border-sky-400/65" />
                <div className="auth-success-shockwave-2 absolute h-44 w-44 sm:h-52 sm:w-52 rounded-full border-2 border-[#0284C7]/55" />
                <div className="auth-success-shockwave-3 absolute h-44 w-44 sm:h-52 sm:w-52 rounded-full border-2 border-[#0F4C81]/45" />

                {/* 12 Radial Starburst Firework Rays on Ring Closure */}
                {SUCCESS_FIREWORK_RAYS.map((ray, idx) => (
                  <span
                    key={idx}
                    style={{
                      ['--rdeg' as string]: ray.deg,
                      ['--rdelay' as string]: ray.delay,
                      backgroundColor: ray.color,
                    }}
                    className="auth-success-ray absolute h-6 w-1 rounded-full"
                  />
                ))}

                {/* Rotating Dual Precision Orbital Rings */}
                <svg
                  viewBox="0 0 260 260"
                  fill="none"
                  className="auth-success-orbit absolute h-64 w-64 sm:h-72 sm:w-72"
                >
                  <circle
                    cx="130"
                    cy="130"
                    r="108"
                    stroke="rgba(2, 132, 199, 0.28)"
                    strokeWidth="2"
                    strokeDasharray="10 14"
                  />
                  <circle cx="130" cy="22" r="6" fill="#0F4C81" />
                  <circle cx="224" cy="184" r="5" fill="#0ea5e9" />
                  <circle cx="36" cy="184" r="4.5" fill="#38bdf8" />
                </svg>

                <svg
                  viewBox="0 0 260 260"
                  fill="none"
                  className="auth-success-orbit-reverse absolute h-56 w-56 sm:h-64 sm:w-64"
                >
                  <circle
                    cx="130"
                    cy="130"
                    r="116"
                    stroke="rgba(14, 165, 233, 0.24)"
                    strokeWidth="1.5"
                    strokeDasharray="4 16"
                  />
                  <circle cx="246" cy="130" r="4" fill="#0284c7" />
                  <circle cx="14" cy="130" r="4" fill="#7dd3fc" />
                </svg>

                {/* 22-Piece Two-Wave Geometric Vector Confetti */}
                <div
                  data-testid="staff-login-confetti-burst"
                  className="absolute inset-0 flex items-center justify-center"
                >
                  {SUCCESS_CONFETTI_PIECES.map((piece, idx) => (
                    <span
                      key={idx}
                      style={{
                        ['--cx' as string]: piece.cx,
                        ['--cy' as string]: piece.cy,
                        ['--crot' as string]: piece.crot,
                        ['--cdelay' as string]: piece.cdelay,
                        backgroundColor: piece.shape === 'ring' ? 'transparent' : piece.color,
                        borderColor: piece.shape === 'ring' ? piece.color : undefined,
                      }}
                      className={`auth-confetti-burst absolute ${
                        piece.shape === 'pill'
                          ? 'h-2.5 w-6 rounded-full'
                          : piece.shape === 'diamond'
                            ? 'h-3.5 w-3.5 rotate-45 rounded-[3px]'
                            : piece.shape === 'ring'
                              ? 'h-4 w-4 rounded-full border-[2.5px]'
                              : 'h-3 w-3 rounded-full'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Giant Hero Kinetic Checkmark + Big Bold "Success" */}
              <div className="relative z-10">
                <KineticAuthStatusBadge
                  status="success"
                  testId="staff-login-success-panel"
                  subtitle=""
                  hero
                />
              </div>
            </div>
          ) : (
            /* ACT 2: Staff Brand Welcome Showcase ("ยินดีต้อนรับสู่บุคลากรของเรา" + Official Dr.Tech.Care Logo) */
            <div
              data-testid="staff-login-welcome-panel"
              className="auth-welcome-stage-in relative flex flex-col items-center justify-center text-center w-full"
            >
              {/* Logo Halo Rings + Celebratory Second Confetti Burst */}
              <div className="relative flex items-center justify-center mb-6">
                <div
                  aria-hidden="true"
                  className="auth-success-shockwave-1 pointer-events-none absolute h-32 w-32 sm:h-36 sm:w-36 rounded-full border-2 border-[#0284C7]/55"
                />
                <div
                  aria-hidden="true"
                  className="auth-success-shockwave-2 pointer-events-none absolute h-32 w-32 sm:h-36 sm:w-36 rounded-full border-2 border-sky-400/55"
                />

                <div
                  aria-hidden="true"
                  data-testid="staff-welcome-confetti-burst"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  {WELCOME_CONFETTI_PIECES.map((piece, idx) => (
                    <span
                      key={idx}
                      style={{
                        ['--cx' as string]: piece.cx,
                        ['--cy' as string]: piece.cy,
                        ['--crot' as string]: piece.crot,
                        ['--cdelay' as string]: piece.cdelay,
                        backgroundColor: piece.shape === 'ring' ? 'transparent' : piece.color,
                        borderColor: piece.shape === 'ring' ? piece.color : undefined,
                      }}
                      className={`auth-confetti-burst absolute ${
                        piece.shape === 'pill'
                          ? 'h-2.5 w-6 rounded-full'
                          : piece.shape === 'diamond'
                            ? 'h-3.5 w-3.5 rotate-45 rounded-[3px]'
                            : piece.shape === 'ring'
                              ? 'h-4 w-4 rounded-full border-[2.5px]'
                              : 'h-3 w-3 rounded-full'
                      }`}
                    />
                  ))}
                </div>

                {/* Official หมอเทค Dr.Tech.Care Logo Emblem */}
                <div
                  data-testid="staff-welcome-project-logo"
                  className="auth-welcome-logo relative overflow-hidden flex h-28 w-28 sm:h-32 sm:w-32 items-center justify-center rounded-[30px] drop-shadow-[0_20px_35px_rgba(14,165,233,0.45)]"
                >
                  <DrTechCareLogo variant="icon" className="relative z-10 h-full w-full" />
                  <div
                    aria-hidden="true"
                    className="auth-success-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/2 z-20 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                  />
                </div>
              </div>

              {/* Project Wordmark */}
              <div className="auth-welcome-text">
                <h2
                  data-testid="staff-welcome-project-name"
                  className="text-4xl sm:text-5xl font-black tracking-tight bg-gradient-to-r from-[#0B2545] via-[#0F4C81] to-[#0EA5E9] bg-clip-text text-transparent leading-tight"
                  style={{ fontFamily: "'Prompt', 'Inter', 'IBM Plex Sans Thai', sans-serif" }}
                >
                  Dr.Tech.Care
                </h2>
              </div>

              {/* Center Expanding Gradient Hairline Divider */}
              <div
                aria-hidden="true"
                className="auth-welcome-divider my-4 h-1 w-28 rounded-full bg-gradient-to-r from-[#0B2545] via-[#0284C7] to-[#38BDF8]"
              />

              {/* Warm Staff Welcome Headline */}
              <p
                data-testid="staff-welcome-headline"
                className="auth-welcome-subtext text-xl sm:text-2xl font-extrabold text-[#0B2545] tracking-tight"
                style={{ fontFamily: "'Prompt', 'IBM Plex Sans Thai', sans-serif" }}
              >
                ยินดีต้อนรับสู่บุคลากรของเรา
              </p>

              {authenticatedStaff?.fullName && (
                <div className="auth-welcome-subtext mt-3 inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-4 py-1 text-xs sm:text-sm font-extrabold text-[#0F4C81]">
                  <BadgeCheck className="h-4 w-4 text-[#0284C7] shrink-0" />
                  <span>{authenticatedStaff.fullName}</span>
                </div>
              )}

              {/* Sleek Portal Entry Progress Bar */}
              <div
                aria-hidden="true"
                className="mt-7 h-1.5 w-44 sm:w-52 overflow-hidden rounded-full bg-sky-100"
              >
                <div className="auth-welcome-bar-fill h-full w-full rounded-full bg-gradient-to-r from-[#0B2545] via-[#0284C7] to-[#38BDF8] game-progress-stripes" />
              </div>
            </div>
          )}
        </div>
      ) : (
      <div
        style={{ boxShadow: '0 32px 76px -20px rgba(7, 30, 68, 0.34)' }}
        className={`azure-holo-shell azure-keynote-reveal w-full ${asModal ? 'max-w-lg sm:max-w-xl' : 'max-w-lg lg:max-w-4xl'} rounded-[36px] relative z-10`}
      >
        <div aria-hidden="true" className="azure-holo-rotor" />
        <div className={`azure-holo-inner azure-glass-panel border-0 rounded-[34px] overflow-hidden relative max-h-[92dvh] overflow-y-auto ${!asModal ? 'lg:grid lg:grid-cols-12' : ''}`}>
        {/* Signature Deep Navy -> Sky Blue -> Soft Mint luminous top ribbon */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#071E44] via-[#0EA5E9] to-[#34D399] z-20"
        />

        {/* Desktop Left Column: Executive Matte Clinical Command Showcase */}
        {!asModal && (
          <aside className="hidden lg:flex lg:col-span-5 admin-command-hero flex-col justify-between p-7 text-white relative overflow-hidden">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-300/35 bg-emerald-400/15 px-3 py-1 text-[10px] font-extrabold tracking-[0.14em] text-emerald-200 uppercase">
                <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                <span>CLINICAL COMMAND PORTAL • 60FPS</span>
              </div>

              {/* 3D Orbital Gyroscope Medallion */}
              <div className="pt-3 pb-1 flex flex-col items-center text-center">
                <div className="azure-gyro-scene relative flex h-32 w-32 items-center justify-center">
                  <div
                    aria-hidden="true"
                    className="azure-gyro-ring-x absolute inset-0 rounded-full border-2 border-sky-300/50"
                  />
                  <div
                    aria-hidden="true"
                    className="azure-gyro-ring-y absolute inset-2 rounded-full border border-emerald-300/55"
                  />
                  <div
                    aria-hidden="true"
                    className="azure-gyro-ring-z absolute inset-4 rounded-full border border-dashed border-sky-200/45"
                  />
                  <div className="relative z-10 flex h-18 w-18 items-center justify-center rounded-2xl bg-[#0A2550] border border-sky-300/40 p-1.5 shadow-lg">
                    <DrTechCareLogo variant="icon" className="h-full w-full" />
                  </div>
                </div>

                <h2 className="mt-3 text-xl font-black tracking-tight text-white">
                  หมอเทค Dr.Tech.Care
                </h2>
                <p className="mt-1 text-xs text-sky-100/80 font-medium leading-relaxed">
                  {lang === 'en'
                    ? 'Intelligent Elderly Rehab & Hospital Operations'
                    : lang === 'cn'
                      ? '老年智能物理康复与临床指挥平台'
                      : 'ศูนย์บัญชาการระบบฟื้นฟูกายภาพบำบัดอัจฉริยะ'}
                </p>
              </div>

              {/* Live 60FPS Clinical ECG Waveform */}
              <div className="rounded-2xl bg-[#05142E]/75 border border-sky-300/20 px-3 py-2">
                <svg viewBox="0 0 260 44" className="h-10 w-full" aria-hidden="true">
                  <defs>
                    <linearGradient id="staffLoginEcg" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#38BDF8" />
                      <stop offset="55%" stopColor="#2DD4BF" />
                      <stop offset="100%" stopColor="#34D399" />
                    </linearGradient>
                  </defs>
                  <line x1="0" y1="22" x2="260" y2="22" stroke="rgba(125,211,252,0.14)" strokeWidth="1" />
                  <path
                    d="M0 24 L42 24 L52 24 L58 17 L64 29 L72 6 L80 39 L87 20 L94 24 L148 24 L158 16 L164 28 L172 8 L180 37 L188 21 L195 24 L260 24"
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.2)"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M0 24 L42 24 L52 24 L58 17 L64 29 L72 6 L80 39 L87 20 L94 24 L148 24 L158 16 L164 28 L172 8 L180 37 L188 21 L195 24 L260 24"
                    fill="none"
                    stroke="url(#staffLoginEcg)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="admin-ecg-trace"
                  />
                </svg>
              </div>
            </div>

            {/* 3 Crisp Telemetry Capability Pills */}
            <div className="space-y-2 pt-4">
              {[
                {
                  Icon: ScanFace,
                  title: 'Rust 1024-D Biometric Gate',
                  desc: lang === 'en' ? 'Anti-spoof 3D liveness verification' : lang === 'cn' ? '三维活体防伪身份校验' : 'ยืนยันใบหน้า 3D ป้องกันภาพปลอม',
                  color: 'text-sky-300',
                },
                {
                  Icon: Activity,
                  title: '15-Pose AI Rehab Engine',
                  desc: lang === 'en' ? 'Sub-millisecond WASM joint telemetry' : lang === 'cn' ? '高精度关节角度与康复追踪' : 'วัดมุมข้อต่อกายภาพแบบเรียลไทม์',
                  color: 'text-emerald-300',
                },
                {
                  Icon: Wifi,
                  title: 'Realtime Hospital Cloud Sync',
                  desc: lang === 'en' ? 'Unified EHR & clinical scheduling' : lang === 'cn' ? '云端病历与排班同步' : 'เชื่อมข้อมูลเวชระเบียนและตารางฝึก',
                  color: 'text-cyan-300',
                },
              ].map((cap, idx) => (
                <motion.div
                  key={cap.title}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 28, delay: 0.08 + idx * 0.08 }}
                  className="flex items-center gap-3 rounded-xl border border-sky-200/18 bg-white/8 px-3 py-2.5"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 border border-white/15">
                    <cap.Icon className={`h-4 w-4 ${cap.color}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-extrabold text-white truncate">{cap.title}</div>
                    <div className="text-[10.5px] text-sky-100/75 truncate">{cap.desc}</div>
                  </div>
                </motion.div>
              ))}
            </div>
          </aside>
        )}

        <div className={!asModal ? 'lg:col-span-7 flex flex-col relative' : 'flex flex-col relative'}>
        {/* Top-Right Language Switcher */}
        <div className="sm:absolute sm:top-5 sm:right-5 z-10 flex justify-end px-6 pt-5 sm:p-0">
          <div
            className="inline-flex items-center gap-1 rounded-2xl bg-sky-100/75 border border-sky-200/90 p-1 shadow-2xs"
            data-testid="staff-login-language-switcher"
          >
            <Globe className="w-3.5 h-3.5 text-[#0284C7] ml-1.5 mr-0.5 shrink-0" />
            {LANG_OPTIONS.map((opt) => {
              const active = lang === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setLang(opt.code)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-black transition cursor-pointer flex items-center gap-1 ${
                    active
                      ? 'bg-gradient-to-r from-[#071E44] to-[#0284C7] text-white shadow-sm'
                      : 'text-[#0F4C81]/80 hover:bg-white hover:text-[#071E44]'
                  }`}
                >
                  <span className="text-[10px] opacity-85">{opt.prefix}</span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Header Section */}
        <div className="pt-5 sm:pt-6 pb-2 px-6 sm:px-8 text-center flex flex-col items-center">
          <DrTechCareLogo
            key={mode}
            variant="full"
            data-testid="staff-login-brand-logo"
            className="animate-card-enter h-20 sm:h-22 w-auto mb-2 drop-shadow-sm"
          />

          <span className="inline-block px-3.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[#0F4C81] text-xs font-extrabold tracking-wide mb-2">
            {isRegistrationMode ? copy.registrationBadge : copy.badge}
          </span>

          <h1 className="text-2xl sm:text-[28px] font-black text-[#0B2545] tracking-normal">
            {mode === 'register'
              ? copy.registerTitle
              : isRegistrationMode
                ? copy.registrationTitle
                : copy.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed max-w-md mx-auto">
            {mode === 'register'
              ? copy.registerSubtitle
              : isRegistrationMode
                ? copy.registrationSubtitle
                : copy.subtitle}
          </p>

          {/* Login / Register Mode Toggle */}
          <div className="mt-3.5 w-full grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-sky-50/90 border border-sky-200">
            <button
              type="button"
              data-testid="staff-mode-login"
              onClick={() => switchMode('login')}
              className={`relative h-11 px-3 rounded-xl text-xs sm:text-sm font-extrabold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                mode === 'login'
                  ? 'text-white'
                  : 'text-[#0F4C81] hover:bg-white/80 hover:text-[#0B2545]'
              }`}
            >
              {mode === 'login' && (
                <motion.span
                  layoutId="staff-login-mode-pill"
                  transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                  className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] shadow-sm"
                />
              )}
              <Shield className="relative z-10 w-4 h-4 shrink-0" />
              <span className="relative z-10 truncate">{copy.tabLogin}</span>
            </button>
            <button
              type="button"
              data-testid="staff-mode-register"
              onClick={() => switchMode('register')}
              className={`relative h-11 px-3 rounded-xl text-xs sm:text-sm font-extrabold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                mode === 'register'
                  ? 'text-white'
                  : 'text-[#0F4C81] hover:bg-white/80 hover:text-[#0B2545]'
              }`}
            >
              {mode === 'register' && (
                <motion.span
                  layoutId="staff-login-mode-pill"
                  transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                  className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] shadow-sm"
                />
              )}
              <UserPlus className="relative z-10 w-4 h-4 shrink-0" />
              <span className="relative z-10 truncate">{copy.tabRegister}</span>
            </button>
          </div>
        </div>

        {/* Not Found Animated Panel */}
        {loginAnimStatus === 'not_found' && (
              <div className="mx-6 sm:mx-10 mt-3">
                <KineticAuthStatusBadge
                  status="not_found"
                  id="staff-login-error"
                  testId="staff-login-not-found-panel"
                  heading="ไม่พบบัญชี"
                  subtitle="ไม่พบชื่อผู้ใช้หรือรหัสผ่านนี้ในระบบคลินิก"
                  noAccountLabel="ไม่มีบัญชี"
                  secondaryLabel="สมัครสมาชิก (Admin / PT)"
                  onNoAccountClick={() => {
                    setLoginAnimStatus('idle');
                    setError(null);
                    usernameInputRef.current?.focus();
                  }}
                  onSecondaryClick={() => switchMode('register')}
                />
              </div>
            )}

            {/* Validation / Non-Credential Error Alert */}
            {error && loginAnimStatus !== 'not_found' && (
              <div
                id="staff-login-error"
                data-testid="staff-login-error"
                className="mx-6 sm:mx-10 mt-2 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-2.5 font-medium animate-toast-in animate-gentle-shake"
              >
                <AlertCircle className="w-5 h-5 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {/* Form Body */}
            <form key={mode} onSubmit={handleSubmit} className="px-6 sm:px-8 pt-3 pb-5 space-y-3.5 animate-panel-switch">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  {copy.roleLabel}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="staff-register-role-pt"
                    onClick={() => setRegRole('pt')}
                    className={`h-11 px-3 rounded-xl text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                      regRole === 'pt'
                        ? 'btn-azure-soft text-[#0B2545]'
                        : 'btn-azure-white text-[#0F4C81]'
                    }`}
                  >
                    {copy.rolePt}
                  </button>
                  <button
                    type="button"
                    data-testid="staff-register-role-admin"
                    onClick={() => setRegRole('super_admin')}
                    className={`h-11 px-3 rounded-xl text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                      regRole === 'super_admin'
                        ? 'btn-azure-soft text-[#0B2545]'
                        : 'btn-azure-white text-[#0F4C81]'
                    }`}
                  >
                    {copy.roleAdmin}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="staff-register-fullname"
                  className="block text-sm font-semibold text-slate-700 mb-1.5"
                >
                  {copy.fullNameLabel}
                </label>
                <div className="relative flex items-center">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10 flex items-center justify-center w-5 h-5">
                    <User className="w-5 h-5" />
                  </div>
                  <input
                    id="staff-register-fullname"
                    data-testid="staff-register-fullname"
                    name="fullName"
                    type="text"
                    required
                    placeholder={copy.fullNamePlaceholder}
                    value={regFullName}
                    onChange={(e) => setRegFullName(e.target.value)}
                    className="w-full h-12 pl-11 pr-4 py-2.5 bg-sky-50/40 border border-sky-200 rounded-2xl text-base text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7] focus:ring-4 focus:ring-sky-400/20 transition shadow-xs"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="staff-login-username"
              className="block text-sm sm:text-base font-semibold text-slate-700 mb-2"
            >
              {copy.usernameLabel}
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10 flex items-center justify-center w-5 h-5">
                <User className="w-5 h-5" />
              </div>
              <input
                ref={usernameInputRef}
                id="staff-login-username"
                data-testid="staff-login-username"
                name="username"
                type="text"
                required
                disabled={isCheckingOrSuccess}
                autoComplete="username"
                placeholder={copy.usernamePlaceholder}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (loginAnimStatus === 'not_found') {
                    setLoginAnimStatus('idle');
                    setError(null);
                  }
                }}
                className="w-full h-13 pl-11 pr-4 py-3 bg-sky-50/40 border border-sky-200 rounded-2xl text-base text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7] focus:ring-4 focus:ring-sky-400/20 transition shadow-xs disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="staff-login-password"
              className="block text-sm sm:text-base font-semibold text-slate-700 mb-2"
            >
              {copy.passwordLabel}
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10 flex items-center justify-center w-5 h-5">
                <Lock className="w-5 h-5" />
              </div>
              <input
                id="staff-login-password"
                data-testid="staff-login-password"
                name="password"
                type="password"
                required
                disabled={isCheckingOrSuccess}
                minLength={mode === 'register' ? 4 : undefined}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder={mode === 'register' ? copy.registerPasswordHint : copy.passwordPlaceholder}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (loginAnimStatus === 'not_found') {
                    setLoginAnimStatus('idle');
                    setError(null);
                  }
                }}
                className="w-full h-13 pl-11 pr-4 py-3 bg-sky-50/40 border border-sky-200 rounded-2xl text-base text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7] focus:ring-4 focus:ring-sky-400/20 transition shadow-xs disabled:opacity-60"
              />
            </div>
          </div>

          {mode === 'register' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="staff-register-phone"
                  className="block text-xs sm:text-sm font-semibold text-slate-700 mb-1.5"
                >
                  {copy.phoneLabel}
                </label>
                <div className="relative flex items-center">
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10">
                    <Phone className="w-4 h-4" />
                  </div>
                  <input
                    id="staff-register-phone"
                    data-testid="staff-register-phone"
                    name="phone"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={10}
                    placeholder={copy.phonePlaceholder}
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    className="w-full h-11 pl-9 pr-3 bg-sky-50/40 border border-sky-200 rounded-xl text-sm text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staff-register-specialty"
                  className="block text-xs sm:text-sm font-semibold text-slate-700 mb-1.5"
                >
                  {copy.specialtyLabel}
                </label>
                <div className="relative flex items-center">
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10">
                    <Briefcase className="w-4 h-4" />
                  </div>
                  <input
                    id="staff-register-specialty"
                    data-testid="staff-register-specialty"
                    name="specialty"
                    type="text"
                    placeholder={copy.specialtyPlaceholder}
                    value={regSpecialty}
                    onChange={(e) => setRegSpecialty(e.target.value)}
                    className="w-full h-11 pl-9 pr-3 bg-sky-50/40 border border-sky-200 rounded-xl text-sm text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7]"
                  />
                </div>
              </div>

              {regRole === 'pt' && (
                <div className="sm:col-span-2">
                  <label
                    htmlFor="staff-register-license"
                    className="block text-xs sm:text-sm font-semibold text-slate-700 mb-1.5"
                  >
                    {copy.licenseLabel}
                  </label>
                  <div className="relative flex items-center">
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 z-10">
                      <BadgeCheck className="w-4 h-4" />
                    </div>
                    <input
                      id="staff-register-license"
                      data-testid="staff-register-license"
                      name="licenseNo"
                      type="text"
                      placeholder={copy.licensePlaceholder}
                      value={regLicenseNo}
                      onChange={(e) => setRegLicenseNo(e.target.value)}
                      className="w-full h-11 pl-9 pr-3 bg-sky-50/40 border border-sky-200 rounded-xl text-sm text-[#0B2545] placeholder-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7]"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Automatic Role Notice */}
          {mode === 'login' && (
            <div className="p-4 rounded-2xl bg-sky-50/90 border border-sky-200 text-[#0B3A66] text-xs sm:text-sm flex items-start gap-3">
              <Info className="w-5 h-5 shrink-0 mt-0.5 text-[#0284C7]" />
              <span className="leading-relaxed">{copy.roleNotice}</span>
            </div>
          )}

          {/* Submit Button */}
          <button
            id="staff-login-submit-btn"
            data-testid="staff-login-submit-btn"
            type="submit"
            disabled={isCheckingOrSuccess}
            className="btn-primary-sheen btn-azure-primary btn-azure-glow azure-btn-stagger-1 w-full h-13 py-3.5 px-6 rounded-2xl text-white font-bold text-base sm:text-lg flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isCheckingOrSuccess ? (
              <>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="w-5 h-5 animate-spin text-white shrink-0"
                  aria-hidden="true"
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="9"
                    stroke="currentColor"
                    strokeWidth="2.8"
                    className="opacity-30"
                  />
                  <path
                    d="M21 12a9 9 0 0 0-9-9"
                    stroke="currentColor"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                </svg>
                <span>{mode === 'register' ? copy.registering : 'กำลังตรวจสอบบัญชี...'}</span>
              </>
            ) : (
              <>
                {mode === 'register' ? (
                  <UserPlus className="w-5 h-5 shrink-0 icon-bounce-hover" />
                ) : (
                  <ArrowRight className="w-5 h-5 shrink-0 icon-arrow-hover" />
                )}
                <span>
                  {mode === 'register'
                    ? isRegistrationMode
                      ? copy.registrationRegisterBtn
                      : copy.registerBtn
                    : isRegistrationMode
                      ? copy.registrationLoginBtn
                      : copy.loginBtn}
                </span>
              </>
            )}
          </button>

          {/* Back to Kiosk Button */}
          <button
            id="staff-login-return-kiosk-btn"
            data-testid="staff-login-return-kiosk-btn"
            type="button"
            onClick={handleReturn}
            className="btn-azure-white azure-btn-stagger-2 w-full h-12 px-4 rounded-2xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0 text-[#0284C7] icon-arrow-hover" />
            <span>{copy.returnToPatientMain}</span>
          </button>
        </form>

        {/* Bottom Security Notice */}
        <div className="mt-auto py-3.5 px-8 bg-sky-50/70 border-t border-sky-100 text-center text-xs text-[#0F4C81]/80 font-semibold">
          {copy.securityNotice}
        </div>
        </div>
        </div>
      </div>
      )}
    </div>
  );
}
