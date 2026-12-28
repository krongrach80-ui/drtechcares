import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { DrTechCaresApiClient, UserAccount } from '@drtechcares/api-client';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Eye,
  EyeOff,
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
import { DoctorOtterLiveRig } from './components/DoctorOtterLiveRig';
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
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'none' | 'username' | 'password'>('none');
  const [submitHovered, setSubmitHovered] = useState(false);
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
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 28 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
        style={{ boxShadow: '0 52px 130px -24px rgba(7, 30, 68, 0.42), 0 24px 54px -16px rgba(14, 165, 233, 0.28)' }}
        className={`w-[94vw] ${asModal ? 'max-w-3xl sm:max-w-[840px]' : 'max-w-3xl lg:max-w-5xl'} rounded-[48px] border-2 border-white/80 overflow-hidden relative z-10`}
      >
        <div className={`staff-login-theme-surface rounded-[46px] overflow-hidden relative max-h-[95dvh] overflow-y-auto ${!asModal ? 'lg:grid lg:grid-cols-12' : ''}`}>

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

        <div className={!asModal ? 'lg:col-span-7 flex flex-col relative overflow-hidden' : 'flex flex-col relative overflow-hidden'}>
        {/* Living Dr.Tech.Care Theme Color Aurora Waves (Reactive to Focus & Status) */}
        <motion.div
          aria-hidden="true"
          animate={{
            x: [0, 70, -25, 0],
            y: [0, -24, 36, 0],
            scale: [1, 1.24, 0.92, 1],
            opacity: loginAnimStatus === 'not_found' ? [0.45, 0.72, 0.45] : focusedField === 'username' ? [0.58, 0.78, 0.58] : [0.42, 0.62, 0.42],
          }}
          transition={{ duration: 8.5, repeat: Infinity, ease: 'easeInOut' }}
          className={`pointer-events-none absolute -top-28 -left-24 h-96 w-96 rounded-full blur-[68px] transition-colors duration-700 ${
            loginAnimStatus === 'not_found'
              ? 'bg-rose-400/55'
              : focusedField === 'password' && !showPassword
                ? 'bg-emerald-400/50'
                : 'bg-[#38BDF8]/58'
          }`}
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: [0, -68, 28, 0],
            y: [0, 34, -22, 0],
            scale: [1, 0.92, 1.26, 1],
            opacity: focusedField === 'password' ? [0.58, 0.78, 0.58] : [0.42, 0.64, 0.42],
          }}
          transition={{ duration: 9.8, repeat: Infinity, ease: 'easeInOut' }}
          className={`pointer-events-none absolute -top-16 -right-24 h-[26rem] w-[26rem] rounded-full blur-[72px] transition-colors duration-700 ${
            loginAnimStatus === 'not_found'
              ? 'bg-amber-300/50'
              : 'bg-[#2DD4BF]/55'
          }`}
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: [0, 56, -42, 0],
            y: [0, -34, 22, 0],
            scale: [0.95, 1.18, 0.96, 0.95],
          }}
          transition={{ duration: 11.2, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute bottom-10 -left-24 h-80 w-80 rounded-full bg-[#60A5FA]/40 blur-[74px]"
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: [0, -54, 34, 0],
            y: [0, -28, 26, 0],
            scale: [1, 1.22, 0.94, 1],
          }}
          transition={{ duration: 10.4, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -bottom-24 -right-20 h-96 w-96 rounded-full bg-[#34D399]/44 blur-[74px]"
        />

        {/* Animated Soft Translucent Bottom Wave Crest */}
        <svg
          aria-hidden="true"
          viewBox="0 0 840 160"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-36 w-full opacity-55"
        >
          <defs>
            <linearGradient id="staffLoginWaveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="50%" stopColor="#2DD4BF" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#34D399" stopOpacity="0.3" />
            </linearGradient>
          </defs>
          <motion.path
            animate={{
              d: [
                'M0,96 C190,152 380,44 600,98 C720,128 790,104 840,86 L840,160 L0,160 Z',
                'M0,74 C210,34 420,144 640,84 C745,56 800,82 840,98 L840,160 L0,160 Z',
                'M0,96 C190,152 380,44 600,98 C720,128 790,104 840,86 L840,160 L0,160 Z',
              ],
            }}
            transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
            fill="url(#staffLoginWaveGrad)"
          />
        </svg>

        {/* Floating Luminous Theme Sparkles Rising Gently */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {[
            { left: '10%', top: '18%', size: 'h-3.5 w-3.5', color: 'bg-[#38BDF8]/65', dur: 5.4, delay: 0 },
            { left: '84%', top: '15%', size: 'h-4 w-4', color: 'bg-[#34D399]/65', dur: 6.2, delay: 0.8 },
            { left: '17%', top: '44%', size: 'h-2.5 w-2.5', color: 'bg-[#22D3EE]/70', dur: 4.8, delay: 1.4 },
            { left: '88%', top: '42%', size: 'h-3 w-3', color: 'bg-[#0EA5E9]/60', dur: 5.8, delay: 0.4 },
            { left: '12%', top: '76%', size: 'h-3 w-3', color: 'bg-[#10B981]/55', dur: 6.6, delay: 1.1 },
            { left: '86%', top: '74%', size: 'h-3.5 w-3.5', color: 'bg-[#38BDF8]/60', dur: 5.2, delay: 1.8 },
          ].map((orb, idx) => (
            <motion.span
              key={idx}
              style={{ left: orb.left, top: orb.top }}
              animate={{
                y: [0, -26, 0],
                x: [0, idx % 2 === 0 ? 10 : -10, 0],
                opacity: [0.25, 0.9, 0.25],
                scale: [0.8, 1.3, 0.8],
              }}
              transition={{
                duration: orb.dur,
                delay: orb.delay,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              className={`absolute rounded-full ${orb.size} ${orb.color} blur-[1px] shadow-[0_0_16px_rgba(56,189,248,0.65)]`}
            />
          ))}
        </div>

        {(() => {
          const isShyPassword = focusedField === 'password' && !showPassword;
          const isNotFound = loginAnimStatus === 'not_found';
          const isSpeakingLive =
            focusedField === 'username' ||
            submitHovered ||
            (focusedField === 'password' && showPassword) ||
            isCheckingOrSuccess;
          const isEnergeticLive = submitHovered || (focusedField === 'password' && showPassword) || isCheckingOrSuccess;

          return (
            <div className="relative z-10 px-8 sm:px-14 pt-8 pb-2 flex flex-col items-center text-center">
              {/* GIANT Centered 60 FPS Live2D WebGL Pixar Doctor Otter Stage */}
              <div className="relative flex h-64 w-60 sm:h-76 sm:w-72 items-center justify-center my-1">
                {/* Rotating Luminous Theme Halo Behind Otter */}
                <div
                  aria-hidden="true"
                  className="staff-login-otter-halo pointer-events-none absolute inset-3 rounded-full opacity-75 blur-2xl"
                />
                <motion.div
                  aria-hidden="true"
                  animate={{ scale: [0.92, 1.08, 0.92], opacity: [0.38, 0.72, 0.38] }}
                  transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
                  className="pointer-events-none absolute inset-6 rounded-full border-2 border-white/70 bg-white/35 backdrop-blur-md shadow-[0_0_50px_rgba(56,189,248,0.28)]"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 h-6 w-44 rounded-full bg-[#071E44]/16 blur-md"
                />

                <AnimatePresence mode="wait">
                  {isShyPassword ? (
                    <motion.div
                      key="otter-shy-eyes-closed"
                      initial={{ opacity: 0, scale: 0.86, y: 12 }}
                      animate={{
                        opacity: 1,
                        scale: 1,
                        y: [0, -7, 0],
                        rotate: [-1.5, 1.5, -1.5],
                      }}
                      exit={{ opacity: 0, scale: 0.88, y: -8 }}
                      transition={{
                        opacity: { duration: 0.2 },
                        scale: { type: 'spring', stiffness: 360, damping: 22 },
                        y: { duration: 2.8, repeat: Infinity, ease: 'easeInOut' },
                        rotate: { duration: 3.2, repeat: Infinity, ease: 'easeInOut' },
                      }}
                      className="relative z-10 h-full w-full flex items-center justify-center"
                    >
                      <img
                        src="/mascot/otter-3d-wai.png"
                        alt="น้องหมอเทคหลับตาไม่แอบดูรหัสผ่าน"
                        data-testid="staff-login-brand-logo"
                        className="h-full w-full object-contain drop-shadow-[0_22px_28px_rgba(7,30,68,0.22)]"
                        draggable={false}
                      />
                    </motion.div>
                  ) : (
                    <motion.div
                      key={isNotFound ? 'otter-live-notfound' : 'otter-live-welcome'}
                      initial={{ opacity: 0, scale: 0.88, y: 12 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.9, y: -8 }}
                      transition={{ type: 'spring', stiffness: 340, damping: 24 }}
                      data-testid="staff-login-brand-logo"
                      className="relative z-10 h-full w-full flex items-center justify-center"
                    >
                      <DoctorOtterLiveRig
                        mode={isNotFound ? 'not-found-peekaboo' : 'welcome'}
                        speaking={isSpeakingLive}
                        energetic={isEnergeticLive}
                        className="h-full w-full drop-shadow-[0_20px_28px_rgba(7,30,68,0.2)]"
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Clean Iconic Brand Title with Animated Theme Color Sheen */}
              <h1 className="staff-login-theme-title mt-1 text-4xl sm:text-5xl font-black tracking-tight bg-clip-text text-transparent leading-tight">
                หมอเทค Dr.Tech.Care
              </h1>
            </div>
          );
        })()}

        {/* Not Found Animated Panel */}
        {loginAnimStatus === 'not_found' && (
          <div className="relative z-10 mx-7 sm:mx-11 mt-3">
            <KineticAuthStatusBadge
              status="not_found"
              id="staff-login-error"
              testId="staff-login-not-found-panel"
              heading="ไม่พบบัญชี"
              subtitle="ไม่พบชื่อผู้ใช้หรือรหัสผ่านนี้ในระบบคลินิก"
              noAccountLabel="ลองใหม่อีกครั้ง"
              onNoAccountClick={() => {
                setLoginAnimStatus('idle');
                setError(null);
                usernameInputRef.current?.focus();
              }}
            />
          </div>
        )}

        {/* Validation / Non-Credential Error Alert */}
        {error && loginAnimStatus !== 'not_found' && (
          <div
            id="staff-login-error"
            data-testid="staff-login-error"
            className="relative z-10 mx-7 sm:mx-11 mt-3 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-base flex items-center gap-3 font-bold animate-toast-in animate-gentle-shake"
          >
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {/* Pure Focused Login Form Body — Large Plush Floating-Label Input Cards */}
        <form onSubmit={handleSubmit} className="relative z-10 px-8 sm:px-14 pt-6 pb-10 space-y-5">
          {/* Username Tactile Input Card */}
          <motion.label
            htmlFor="staff-login-username"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06, type: 'spring', stiffness: 360, damping: 28 }}
            className={`group flex items-center gap-5 h-[88px] sm:h-[96px] px-5 rounded-[28px] border-2 backdrop-blur-md transition-all cursor-text ${
              focusedField === 'username'
                ? 'bg-white/96 border-[#0EA5E9] shadow-[0_20px_44px_-12px_rgba(14,165,233,0.48)] ring-4 ring-[#38BDF8]/22'
                : 'bg-white/82 border-white/90 shadow-[0_12px_28px_-14px_rgba(7,30,68,0.16)] hover:border-[#7DD3FC] hover:bg-white/95'
            }`}
          >
            <motion.div
              animate={focusedField === 'username' ? { scale: 1.08, rotate: -6 } : { scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 22 }}
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl transition-all ${
                focusedField === 'username'
                  ? 'bg-gradient-to-br from-[#0284C7] to-[#2563EB] text-white shadow-md shadow-sky-500/30'
                  : 'bg-white border border-[#DBEAFE] text-[#0284C7] shadow-2xs'
              }`}
            >
              <User className="w-7 h-7" />
            </motion.div>
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <span className="text-sm sm:text-base font-extrabold text-[#0284C7] tracking-wide leading-none mb-1.5">
                ชื่อผู้ใช้
              </span>
              <input
                ref={usernameInputRef}
                id="staff-login-username"
                data-testid="staff-login-username"
                name="username"
                type="text"
                required
                disabled={isCheckingOrSuccess}
                autoComplete="username"
                placeholder="กรอกชื่อผู้ใช้"
                value={username}
                onFocus={() => setFocusedField('username')}
                onBlur={() => setFocusedField((prev) => (prev === 'username' ? 'none' : prev))}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (loginAnimStatus === 'not_found') {
                    setLoginAnimStatus('idle');
                    setError(null);
                  }
                }}
                className="w-full bg-transparent text-2xl sm:text-3xl font-black text-[#071E44] placeholder-slate-400/80 focus:outline-none [&:-webkit-autofill]:shadow-[0_0_0_1000px_transparent_inset] disabled:opacity-60"
              />
            </div>
          </motion.label>

          {/* Password Tactile Input Card */}
          <motion.label
            htmlFor="staff-login-password"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12, type: 'spring', stiffness: 360, damping: 28 }}
            className={`group flex items-center gap-5 h-[88px] sm:h-[96px] px-5 rounded-[28px] border-2 backdrop-blur-md transition-all cursor-text ${
              focusedField === 'password'
                ? 'bg-white/96 border-[#10B981] shadow-[0_20px_44px_-12px_rgba(16,185,129,0.46)] ring-4 ring-[#34D399]/22'
                : 'bg-white/82 border-white/90 shadow-[0_12px_28px_-14px_rgba(7,30,68,0.16)] hover:border-[#6EE7B7] hover:bg-white/95'
            }`}
          >
            <motion.div
              animate={focusedField === 'password' ? { scale: 1.08, rotate: 6 } : { scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 22 }}
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl transition-all ${
                focusedField === 'password'
                  ? 'bg-gradient-to-br from-[#059669] to-[#10B981] text-white shadow-md shadow-emerald-500/30'
                  : 'bg-white border border-[#D1FAE5] text-[#059669] shadow-2xs'
              }`}
            >
              <Lock className="w-7 h-7" />
            </motion.div>
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <span className="text-sm sm:text-base font-extrabold text-[#059669] tracking-wide leading-none mb-1.5">
                รหัสผ่าน
              </span>
              <input
                id="staff-login-password"
                data-testid="staff-login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                disabled={isCheckingOrSuccess}
                autoComplete="current-password"
                placeholder="กรอกรหัสผ่าน"
                value={password}
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField((prev) => (prev === 'password' ? 'none' : prev))}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (loginAnimStatus === 'not_found') {
                    setLoginAnimStatus('idle');
                    setError(null);
                  }
                }}
                className="w-full bg-transparent text-2xl sm:text-3xl font-black text-[#071E44] placeholder-slate-400/80 focus:outline-none [&:-webkit-autofill]:shadow-[0_0_0_1000px_transparent_inset] disabled:opacity-60"
              />
            </div>
            <motion.button
              type="button"
              whileHover={{ scale: 1.12 }}
              whileTap={{ scale: 0.9 }}
              onClick={(e) => {
                e.preventDefault();
                setShowPassword((prev) => !prev);
              }}
              aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl text-slate-400 hover:bg-sky-50 hover:text-[#0284C7] transition cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-6 h-6" /> : <Eye className="w-6 h-6" />}
            </motion.button>
          </motion.label>

          {/* Signature 3D Glossy Pill Submit Button + Minimal Return Link */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18, type: 'spring', stiffness: 360, damping: 28 }}
            className="pt-4 flex flex-col items-center gap-4"
          >
            <motion.button
              id="staff-login-submit-btn"
              data-testid="staff-login-submit-btn"
              type="submit"
              onMouseEnter={() => setSubmitHovered(true)}
              onMouseLeave={() => setSubmitHovered(false)}
              whileHover={{ y: -3, scale: 1.015 }}
              whileTap={{ scale: 0.97 }}
              disabled={isCheckingOrSuccess}
              className="staff-login-theme-btn group relative overflow-hidden w-full h-[76px] sm:h-[84px] px-8 rounded-full text-white font-black text-2xl sm:text-3xl flex items-center justify-center gap-4 cursor-pointer shadow-[0_24px_52px_-12px_rgba(2,132,199,0.62)] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {/* Liquid Light Shimmer Sweep */}
              <motion.span
                aria-hidden="true"
                animate={{ x: ['-120%', '240%'] }}
                transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.2, ease: 'easeInOut' }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent skew-x-[-20deg]"
              />
              {isCheckingOrSuccess ? (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="relative z-10 w-7 h-7 animate-spin text-white shrink-0"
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
                  <span className="relative z-10">กำลังตรวจสอบบัญชี...</span>
                </>
              ) : (
                <>
                  <span className="relative z-10">
                    {isRegistrationMode ? copy.registrationLoginBtn : copy.loginBtn}
                  </span>
                  <motion.span
                    animate={submitHovered ? { x: [0, 6, 0] } : { x: 0 }}
                    transition={{ duration: 0.65, repeat: submitHovered ? Infinity : 0 }}
                    className="relative z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/20 ring-1 ring-white/30"
                  >
                    <ArrowRight className="w-6 h-6 shrink-0 text-[#A7F3D0]" />
                  </motion.span>
                </>
              )}
            </motion.button>

            <motion.button
              id="staff-login-return-kiosk-btn"
              data-testid="staff-login-return-kiosk-btn"
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              onClick={handleReturn}
              className="inline-flex items-center justify-center gap-2.5 rounded-full px-7 py-3 text-lg sm:text-xl font-extrabold text-[#0F4C81]/80 hover:text-[#071E44] hover:bg-white/70 backdrop-blur-sm transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5 shrink-0" />
              <span>{copy.returnToPatientMain}</span>
            </motion.button>
          </motion.div>
        </form>
        </div>
        </div>
      </motion.div>
      )}
    </div>
  );
}
