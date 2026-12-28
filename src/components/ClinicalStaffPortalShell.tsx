import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { lazyNamed } from '../lib/lazyWithRetry';
import { AdminCommandDeck } from './AdminCommandDeck';
import {
  AdminDynamicToast,
  AdminQuickInspectorDrawer,
  AdminSpotlightPalette,
} from './AdminInteractiveOverlays';
import {
  ApiError,
  DrTechCaresApiClient,
  formatLocalIsoDate,
  isAdminRole,
  resolveNextAppointmentDate,
} from '@drtechcares/api-client';
import type {
  ActiveSessionRecord,
  AuditLogRecord,
  BannedTargetRecord,
  DailyScheduleDay,
  KioskStatusRecord,
  ManagedExerciseRecord,
  ModpackRecord,
  PatientCourseRecord,
  PatientRecord,
  RehabScheduleItem,
  RehabSessionRecord,
  StaffCallRecord,
  SystemSettingsRecord,
  UserAccount,
  UserRole,
} from '@drtechcares/api-client';
import { useClinicalI18n, type ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  CLINICAL_EXERCISES,
  ELDERLY_CANONICAL_EXERCISE_SET,
  isDeprecatedExerciseRecord,
  mergeDuplicateSideExercises,
  parseExerciseCodeAndSide,
  sortExercisesElderlyUpperFirst,
  type BodySide,
  type ExerciseConfig,
} from '@drtechcares/pose-engine';
import {
  Activity,
  Award,
  Ban,
  Bell,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Command,
  Eye,
  FileText,
  Gamepad2,
  HeartHandshake,
  KeyRound,
  LayoutGrid,
  Link2,
  Lock,
  LogOut,
  Menu,
  Monitor,
  PauseCircle,
  Pencil,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScanFace,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Table2,
  Trash2,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { POSE_TEST_PATIENT, buildAll15ClinicalExercisePrescriptions } from '../hooks/useKioskSocket';
import { DrTechCareLogo } from './DrTechCareLogo';
import { PatientClinicalRecordPanel } from './PatientClinicalRecordPanel';
import { ExercisesAndModpacksWorkspace } from './ExercisesAndModpacksWorkspace';
import { RustTurboBadge } from './RustTurboBadge';
import { notifyBiometricIndexChanged } from '../lib/faceMatcher';
import {
  reconcileLocalBiometricCachesWithCloud,
  removeProfileFromLocalBiometricVault,
} from '../lib/biometricEngine';
import {
  fetchAllPatientsUnified,
  filterAdminPortalPatients,
  filterPortalStaffUsersByRole,
  normalizePatientRecord,
  type PatientScopeFilter,
} from '../lib/patientHydration';
import {
  applyCascadingPatientDeletionToState,
  cascadeDeletePatientInSupabase,
  cleanupDeletedPatientLocalStorage,
  formatCanonicalHn,
  mergePatientsIntoStaffUsersList,
  normalizeHnKey,
  unifyClinicPatientsDetailed,
  upsertPatientIntoStaffUsersState,
  upsertPatientStaffUserInSupabase,
} from '../utils/unifyPatientDirectory';
import { convertRehabSessionToAssessment } from '../lib/clinicalAssessmentStore';
import {
  computeLongitudinalProgressSummary,
  type PatientClinicalAssessmentRecord,
} from '../types/clinicalAssessment';
import {
  buildPatientProgressSummaryReport,
  buildUnifiedRehabMinigameSummary,
  type PatientProgressSummaryReport,
} from '../utils/unifiedRehabMinigameSummary';
import {
  PatientProfileAndHistoryModal,
  ResetPasswordModal,
  ScheduleCreatorAndDayModal,
  UniversalEhrLinkModal,
  WelcomeFaceScanModal,
} from './PortalSubModals';

// Lazy-load optional heavy camera/game/enrollment modals with stale-chunk guard
const PhysicalCardGame = lazyNamed(() => import('../../apps/kiosk/src/PhysicalCardGame'), 'PhysicalCardGame');
const SmartRehabKioskUI = lazyNamed(() => import('./SmartRehabKioskUI'), 'SmartRehabKioskUI');
const StaffAssistedEnrollmentModal = lazyNamed(
  () => import('./StaffAssistedEnrollmentModal'),
  'StaffAssistedEnrollmentModal',
);
const PatientProgressSummaryModal = lazyNamed(
  () => import('./PatientProgressSummaryModal'),
  'PatientProgressSummaryModal',
);

export interface ClinicalStaffPortalShellProps {
  apiClient: DrTechCaresApiClient;
  currentUser: UserAccount;
  onLogout: () => Promise<void> | void;
  onReturnToKiosk?: () => void;
  onOpenPoseTestMode?: (initialExerciseCode?: string) => void;
  initialTab?: PortalTab;
  autoOpenEnroll?: boolean;
  onAutoOpenEnrollConsumed?: () => void;
  initialPatients?: PatientRecord[];
  initialUsers?: UserAccount[];
  initialPatientScope?: PatientScopeFilter;
  initialPatientSyncError?: string | null;
}

type PortalTab = 'staff' | 'patients' | 'assessments' | 'pts' | 'exercises' | 'schedules' | 'security' | 'profile';
type SecuritySubTab = 'calls' | 'audit' | 'sessions' | 'bans' | 'kiosks';

interface PortalSectionCopy {
  nav: Record<PortalTab, string>;
  headers: Record<PortalTab, { title: string; subtitle: string }>;
  profile: {
    sidebarCardTitle: string;
    sidebarEditHint: string;
    previewTitle: string;
    editFormTitle: string;
    avatarSectionLabel: string;
    uploadPhotoBtn: string;
    presetLabel: string;
    fullNameLabel: string;
    phoneLabel: string;
    specialtyLabel: string;
    licenseLabel: string;
    bioLabel: string;
    bioPlaceholder: string;
    saveBtn: string;
    savingBtn: string;
    patientsCountLabel: string;
    savedSuccess: string;
    noPhone: string;
  };
  sidebar: {
    adminRole: string;
    ptRole: string;
    collapseTitle: string;
    dbCloud: string;
    dbNormal: string;
    dbOffline: string;
  };
  actions: {
    welcomeScan: string;
    quickCheckin: string;
    kioskBtn: string;
    returnKiosk: string;
    logout: string;
    cardGame: string;
    cloudConnected: string;
    cloudOffline: string;
  };
  staff: {
    title: string;
    subtitle: string;
    addBtn: string;
    refreshTitle: string;
    searchPlaceholder: string;
    allRoles: string;
    roleAdmin: string;
    rolePt: string;
    rolePatient: string;
    allStatus: string;
    statusActive: string;
    statusSuspended: string;
    colName: string;
    colUsername: string;
    colRole: string;
    colStatus: string;
    colActions: string;
    statusBadgeActive: string;
    statusBadgeSuspended: string;
    suspendBtn: string;
    activateBtn: string;
    resetPwdTitle: string;
    deleteTitle: string;
    emptyStaff: string;
  };
  patients: {
    title: string;
    subtitle: string;
    addBtn: string;
    searchPlaceholder: string;
    searchBtn: string;
    allFace: string;
    faceVerified: string;
    facePending: string;
    colHn: string;
    colPatientName: string;
    colAgeGender: string;
    colPhonePt: string;
    colBiometric: string;
    colActions: string;
    verifiedBadge: string;
    pendingBadge: string;
    emrBtn: string;
    scanFaceBtn: string;
    updateFaceBtn: string;
    historyBtn: string;
    deleteTitle: string;
    emptyPatients: string;
    ageUnit: string;
  };
  pts: {
    title: string;
    subtitle: string;
    searchPlaceholder: string;
    licenseLabel: string;
    specialtyLabel: string;
    patientsCountLabel: string;
    patientsUnit: string;
    viewDetailBtn: string;
  };
  exercises: {
    title: string;
    subtitle: string;
    playCardBtn: string;
    aiPoseTitle: string;
    aiPoseEnabled: string;
    aiPoseLocked: string;
    aiPoseDesc: string;
    aiPoseToggleLock: string;
    aiPoseToggleUnlock: string;
    modpackHeader: string;
    addModpackBtn: string;
    exerciseHeader: string;
    addExerciseBtn: string;
  };
  schedules: {
    activeBadge: string;
    noPatient: string;
    diagLabel: string;
    ptLabel: string;
    clearScheduleBtn: string;
    weeklyPlanBtn: string;
    createScheduleBtn: string;
    subIndividual: string;
    subAll: string;
    statTotal: string;
    statActive: string;
    statRest: string;
    statCompleted: string;
    unitAppt: string;
    legendActive: string;
    legendRest: string;
    legendCompleted: string;
    legendMissed: string;
    colHn: string;
    colPatientName: string;
    colPt: string;
    colNextAppt: string;
    colActions: string;
    openCalendarBtn: string;
    statusCompleted: string;
    statusRest: string;
    statusMissed: string;
    statusActive: string;
    restDayLabel: string;
    calendarHeaders: string[];
  };
  security: {
    title: string;
    subtitle: string;
    testAlertBtn: string;
    emergencyBannerTitle: string;
    emergencyBannerDesc: string;
    viewCallsBtn: string;
    tabCalls: string;
    tabAudit: string;
    tabSessions: string;
    tabBans: string;
    tabKiosks: string;
    callsTableTitle: string;
    callsPollNote: string;
    colTime: string;
    colKiosk: string;
    colReason: string;
    colStatus: string;
    colActions: string;
    ackBtn: string;
    resolveBtn: string;
    statusResolved: string;
    statusAck: string;
    statusOpen: string;
    emptyCalls: string;
    registerKioskBtn: string;
    kioskPanelTitle: string;
    securitySettingsTitle: string;
  };
}

const PORTAL_TEXT: Record<ClinicalLang, PortalSectionCopy> = {
  th: {
    nav: {
      staff: '1. จัดการบุคลากร',
      patients: '2. ทะเบียนคนไข้',
      assessments: 'ประเมินผล (0-6)',
      pts: '3. นักกายภาพ',
      exercises: '4. ท่าฝึก & มินิเกม',
      schedules: '5. ตารางนัด',
      security: '6. ความปลอดภัย',
      profile: '7. โปรไฟล์ & ฝากเคส',
    },
    headers: {
      staff: {
        title: 'จัดการบุคลากรและผู้ใช้',
        subtitle: '',
      },
      patients: {
        title: 'ทะเบียนคนไข้',
        subtitle: '',
      },
      assessments: {
        title: 'เวชระเบียนและประเมินผล (0-6)',
        subtitle: '',
      },
      pts: {
        title: 'ทำเนียบนักกายภาพบำบัด',
        subtitle: '',
      },
      exercises: {
        title: 'ท่ากายภาพ & มินิเกม',
        subtitle: '',
      },
      schedules: {
        title: 'ตารางนัดและปฏิทิน',
        subtitle: '',
      },
      security: {
        title: 'ประวัติและความปลอดภัย',
        subtitle: '',
      },
      profile: {
        title: 'โปรไฟล์ส่วนตัว & ฝากเคส',
        subtitle: '',
      },
    },
    profile: {
      sidebarCardTitle: 'โปรไฟล์',
      sidebarEditHint: 'แก้ไข',
      previewTitle: 'บัตรบุคลากร',
      editFormTitle: 'แก้ไขข้อมูลส่วนตัว',
      avatarSectionLabel: 'รูปประจำตัว',
      uploadPhotoBtn: 'อัปโหลดรูป',
      presetLabel: 'รูปสำเร็จรูป:',
      fullNameLabel: 'ชื่อ - นามสกุล',
      phoneLabel: 'เบอร์โทร',
      specialtyLabel: 'ความเชี่ยวชาญ',
      licenseLabel: 'เลขใบประกอบฯ',
      bioLabel: 'ประวัติย่อ',
      bioPlaceholder: 'ประสบการณ์ด้านกายภาพบำบัด...',
      saveBtn: 'บันทึกโปรไฟล์',
      savingBtn: 'กำลังบันทึก...',
      patientsCountLabel: 'คนไข้ที่ดูแล',
      savedSuccess: 'บันทึกประวัติส่วนตัวและรูปประกอบเรียบร้อยแล้ว',
      noPhone: 'ไม่ระบุเบอร์',
    },
    sidebar: {
      adminRole: 'Admin',
      ptRole: 'PT',
      collapseTitle: 'ย่อ/ขยายเมนู',
      dbCloud: 'Cloud DB',
      dbNormal: 'ออนไลน์',
      dbOffline: 'ออฟไลน์',
    },
    actions: {
      welcomeScan: 'สแกนหน้า',
      quickCheckin: 'เช็คอิน',
      kioskBtn: 'Kiosk',
      returnKiosk: '← ตู้ Kiosk',
      logout: 'ออกระบบ',
      cardGame: 'การ์ดกายภาพ (10 ข้อ)',
      cloudConnected: 'Online',
      cloudOffline: 'Offline',
    },
    staff: {
      title: 'จัดการบุคลากร',
      subtitle: '',
      addBtn: '+ เพิ่มบุคลากร',
      refreshTitle: 'รีเฟรช',
      searchPlaceholder: 'ค้นหาชื่อ, username, เบอร์โทร...',
      allRoles: 'ทุกบทบาท',
      roleAdmin: 'Admin',
      rolePt: 'PT',
      rolePatient: 'คนไข้',
      allStatus: 'ทุกสถานะ',
      statusActive: 'ปกติ',
      statusSuspended: 'ระงับ',
      colName: 'ชื่อ-นามสกุล',
      colUsername: 'USER / HN',
      colRole: 'บทบาท',
      colStatus: 'สถานะ',
      colActions: 'จัดการ',
      statusBadgeActive: 'ปกติ',
      statusBadgeSuspended: 'ระงับ',
      suspendBtn: 'ระงับ',
      activateBtn: 'เปิด',
      resetPwdTitle: 'รีเซ็ตรหัสผ่าน',
      deleteTitle: 'ลบผู้ใช้',
      emptyStaff: 'ไม่พบบัญชีผู้ใช้',
    },
    patients: {
      title: 'ทะเบียนคนไข้',
      subtitle: '',
      addBtn: '+ ลงทะเบียนคนไข้',
      searchPlaceholder: 'ค้นหาชื่อ, HN, เบอร์โทร...',
      searchBtn: 'ค้นหา',
      allFace: 'ทุกสถานะหน้า',
      faceVerified: 'ยืนยันหน้าแล้ว',
      facePending: 'ยังไม่สแกน',
      colHn: 'รหัส HN',
      colPatientName: 'คนไข้ / HN',
      colAgeGender: 'อายุ / เพศ',
      colPhonePt: 'เบอร์โทร / PT',
      colBiometric: 'สถานะหน้า',
      colActions: 'จัดการ',
      verifiedBadge: 'ยืนยันแล้ว',
      pendingBadge: 'ยังไม่สแกน',
      emrBtn: 'เวชระเบียน',
      scanFaceBtn: 'สแกนหน้า',
      updateFaceBtn: 'อัปเดตหน้า',
      historyBtn: 'ประวัติ',
      deleteTitle: 'ลบประวัติ (เฉพาะ Admin)',
      emptyPatients: 'ไม่พบข้อมูลคนไข้',
      ageUnit: 'ปี',
    },
    pts: {
      title: 'นักกายภาพบำบัด',
      subtitle: '',
      searchPlaceholder: 'ค้นหาชื่อ PT, เลขใบอนุญาต, เฉพาะทาง...',
      licenseLabel: 'ใบอนุญาต:',
      specialtyLabel: 'เฉพาะทาง:',
      patientsCountLabel: 'คนไข้:',
      patientsUnit: 'คน',
      viewDetailBtn: 'ดูรายละเอียดและคนไข้',
    },
    exercises: {
      title: 'ท่ากายภาพ & มินิเกม',
      subtitle: '',
      playCardBtn: 'การ์ดกายภาพ 10 ข้อ',
      aiPoseTitle: 'AI Pose:',
      aiPoseEnabled: 'เปิดใช้งานแล้ว',
      aiPoseLocked: 'ล็อก (มินิเกมเท่านั้น)',
      aiPoseDesc: '',
      aiPoseToggleLock: 'ล็อก AI',
      aiPoseToggleUnlock: 'เปิดใช้ AI',
      modpackHeader: 'Modpack มินิเกม',
      addModpackBtn: '+ เพิ่ม Modpack',
      exerciseHeader: 'คลังท่ากายภาพ',
      addExerciseBtn: '+ เพิ่มท่าฝึก',
    },
    schedules: {
      activeBadge: 'Active',
      noPatient: 'ยังไม่มีคนไข้',
      diagLabel: 'อาการ:',
      ptLabel: 'PT:',
      clearScheduleBtn: 'ล้างนัด',
      weeklyPlanBtn: 'แผน 7 วัน',
      createScheduleBtn: '+ เพิ่มนัด',
      subIndividual: 'รายบุคคล',
      subAll: 'คนไข้รวม',
      statTotal: 'ทั้งหมด',
      statActive: 'กำลังฝึก',
      statRest: 'พัก',
      statCompleted: 'สำเร็จ',
      unitAppt: 'นัด',
      legendActive: 'กำลังฝึก',
      legendRest: 'พัก',
      legendCompleted: 'สำเร็จ',
      legendMissed: 'ขาด',
      colHn: 'HN',
      colPatientName: 'ชื่อคนไข้',
      colPt: 'PT ผู้ดูแล',
      colNextAppt: 'นัดถัดไป',
      colActions: 'จัดการ',
      openCalendarBtn: 'ปฏิทิน',
      statusCompleted: 'สำเร็จ',
      statusRest: 'พัก',
      statusMissed: 'ขาด',
      statusActive: 'ฝึก',
      restDayLabel: 'พัก',
      calendarHeaders: ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'],
    },
    security: {
      title: 'ประวัติและความปลอดภัย',
      subtitle: '',
      testAlertBtn: 'ทดสอบแจ้งเตือน',
      emergencyBannerTitle: 'มีคำเรียกช่วยเหลือจากตู้ Kiosk',
      emergencyBannerDesc: '',
      viewCallsBtn: 'ดูรายการ',
      tabCalls: 'คำเรียก',
      tabAudit: 'Audit',
      tabSessions: 'เซสชัน',
      tabBans: 'แบน',
      tabKiosks: 'ตู้ Kiosk',
      callsTableTitle: 'คำขอความช่วยเหลือจากตู้',
      callsPollNote: 'Realtime',
      colTime: 'เวลา',
      colKiosk: 'ตู้ KIOSK',
      colReason: 'สาเหตุ',
      colStatus: 'สถานะ',
      colActions: 'จัดการ',
      ackBtn: 'รับเรื่อง',
      resolveBtn: 'เสร็จแล้ว',
      statusResolved: 'เสร็จแล้ว',
      statusAck: 'กำลังตรวจ',
      statusOpen: 'รอรับเรื่อง',
      emptyCalls: 'ไม่มีคำเรียกฉุกเฉิน',
      registerKioskBtn: '+ เพิ่มตู้ Kiosk',
      kioskPanelTitle: 'ตู้ Kiosk ในระบบ',
      securitySettingsTitle: 'ตั้งค่า AI หน้าตู้',
    },
  },
  en: {
    nav: {
      staff: '1. Staff Management',
      patients: '2. Patients Directory',
      assessments: 'Clinical Assessment (0-6)',
      pts: '3. PT Directory',
      exercises: '4. Exercises & Modpacks',
      schedules: '5. Rehab Schedules',
      security: '6. Audit & Security',
      profile: '7. Personal Profile',
    },
    headers: {
      staff: {
        title: 'Hospital Staff & User Management',
        subtitle: 'HOSPITAL STAFF & USER MANAGEMENT PORTAL',
      },
      patients: {
        title: 'Patients Directory & Medical Records',
        subtitle: 'PATIENT DIRECTORY & ELECTRONIC HEALTH RECORDS',
      },
      assessments: {
        title: 'Individual Clinical Assessment (0-6 Scale) & ROM Tracking',
        subtitle: 'LONGITUDINAL ROM PROGRESSION & CROSS-FACILITY CLINICAL ASSESSMENTS',
      },
      pts: {
        title: 'Physiotherapist Directory & Governance',
        subtitle: 'PHYSIOTHERAPIST DIRECTORY & CLINICAL GOVERNANCE',
      },
      exercises: {
        title: 'Rehab Exercises & Cognitive Modpacks',
        subtitle: 'REHAB EXERCISE LIBRARY & COGNITIVE MODPACKS',
      },
      schedules: {
        title: 'Clinical Physical Therapy Schedule Planner',
        subtitle: 'CLINICAL PHYSICAL THERAPY SCHEDULE PLANNER',
      },
      security: {
        title: 'System Audit Trail, Bans & Kiosk Security',
        subtitle: 'TAMPER-EVIDENT SYSTEM AUDIT TRAIL & SECURITY',
      },
      profile: {
        title: 'Physiotherapist Personal Profile',
        subtitle: 'PHYSIOTHERAPIST PERSONAL PROFILE & CREDENTIALS',
      },
    },
    profile: {
      sidebarCardTitle: 'My Profile',
      sidebarEditHint: 'Edit Profile',
      previewTitle: 'Clinician Profile Card',
      editFormTitle: 'Edit Personal Profile',
      avatarSectionLabel: '1. Profile Illustration / Photo',
      uploadPhotoBtn: 'Upload Photo',
      presetLabel: 'Or choose a clinician avatar preset:',
      fullNameLabel: '2. Full Name',
      phoneLabel: 'Phone Number',
      specialtyLabel: 'Clinical Specialty',
      licenseLabel: 'License No.',
      bioLabel: 'Personal Bio & Clinical Background',
      bioPlaceholder: 'Enter your education, clinical rehab experience, or greeting for patients...',
      saveBtn: 'Save Personal Profile',
      savingBtn: 'Saving...',
      patientsCountLabel: 'Assigned Patients',
      savedSuccess: 'Personal profile and avatar saved successfully',
      noPhone: 'Phone not set',
    },
    sidebar: {
      adminRole: 'Director (Admin)',
      ptRole: 'Physiotherapist (PT)',
      collapseTitle: 'Toggle Sidebar',
      dbCloud: 'Database: Cloud',
      dbNormal: 'Online',
      dbOffline: 'Offline',
    },
    actions: {
      welcomeScan: 'Welcome & Scan',
      quickCheckin: 'Quick Check-in',
      kioskBtn: 'Kiosk View',
      returnKiosk: '← Back to Kiosk',
      logout: 'Sign Out',
      cardGame: 'Rehab Cards (10 Qs)',
      cloudConnected: 'Online (Connected)',
      cloudOffline: 'Offline (Retry)',
    },
    staff: {
      title: 'Hospital Staff Management',
      subtitle: 'Manage Admin directors and Physiotherapists (PT), access roles, and active sessions',
      addBtn: '+ Add New Staff',
      refreshTitle: 'Refresh',
      searchPlaceholder: 'Search name, username, phone...',
      allRoles: 'All Roles',
      roleAdmin: 'Director (Admin)',
      rolePt: 'Physiotherapist (PT)',
      rolePatient: 'Patient',
      allStatus: 'All Status',
      statusActive: 'Active',
      statusSuspended: 'Suspended',
      colName: 'FULL NAME',
      colUsername: 'USERNAME / HN',
      colRole: 'ROLE',
      colStatus: 'STATUS',
      colActions: 'ACTIONS',
      statusBadgeActive: 'Active',
      statusBadgeSuspended: 'Suspended',
      suspendBtn: 'Suspend',
      activateBtn: 'Activate',
      resetPwdTitle: 'Reset Password',
      deleteTitle: 'Delete User',
      emptyStaff: 'No matching staff accounts found',
    },
    patients: {
      title: 'Patients Directory',
      subtitle: 'Search patients, assign PTs, dispatch 120-frame Face ID scan, and inspect rehab history',
      addBtn: '+ Enroll New Patient',
      searchPlaceholder: 'Search name, HN, phone...',
      searchBtn: 'Search',
      allFace: 'All Face Status',
      faceVerified: 'Face Enrolled (VERIFIED)',
      facePending: 'Pending Scan (PENDING)',
      colHn: 'HN CODE',
      colPatientName: 'PATIENT NAME',
      colAgeGender: 'AGE / GENDER',
      colPhonePt: 'PHONE / ASSIGNED PT',
      colBiometric: 'BIOMETRIC STATUS',
      colActions: 'ACTIONS',
      verifiedBadge: 'Face Verified',
      pendingBadge: 'Scan Pending',
      emrBtn: 'EMR',
      scanFaceBtn: 'Face Scan',
      updateFaceBtn: 'Re-enroll Face',
      historyBtn: 'History',
      deleteTitle: 'Delete Record (Admin Only)',
      emptyPatients: 'No patients found. Click "+ Enroll New Patient" to register.',
      ageUnit: 'yrs',
    },
    pts: {
      title: 'Physiotherapist Directory',
      subtitle: 'Registered hospital physiotherapists, medical license numbers, and assigned patients',
      searchPlaceholder: 'Search PT name, license no., specialty...',
      licenseLabel: 'License No:',
      specialtyLabel: 'Specialty:',
      patientsCountLabel: 'Patients:',
      patientsUnit: 'patients',
      viewDetailBtn: 'View Details & Patients',
    },
    exercises: {
      title: 'Rehab Exercises & Cognitive Modpacks',
      subtitle: 'Manage Physical Card Modpacks and unlock AI Pose Detection mode for Kiosks',
      playCardBtn: 'Preview Rehab Cards (10 Qs)',
      aiPoseTitle: 'AI Pose Detection Status:',
      aiPoseEnabled: 'Enabled on Kiosk Terminals',
      aiPoseLocked: 'In Development (Card Minigames Only)',
      aiPoseDesc: 'Only Hospital Directors (ADMIN) can unlock AI Pose Detection for Kiosk terminals',
      aiPoseToggleLock: 'Set Status: Locked',
      aiPoseToggleUnlock: 'Unlock AI Pose Detection',
      modpackHeader: 'Cognitive Modpacks',
      addModpackBtn: '+ Add Modpack',
      exerciseHeader: 'Rehab Exercises Library',
      addExerciseBtn: '+ Add Rehab Exercise',
    },
    schedules: {
      activeBadge: 'Active Rehabilitation',
      noPatient: 'No Patients Enrolled',
      diagLabel: 'Diagnosis:',
      ptLabel: 'Assigned PT:',
      clearScheduleBtn: 'Clear All Schedules',
      weeklyPlanBtn: '7-Day Weekly Plan',
      createScheduleBtn: '+ New Rehab Schedule',
      subIndividual: 'Individual Calendar',
      subAll: 'All Patients',
      statTotal: 'Total Schedules',
      statActive: 'Active',
      statRest: 'Rest Days',
      statCompleted: 'Completed',
      unitAppt: 'slots',
      legendActive: 'Active',
      legendRest: 'Rest',
      legendCompleted: 'Completed',
      legendMissed: 'Missed',
      colHn: 'HN',
      colPatientName: 'PATIENT NAME',
      colPt: 'ASSIGNED PT',
      colNextAppt: 'NEXT APPT / SLOTS',
      colActions: 'ACTION',
      openCalendarBtn: 'Open Calendar',
      statusCompleted: 'Completed',
      statusRest: 'Rest',
      statusMissed: 'Missed',
      statusActive: 'Active',
      restDayLabel: 'Rest Day',
      calendarHeaders: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    },
    security: {
      title: 'Audit, Bans & Kiosk Security',
      subtitle: 'Realtime Kiosk emergency alerts, tamper-evident audit logs, session kick, bans & terminal status',
      testAlertBtn: 'Test Emergency Alert',
      emergencyBannerTitle: 'Patient Assistance Requested at Kiosk',
      emergencyBannerDesc: 'Synced via Realtime Supabase + 10s automatic polling',
      viewCallsBtn: 'View Staff Calls Now',
      tabCalls: 'Staff Calls',
      tabAudit: 'Audit Logs',
      tabSessions: 'Active Sessions',
      tabBans: 'Bans Manager',
      tabKiosks: 'Kiosk Terminals',
      callsTableTitle: 'Kiosk Emergency Call Queue',
      callsPollNote: 'Realtime + 10s Polling',
      colTime: 'TIMESTAMP',
      colKiosk: 'KIOSK ID',
      colReason: 'REASON',
      colStatus: 'STATUS',
      colActions: 'ACTION',
      ackBtn: 'Acknowledge',
      resolveBtn: 'Resolve',
      statusResolved: 'Resolved',
      statusAck: 'Checking',
      statusOpen: 'Waiting Staff',
      emptyCalls: 'No emergency staff calls',
      registerKioskBtn: '+ Register Kiosk',
      kioskPanelTitle: 'Registered Kiosk Terminals',
      securitySettingsTitle: 'Kiosk AI Security Settings',
    },
  },
  cn: {
    nav: {
      staff: '1. 医护人员管理',
      patients: '2. 患者档案目录',
      assessments: '个人康复评估档案 (0-6分)',
      pts: '3. 康复师团队',
      exercises: '4. 康复动作与题库',
      schedules: '5. 康复日程安排',
      security: '6. 审计与安全中心',
      profile: '7. 个人简介',
    },
    headers: {
      staff: {
        title: '医院员工与账户权限管理',
        subtitle: 'HOSPITAL STAFF & USER MANAGEMENT PORTAL',
      },
      patients: {
        title: '患者电子健康档案目录',
        subtitle: 'PATIENT DIRECTORY & ELECTRONIC HEALTH RECORDS',
      },
      assessments: {
        title: '个人临床康复评估档案 (0-6级) 与跨院区随访记录',
        subtitle: 'LONGITUDINAL ROM PROGRESSION & CROSS-FACILITY CLINICAL ASSESSMENTS',
      },
      pts: {
        title: '物理治疗师名录与临床督导',
        subtitle: 'PHYSIOTHERAPIST DIRECTORY & CLINICAL GOVERNANCE',
      },
      exercises: {
        title: '物理治疗动作库与认知训练包',
        subtitle: 'REHAB EXERCISE LIBRARY & COGNITIVE MODPACKS',
      },
      schedules: {
        title: '临床康复训练日程表',
        subtitle: 'CLINICAL PHYSICAL THERAPY SCHEDULE PLANNER',
      },
      security: {
        title: '系统安全审计日志与终端监控',
        subtitle: 'TAMPER-EVIDENT SYSTEM AUDIT TRAIL & SECURITY',
      },
      profile: {
        title: '物理治疗师个人简介与资质档案',
        subtitle: 'PHYSIOTHERAPIST PERSONAL PROFILE & CREDENTIALS',
      },
    },
    profile: {
      sidebarCardTitle: '个人简介',
      sidebarEditHint: '编辑资料',
      previewTitle: '个人档案预览',
      editFormTitle: '编辑个人资料与头像',
      avatarSectionLabel: '1. 个人头像 / 肖像插图',
      uploadPhotoBtn: '上传照片',
      presetLabel: '或选择康复师默认插画形象:',
      fullNameLabel: '2. 姓名',
      phoneLabel: '联系电话',
      specialtyLabel: '临床专长',
      licenseLabel: '执业证号',
      bioLabel: '个人简介与从业经历',
      bioPlaceholder: '填写教育背景、物理治疗临床经验或患者寄语...',
      saveBtn: '保存个人简介',
      savingBtn: '保存中...',
      patientsCountLabel: '负责患者数',
      savedSuccess: '个人简介与头像已保存',
      noPhone: '暂未填写电话',
    },
    sidebar: {
      adminRole: '医院管理员 (Admin)',
      ptRole: '物理治疗师 (PT)',
      collapseTitle: '展开/收起菜单',
      dbCloud: '数据库: 云端',
      dbNormal: '正常',
      dbOffline: '离线',
    },
    actions: {
      welcomeScan: '迎宾与人脸扫描',
      quickCheckin: '快速签到',
      kioskBtn: 'Kiosk 终端',
      returnKiosk: '← 返回终端画面',
      logout: '退出登录',
      cardGame: '康复认知卡 (10题)',
      cloudConnected: 'Online (已连接云端)',
      cloudOffline: '离线 (点击重试)',
    },
    staff: {
      title: '医院工作人员与权限管理 (Staff Management)',
      subtitle: '管理管理员 (Admin) 与物理治疗师 (PT) 账号、权限及在线会话控制',
      addBtn: '+ 新增医护人员',
      refreshTitle: '刷新',
      searchPlaceholder: '搜索姓名、用户名、手机号...',
      allRoles: '全部角色 (All Roles)',
      roleAdmin: '管理员 (Admin)',
      rolePt: '物理治疗师 (PT)',
      rolePatient: '患者 (Patient)',
      allStatus: '全部状态 (All Status)',
      statusActive: '正常 (Active)',
      statusSuspended: '已停用 (Suspended)',
      colName: '姓名',
      colUsername: '用户名 / HN',
      colRole: '角色',
      colStatus: '状态',
      colActions: '操作管理',
      statusBadgeActive: '正常',
      statusBadgeSuspended: '已停用',
      suspendBtn: '停用权限',
      activateBtn: '启用账户',
      resetPwdTitle: '重置密码',
      deleteTitle: '删除账户',
      emptyStaff: '未找到符合条件的账户',
    },
    patients: {
      title: '患者电子档案目录 (Patients Directory)',
      subtitle: '查询患者、指派责任康复师 (PT)、发起 120 帧人脸采集及查看康复记录',
      addBtn: '+ 注册新患者',
      searchPlaceholder: '搜索患者姓名、HN病历号、手机号...',
      searchBtn: '搜索',
      allFace: '全部人脸状态',
      faceVerified: '已完成人脸注册 (VERIFIED)',
      facePending: '待人脸采集 (PENDING)',
      colHn: '病历号 HN',
      colPatientName: '患者姓名',
      colAgeGender: '年龄 / 性别',
      colPhonePt: '联系电话 / 责任PT',
      colBiometric: '生物识别状态',
      colActions: '操作管理',
      verifiedBadge: '人脸已验证',
      pendingBadge: '待扫描人脸',
      emrBtn: '电子病历',
      scanFaceBtn: '人脸采集',
      updateFaceBtn: '更新人脸',
      historyBtn: '训练记录',
      deleteTitle: '删除病历 (仅管理员)',
      emptyPatients: '暂无患者记录，请点击“+ 注册新患者”新增档案',
      ageUnit: '岁',
    },
    pts: {
      title: '物理治疗师团队名录 (PT Directory)',
      subtitle: '在院注册物理治疗师名单、执业资格证号与负责患者数量统计',
      searchPlaceholder: '搜索康复师姓名、执业证号、专业方向...',
      licenseLabel: '执业证号:',
      specialtyLabel: '临床专长:',
      patientsCountLabel: '负责患者数:',
      patientsUnit: '位',
      viewDetailBtn: '查看详情与患者名单',
    },
    exercises: {
      title: '康复训练动作库与认知训练包 (Exercises & Modpacks)',
      subtitle: '管理康复认知卡片题库 Modpack 及开启自助终端 AI 姿态识别模式',
      playCardBtn: '试玩康复认知卡 (10题)',
      aiPoseTitle: 'AI 自动姿态检测状态 (AI Pose Detection):',
      aiPoseEnabled: '自助终端已启用 AI 姿态识别',
      aiPoseLocked: '开发中（暂限认知游戏模式）',
      aiPoseDesc: '仅医院管理员 (ADMIN) 可为 Kiosk 自助终端解锁 AI 康复动作姿态检测',
      aiPoseToggleLock: '设为锁定维护状态',
      aiPoseToggleUnlock: '解锁开启 AI 姿态识别',
      modpackHeader: '认知训练题库包',
      addModpackBtn: '+ 新增题库 Modpack',
      exerciseHeader: '康复动作标准库',
      addExerciseBtn: '+ 新增康复动作',
    },
    schedules: {
      activeBadge: '正在康复训练 (Active)',
      noPatient: '系统暂无患者',
      diagLabel: '临床诊断:',
      ptLabel: '责任康复师:',
      clearScheduleBtn: '清空全部日程',
      weeklyPlanBtn: '每周 7 天计划',
      createScheduleBtn: '+ 新建康复日程',
      subIndividual: '个人康复日历',
      subAll: '全部患者总览',
      statTotal: '总预约课程',
      statActive: '进行中 (Active)',
      statRest: '休息恢复 (Rest)',
      statCompleted: '已完成 (Completed)',
      unitAppt: '次',
      legendActive: '训练中',
      legendRest: '休息日',
      legendCompleted: '已完成',
      legendMissed: '缺席',
      colHn: 'HN 编号',
      colPatientName: '患者姓名',
      colPt: '责任康复师',
      colNextAppt: '下次预约 / 总次数',
      colActions: '操作',
      openCalendarBtn: '打开日历',
      statusCompleted: '已完成',
      statusRest: '休息',
      statusMissed: '缺席',
      statusActive: '训练中',
      restDayLabel: '休息日',
      calendarHeaders: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
    },
    security: {
      title: '安全审计日志、封禁与终端管理 (Security)',
      subtitle: '终端实时紧急呼叫、不可篡改审计日志 (Audit Log)、强制踢出会话、封禁及 Kiosk 管理',
      testAlertBtn: '测试紧急呼叫警报',
      emergencyBannerTitle: '有患者在 Kiosk 终端请求协助',
      emergencyBannerDesc: '已通过 Supabase Realtime 与 10 秒轮询自动同步警报',
      viewCallsBtn: '立即查看呼叫列表',
      tabCalls: '呼叫请求',
      tabAudit: '审计日志 Audit',
      tabSessions: '在线会话管理',
      tabBans: '封禁名单管理',
      tabKiosks: 'Kiosk 终端设备',
      callsTableTitle: 'Kiosk 自助终端求助队列',
      callsPollNote: 'Realtime + 每10秒同步',
      colTime: '告警时间',
      colKiosk: '终端编号',
      colReason: '呼叫原因',
      colStatus: '当前状态',
      colActions: '处理操作',
      ackBtn: '受理',
      resolveBtn: '已处理',
      statusResolved: '已完成处理',
      statusAck: '核查处理中',
      statusOpen: '待响应',
      emptyCalls: '暂无终端紧急呼叫记录',
      registerKioskBtn: '+ 注册新 Kiosk 终端',
      kioskPanelTitle: '已注册 Kiosk 设备列表',
      securitySettingsTitle: 'Kiosk AI 安全识别阈值配置',
    },
  },
};

const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

const EN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const CN_MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

const WEEKDAY_NAMES_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

function formatThaiDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.getDate().toString().padStart(2, '0');
  const month = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][
    date.getMonth()
  ];
  const beYear = date.getFullYear() + 543;
  const hh = date.getHours().toString().padStart(2, '0');
  const mm = date.getMinutes().toString().padStart(2, '0');
  return `${day} ${month} ${beYear} • ${hh}:${mm} น.`;
}

function getPatientBiometricStatusDetail(
  p: PatientRecord,
): 'VERIFIED' | 'PENDING' | 'REENROLL_REQUIRED' {
  if (p.biometricStatusDetail) return p.biometricStatusDetail;
  const dim =
    typeof p.biometricEmbeddingDim === 'number' && p.biometricEmbeddingDim > 0
      ? p.biometricEmbeddingDim
      : Array.isArray(p.masterEmbedding)
        ? p.masterEmbedding.length
        : Array.isArray(p.biometricHistory?.overall_centroid)
          ? p.biometricHistory.overall_centroid.length
          : Array.isArray(p.biometricHistory?.frontal_centroid)
            ? p.biometricHistory.frontal_centroid.length
            : 0;
  if (dim >= 128) {
    if (dim < 1024 || (p.biometricEngine && p.biometricEngine !== 'human-faceres-1024d')) {
      return 'REENROLL_REQUIRED';
    }
    return 'VERIFIED';
  }
  if (p.faceBiometricStatus === 'VERIFIED' || (p.faceFramesCount ?? 0) > 0) {
    if (p.biometricEngine && p.biometricEngine !== 'human-faceres-1024d') {
      return 'REENROLL_REQUIRED';
    }
    return 'VERIFIED';
  }
  return 'PENDING';
}

function isPatientFaceVerified(p: PatientRecord): boolean {
  return getPatientBiometricStatusDetail(p) === 'VERIFIED';
}

let sharedEmergencyAudioCtx: AudioContext | null = null;

function playEmergencyChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedEmergencyAudioCtx || sharedEmergencyAudioCtx.state === 'closed') {
      sharedEmergencyAudioCtx = new AudioCtx();
    }
    const ctx = sharedEmergencyAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => { });
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore audio autoplay restrictions
  }
}

const STAFF_PROFILE_STORAGE_KEY = 'drtechcares_staff_profiles_v1';

interface StoredStaffProfileOverride {
  avatarUrl?: string;
  fullName?: string;
  phone?: string;
  specialty?: string;
  licenseNo?: string;
  bio?: string;
}

function makeClinicianAvatarSvg(opts: {
  bgFrom: string;
  bgTo: string;
  skin: string;
  hair: string;
  coat: string;
  shirt: string;
  glasses?: boolean;
  longHair?: boolean;
}): string {
  const hairBack = opts.longHair
    ? `<path d="M56,64 C52,95 54,132 68,144 L132,144 C146,132 148,95 144,64 C138,34 62,34 56,64 Z" fill="${opts.hair}"/>`
    : '';
  const glassesSvg = opts.glasses
    ? `<rect x="74" y="75" width="21" height="14" rx="5" fill="none" stroke="#1E293B" stroke-width="2.5"/>
       <rect x="105" y="75" width="21" height="14" rx="5" fill="none" stroke="#1E293B" stroke-width="2.5"/>
       <line x1="95" y1="81" x2="105" y2="81" stroke="#1E293B" stroke-width="2.5"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${opts.bgFrom}"/>
        <stop offset="100%" stop-color="${opts.bgTo}"/>
      </linearGradient>
    </defs>
    <rect width="200" height="200" rx="36" fill="url(#g)"/>
    <circle cx="34" cy="34" r="28" fill="#FFFFFF" opacity="0.16"/>
    <circle cx="172" cy="168" r="36" fill="#FFFFFF" opacity="0.14"/>
    ${hairBack}
    <path d="M36,200 C38,148 64,132 100,132 C136,132 162,148 164,200 Z" fill="${opts.coat}"/>
    <polygon points="84,134 116,134 100,174" fill="${opts.shirt}"/>
    <path d="M74,138 C70,164 84,182 100,182 C116,182 130,164 126,138" fill="none" stroke="#334155" stroke-width="4" stroke-linecap="round"/>
    <circle cx="100" cy="182" r="7" fill="#0F172A" stroke="#CBD5E1" stroke-width="2.5"/>
    <rect x="88" y="108" width="24" height="26" rx="10" fill="${opts.skin}"/>
    <circle cx="100" cy="82" r="34" fill="${opts.skin}"/>
    <path d="M65,78 C64,44 86,34 102,34 C122,34 136,48 135,78 C128,60 112,56 100,56 C86,56 72,62 65,78 Z" fill="${opts.hair}"/>
    <circle cx="85" cy="82" r="3.5" fill="#0F172A"/>
    <circle cx="115" cy="82" r="3.5" fill="#0F172A"/>
    <path d="M90,97 Q100,105 110,97" fill="none" stroke="#9A3412" stroke-width="3" stroke-linecap="round"/>
    ${glassesSvg}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const PT_PRESET_AVATARS: readonly { id: string; label: string; uri: string }[] = [
  {
    id: 'pt-male',
    label: 'นักกายภาพ (ชาย)',
    uri: makeClinicianAvatarSvg({
      bgFrom: '#D1FAE5',
      bgTo: '#A7F3D0',
      skin: '#FCD5B5',
      hair: '#1E293B',
      coat: '#FFFFFF',
      shirt: '#0D9488',
    }),
  },
  {
    id: 'pt-female',
    label: 'นักกายภาพ (หญิง)',
    uri: makeClinicianAvatarSvg({
      bgFrom: '#E0F2FE',
      bgTo: '#BAE6FD',
      skin: '#FDE2C8',
      hair: '#3F271E',
      coat: '#FFFFFF',
      shirt: '#0284C7',
      longHair: true,
    }),
  },
  {
    id: 'pt-senior',
    label: 'ผู้เชี่ยวชาญ (สวมแว่น)',
    uri: makeClinicianAvatarSvg({
      bgFrom: '#EDE9FE',
      bgTo: '#DDD6FE',
      skin: '#FCD5B5',
      hair: '#475569',
      coat: '#FFFFFF',
      shirt: '#4F46E5',
      glasses: true,
    }),
  },
  {
    id: 'pt-director',
    label: 'หัวหน้าคลินิก',
    uri: makeClinicianAvatarSvg({
      bgFrom: '#FEF3C7',
      bgTo: '#FDE68A',
      skin: '#FDE2C8',
      hair: '#1F2937',
      coat: '#F8FAFC',
      shirt: '#059669',
      glasses: true,
      longHair: true,
    }),
  },
];

function loadStaffProfileOverrides(): Record<string, StoredStaffProfileOverride> {
  try {
    const raw = window.localStorage.getItem(STAFF_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredStaffProfileOverride>) : {};
  } catch {
    return {};
  }
}

function saveStaffProfileOverrides(map: Record<string, StoredStaffProfileOverride>): void {
  try {
    window.localStorage.setItem(STAFF_PROFILE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

const CASE_DELEGATION_STORAGE_KEY = 'drtechcares_case_delegations_v1';

interface StoredCaseDelegationOverride {
  delegatedToPtId: string | null;
  delegationDate: string | null;
  delegationNote: string | null;
}

function loadCaseDelegationOverrides(): Record<string, StoredCaseDelegationOverride> {
  try {
    const raw = window.localStorage.getItem(CASE_DELEGATION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredCaseDelegationOverride>) : {};
  } catch {
    return {};
  }
}

function saveCaseDelegationOverrides(map: Record<string, StoredCaseDelegationOverride>): void {
  try {
    window.localStorage.setItem(CASE_DELEGATION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function getDefaultBioForUser(u: UserAccount): string {
  if (u.role === 'super_admin') {
    return 'ผู้บริหารและกำกับดูแลระบบฟื้นฟูสมรรถภาพ Dr.Tech.Care ดูแลมาตรฐานคลินิก ความปลอดภัยข้อมูลผู้ป่วย และการประสานงานทีมสหวิชาชีพ';
  }
  const spec = u.specialty || 'กายภาพบำบัดระบบกระดูก กล้ามเนื้อ และการฟื้นฟูสมอง';
  return `นักกายภาพบำบัดวิชาชีพ (ใบอนุญาต ${u.licenseNo || 'PT-44012'}) เชี่ยวชาญด้าน${spec} ให้คำปรึกษาและติดตามการฟื้นฟูผู้ป่วยอย่างใกล้ชิด`;
}

function getDefaultAvatarForUser(u: UserAccount): string {
  const name = u.fullName || u.username;
  if (/วรัญญา|สุทธิดา|วิภาวี|หญิง|waranya|suthida|wipawee/i.test(name)) {
    return PT_PRESET_AVATARS[1].uri;
  }
  if (u.role === 'super_admin') {
    return PT_PRESET_AVATARS[2].uri;
  }
  return PT_PRESET_AVATARS[0].uri;
}

export function resolveUserProfile(
  u: UserAccount,
  overrides: Record<string, StoredStaffProfileOverride>,
): {
  fullName: string;
  phone: string;
  specialty: string;
  licenseNo: string;
  avatarUrl: string;
  bio: string;
} {
  const local = overrides[u.id] ?? overrides[`usr:${u.username.toLowerCase()}`];
  const serverAvatar =
    typeof u.avatarUrl === 'string' && u.avatarUrl.trim() ? u.avatarUrl.trim() : '';
  const localAvatar =
    typeof local?.avatarUrl === 'string' && local.avatarUrl.trim() ? local.avatarUrl.trim() : '';
  const serverBio = typeof u.bio === 'string' && u.bio.trim() ? u.bio.trim() : '';
  const localBio = typeof local?.bio === 'string' && local.bio.trim() ? local.bio.trim() : '';
  return {
    fullName: u.fullName?.trim() || local?.fullName?.trim() || u.username,
    phone: u.phone !== undefined && u.phone !== '' ? u.phone : local?.phone ?? '',
    specialty: u.specialty?.trim() || local?.specialty?.trim() || 'เวชศาสตร์ฟื้นฟูกายภาพบำบัด',
    licenseNo: u.licenseNo || local?.licenseNo || 'PT-44012',
    // Authoritative cloud avatarUrl always takes precedence over stale per-device localStorage overrides
    avatarUrl: serverAvatar || localAvatar || getDefaultAvatarForUser(u),
    bio: serverBio || localBio || getDefaultBioForUser(u),
  };
}

export function reconcileStaffProfileOverridesFromServer(
  prevOverrides: Record<string, StoredStaffProfileOverride>,
  serverUsers: readonly UserAccount[],
): Record<string, StoredStaffProfileOverride> {
  if (!serverUsers || serverUsers.length === 0) return prevOverrides;
  let changed = false;
  const next: Record<string, StoredStaffProfileOverride> = { ...prevOverrides };
  for (const u of serverUsers) {
    const idKey = u.id;
    const usrKey = `usr:${u.username.toLowerCase()}`;
    const existing = next[idKey] ?? next[usrKey];
    const serverAvatar =
      typeof u.avatarUrl === 'string' && u.avatarUrl.trim() ? u.avatarUrl.trim() : undefined;
    const serverBio = typeof u.bio === 'string' && u.bio.trim() ? u.bio.trim() : undefined;
    if (!existing && !serverAvatar && !serverBio) continue;
    const merged: StoredStaffProfileOverride = {
      ...(existing ?? {}),
      fullName: u.fullName || existing?.fullName,
      phone: u.phone !== undefined ? u.phone : existing?.phone,
      specialty: u.specialty || existing?.specialty,
      licenseNo: u.licenseNo || existing?.licenseNo,
      ...(serverAvatar ? { avatarUrl: serverAvatar } : existing?.avatarUrl ? { avatarUrl: existing.avatarUrl } : {}),
      ...(serverBio ? { bio: serverBio } : existing?.bio ? { bio: existing.bio } : {}),
    };
    const prevIdEntry = next[idKey];
    if (
      !prevIdEntry ||
      prevIdEntry.avatarUrl !== merged.avatarUrl ||
      prevIdEntry.bio !== merged.bio ||
      prevIdEntry.fullName !== merged.fullName ||
      prevIdEntry.phone !== merged.phone ||
      prevIdEntry.specialty !== merged.specialty ||
      prevIdEntry.licenseNo !== merged.licenseNo
    ) {
      next[idKey] = merged;
      next[usrKey] = merged;
      changed = true;
    }
  }
  return changed ? next : prevOverrides;
}

async function resizeImageFileToDataUri(file: File, maxDim = 320): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง'));
    el.src = rawUrl;
  });
  const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
  const w = Math.max(1, Math.round((img.width || maxDim) * scale));
  const h = Math.max(1, Math.round((img.height || maxDim) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawUrl;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function sortNewestFirst<T extends { createdAt?: string }>(items: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(items)) return [];
  return [...items].sort((a, b) => (Date.parse(b?.createdAt ?? '') || 0) - (Date.parse(a?.createdAt ?? '') || 0));
}

const LEGACY_EXERCISE_STORAGE_KEYS = [
  'drtech_exercises_cache',
  'drtech_rehab_exercises_v1',
  'exercises',
  'drtech_exercises',
] as const;

/**
 * Purges deprecated legacy/lower-limb/ortho exercises from localStorage & Supabase
 * and ensures all 26 standardized Elderly Care & MOPH upper-body postures are synced cleanly.
 */
export async function syncElderlyExerciseLibrary(
  apiClient: DrTechCaresApiClient,
): Promise<{ exercises: ManagedExerciseRecord[]; purgedCount: number }> {
  if (typeof globalThis.localStorage !== 'undefined') {
    for (const storageKey of LEGACY_EXERCISE_STORAGE_KEYS) {
      try {
        globalThis.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors in SSR/restricted browsers
      }
    }
  }

  let purgedCount = 0;
  let serverExercises: ManagedExerciseRecord[] = [];
  if (typeof (apiClient as Partial<DrTechCaresApiClient>).syncElderlyExerciseLibrary === 'function') {
    try {
      const synced = await apiClient.syncElderlyExerciseLibrary();
      purgedCount += synced.purgedCount ?? 0;
      serverExercises = Array.isArray(synced.exercises) ? synced.exercises : [];
    } catch {
      // Fallback safely to canonical 26 list + local clean filter when offline or unauthenticated
    }
  }

  const canonicalFallback: ManagedExerciseRecord[] = CLINICAL_EXERCISES.map((ex) => ({
    ...ex,
    createdBy: 'system',
  }));
  const cleanCustom = serverExercises.filter(
    (ex) =>
      !isDeprecatedExerciseRecord(ex) &&
      !ELDERLY_CANONICAL_EXERCISE_SET.has(ex.code) &&
      !ELDERLY_CANONICAL_EXERCISE_SET.has(ex.id),
  );
  return {
    exercises: mergeDuplicateSideExercises(
      sortExercisesElderlyUpperFirst([...canonicalFallback, ...cleanCustom]),
    ),
    purgedCount,
  };
}

const THAI_EN_HONORIFIC_REGEX =
  /^(?:นายแพทย์|แพทย์หญิง|ทันตแพทย์|นางสาว|ว่าที่\s*ร\.ต\.|ร\.ต\.|นพ\.|พญ\.|กภ\.|ดร\.|ผอ\.|ผศ\.|รศ\.|อ\.|คุณ|นาย|นาง|Dr\.?|Mrs\.?|Ms\.?|Miss|Mr\.?|PT\.?)\s*/i;

function extractDisplayInitial(fullName: string): string {
  let cleaned = (fullName || '').trim();
  for (let i = 0; i < 3; i += 1) {
    const next = cleaned.replace(THAI_EN_HONORIFIC_REGEX, '').trim();
    if (!next || next === cleaned || next.length >= cleaned.length) break;
    cleaned = next;
  }
  const ch = cleaned.charAt(0).toUpperCase();
  return ch || (fullName || 'U').trim().charAt(0).toUpperCase() || 'U';
}

const CALM_PATIENT_AVATAR_PALETTES = [
  'bg-sky-100/90 text-[#0369A1] border-sky-200',
  'bg-emerald-100/90 text-[#047857] border-emerald-200',
  'bg-cyan-100/90 text-[#0E7490] border-cyan-200',
  'bg-indigo-100/90 text-[#3730A3] border-indigo-200',
  'bg-teal-100/90 text-[#0F766E] border-teal-200',
];

function resolveCalmAvatarStyle(name: string, role: string): string {
  if (role === 'super_admin') {
    return 'bg-[#E6EFFC] text-[#071E44] border-sky-300';
  }
  if (role === 'pt') {
    return 'bg-emerald-50 text-[#065F46] border-emerald-200';
  }
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return CALM_PATIENT_AVATAR_PALETTES[hash % CALM_PATIENT_AVATAR_PALETTES.length];
}

export function ClinicalStaffPortalShell({
  apiClient,
  currentUser,
  onLogout,
  onReturnToKiosk,
  onOpenPoseTestMode,
  initialTab,
  autoOpenEnroll,
  onAutoOpenEnrollConsumed,
  initialPatients,
  initialUsers,
  initialPatientScope,
  initialPatientSyncError,
}: ClinicalStaffPortalShellProps) {
  const { lang, setLang } = useClinicalI18n();
  const locale = PORTAL_TEXT[lang];
  const isAdminUser =
    isAdminRole(currentUser?.role) ||
    currentUser?.role?.toUpperCase() === 'ADMIN' ||
    currentUser?.role?.toUpperCase() === 'SUPER_ADMIN' ||
    (currentUser?.role as string) === 'ผู้ดูแลระบบ';
  const isAdmin = isAdminUser;

  const [activeTab, setActiveTab] = useState<PortalTab>(() => initialTab ?? (isAdmin ? 'staff' : 'patients'));
  const [selectedAssessmentPatientId, setSelectedAssessmentPatientId] = useState<string | null>(null);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [hoveredModeId, setHoveredModeId] = useState<string | null>(null);
  const [profileSubTab, setProfileSubTab] = useState<'info' | 'handover'>('info');

  useEffect(() => {
    if (!modeMenuOpen) {
      setHoveredModeId(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModeMenuOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (/^[1-8]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        const tabOrder: PortalTab[] = isAdmin
          ? ['staff', 'patients', 'assessments', 'pts', 'exercises', 'schedules', 'security', 'profile']
          : ['patients', 'assessments', 'exercises', 'schedules', 'security', 'profile'];
        const chosen = tabOrder[idx];
        if (chosen) {
          e.preventDefault();
          setActiveTab(chosen);
          setModeMenuOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modeMenuOpen, isAdmin]);

  const [profileOverrides, setProfileOverrides] = useState<Record<string, StoredStaffProfileOverride>>(
    () => loadStaffProfileOverrides(),
  );
  const profileDirtyRef = useRef(false);

  // Cloud Worker HTTP API + DB health state (derived purely from HTTP 200 responses & navigator.onLine, never WebSocket Realtime)
  const [cloudHealth, setCloudHealth] = useState<{
    online: boolean;
    dbConnected: boolean;
    latencyMs?: number;
  }>({
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    dbConnected: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  });

  // Core data state
  const [users, setUsers] = useState<UserAccount[]>(() => (initialUsers ? [...initialUsers] : []));
  const [rawPatients, setRawPatients] = useState<PatientRecord[]>(() =>
    initialPatients
      ? initialPatients.map((p) => normalizePatientRecord(p, { requireRealVectorsForVerified: false }))
      : [],
  );
  const { patients: allUnifiedPatients } = useMemo(
    () => unifyClinicPatientsDetailed(rawPatients, isAdmin ? users : []),
    [rawPatients, users, isAdmin],
  );
  const patients = useMemo(
    () =>
      isAdmin
        ? allUnifiedPatients
        : allUnifiedPatients.filter(
            (p) => p.assignedPtId === currentUser.id || p.delegatedToPtId === currentUser.id,
          ),
    [allUnifiedPatients, isAdmin, currentUser.id],
  );
  const [patientsSyncing, setPatientsSyncing] = useState(false);
  const [patientSyncError, setPatientSyncError] = useState<string | null>(initialPatientSyncError ?? null);
  const [exercises, setExercises] = useState<ManagedExerciseRecord[]>(() =>
    CLINICAL_EXERCISES.map((ex) => ({ ...ex, createdBy: 'system' })),
  );
  const [modpacks, setModpacks] = useState<ModpackRecord[]>([]);
  const [sessions, setSessions] = useState<RehabSessionRecord[]>([]);
  const [staffCalls, setStaffCalls] = useState<StaffCallRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [bannedTargets, setBannedTargets] = useState<BannedTargetRecord[]>([]);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionRecord[]>([]);
  const [kiosks, setKiosks] = useState<KioskStatusRecord[]>([]);
  const [systemSettings, setSystemSettings] = useState<SystemSettingsRecord>({
    aiFaceScanEnabled: true,
    aiFaceThreshold: 0.72,
    aiPoseDetectionEnabled: false,
    kioskAutoResetSec: 30,
  });
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Modals
  const [enrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrollTargetPatient, setEnrollTargetPatient] = useState<PatientRecord | null>(null);
  const [welcomeFaceModalOpen, setWelcomeFaceModalOpen] = useState(false);
  const [addStaffModalOpen, setAddStaffModalOpen] = useState(false);
  const [resetPassUser, setResetPassUser] = useState<UserAccount | null>(null);
  const [quickCheckinModalOpen, setQuickCheckinModalOpen] = useState(false);
  const [cardGameModalOpen, setCardGameModalOpen] = useState(false);
  const [activeCardGameModpack, setActiveCardGameModpack] = useState<ModpackRecord | null>(null);
  const [cardGameSummaryReport, setCardGameSummaryReport] =
    useState<PatientProgressSummaryReport | null>(null);
  const [poseTestOverlayExerciseCode, setPoseTestOverlayExerciseCode] = useState<string | null | undefined>(
    undefined,
  );
  const handleLaunchPoseTest = (initialExerciseCode?: string) => {
    if (onOpenPoseTestMode) {
      onOpenPoseTestMode(initialExerciseCode);
      return;
    }
    setPoseTestOverlayExerciseCode(initialExerciseCode ?? null);
  };
  const [patientModalState, setPatientModalState] = useState<{
    patientId: string | null;
    tab: 'profile' | 'history';
  }>({ patientId: null, tab: 'profile' });
  const [ehrLinkPatient, setEhrLinkPatient] = useState<PatientRecord | null>(null);
  const [selectedPtDetailModal, setSelectedPtDetailModal] = useState<UserAccount | null>(null);
  const [editingStaffUser, setEditingStaffUser] = useState<UserAccount | null>(null);
  const [editStaffFullName, setEditStaffFullName] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [editStaffSpecialty, setEditStaffSpecialty] = useState('');
  const [editStaffLicenseNo, setEditStaffLicenseNo] = useState('');
  const [assignPatientIdForPt, setAssignPatientIdForPt] = useState('');
  const [scheduleModalMode, setScheduleModalMode] = useState<'create' | 'day_detail' | null>(null);
  const [selectedCalendarDateIso, setSelectedCalendarDateIso] = useState<string | null>(null);
  const [weeklyEditorOpen, setWeeklyEditorOpen] = useState(false);
  const [registerKioskModalOpen, setRegisterKioskModalOpen] = useState(false);

  useEffect(() => {
    if (!autoOpenEnroll) return;
    setActiveTab('patients');
    setEnrollTargetPatient(null);
    setEnrollModalOpen(true);
    onAutoOpenEnrollConsumed?.();
  }, [autoOpenEnroll, onAutoOpenEnrollConsumed]);

  // Filters
  const [staffSearch, setStaffSearch] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState<'all' | UserRole>('all');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [staffViewMode, setStaffViewMode] = useState<'cards' | 'table'>('cards');

  const [patientSearch, setPatientSearch] = useState('');
  const [patientFaceFilter, setPatientFaceFilter] = useState<'all' | 'enrolled' | 'pending'>('all');
  const [patientScopeFilter, setPatientScopeFilter] = useState<PatientScopeFilter>(
    initialPatientScope ?? (isAdmin ? 'all' : 'assigned'),
  );
  const [patientsViewMode, setPatientsViewMode] = useState<'cards' | 'table'>('cards');

  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [inspectedStaffUser, setInspectedStaffUser] = useState<UserAccount | null>(null);
  const [tabDirection, setTabDirection] = useState<number>(1);
  const tabOrderRef = useRef<PortalTab>(activeTab);

  const selectPortalTab = useCallback((next: PortalTab) => {
    const order: readonly PortalTab[] = [
      'staff',
      'patients',
      'assessments',
      'pts',
      'exercises',
      'schedules',
      'security',
      'profile',
    ];
    const prevIdx = order.indexOf(tabOrderRef.current);
    const nextIdx = order.indexOf(next);
    if (prevIdx !== -1 && nextIdx !== -1 && nextIdx !== prevIdx) {
      setTabDirection(nextIdx > prevIdx ? 1 : -1);
    }
    tabOrderRef.current = next;
    setActiveTab(next);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSpotlightOpen(false);
        setInspectedStaffUser(null);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  const [ptSearch, setPtSearch] = useState('');
  const [quickCheckinSearch, setQuickCheckinSearch] = useState('');

  // Tab 5 Schedule state
  const [scheduleSubTab, setScheduleSubTab] = useState<'individual' | 'all'>('individual');
  const [selectedSchedulePatientId, setSelectedSchedulePatientId] = useState<string>('');
  const [patientCourse, setPatientCourse] = useState<PatientCourseRecord | null>(null);
  const [courseTitle, setCourseTitle] = useState('แผนฟื้นฟูรายสัปดาห์เฉพาะบุคคล');
  const [courseModpackId, setCourseModpackId] = useState('');
  const [weeklySchedule, setWeeklySchedule] = useState<DailyScheduleDay[]>([]);
  const [calendarDate, setCalendarDate] = useState(() => new Date());

  // Tab 6 Security sub-tab
  const [securitySubTab, setSecuritySubTab] = useState<SecuritySubTab>('calls');
  const [auditSearch, setAuditSearch] = useState('');
  const [banType, setBanType] = useState<'ip' | 'device'>('ip');
  const [banValue, setBanValue] = useState('');
  const [banReason, setBanReason] = useState('');
  const [newKioskCode, setNewKioskCode] = useState('');
  const [newKioskLocation, setNewKioskLocation] = useState('');
  const [callKioskId, setCallKioskId] = useState('KIOSK-OPD-01');
  const [callPatientId, setCallPatientId] = useState('');
  const [callReason, setCallReason] = useState('');
  const [creatingCall, setCreatingCall] = useState(false);

  // Add Staff form
  const [newStaffUsername, setNewStaffUsername] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<'pt' | 'super_admin'>('pt');
  const [newStaffSpecialty, setNewStaffSpecialty] = useState('เวชศาสตร์ฟื้นฟูกายภาพบำบัด');
  const [newStaffLicense, setNewStaffLicense] = useState('');

  const activeUserRecord = useMemo(
    () =>
      users.find(
        (u) =>
          u.id === currentUser.id ||
          (typeof u.username === 'string' &&
            typeof currentUser.username === 'string' &&
            u.username.toLowerCase() === currentUser.username.toLowerCase()),
      ) ?? currentUser,
    [users, currentUser],
  );
  const myProfile = useMemo(
    () => resolveUserProfile(activeUserRecord, profileOverrides),
    [activeUserRecord, profileOverrides],
  );

  const [profileFullName, setProfileFullName] = useState(myProfile.fullName);
  const [profilePhone, setProfilePhone] = useState(myProfile.phone);
  const [profileSpecialty, setProfileSpecialty] = useState(myProfile.specialty);
  const [profileLicenseNo, setProfileLicenseNo] = useState(myProfile.licenseNo);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState(myProfile.avatarUrl);
  const [profileBio, setProfileBio] = useState(myProfile.bio);

  // Patient Case Delegation form state (Tab 7: ระบบการฝากเคสคนไข้)
  const [delegationPatientId, setDelegationPatientId] = useState('');
  const [delegationDate, setDelegationDate] = useState(() => formatLocalIsoDate());
  const [delegationTargetPtId, setDelegationTargetPtId] = useState('');
  const [delegationNote, setDelegationNote] = useState('');

  useEffect(() => {
    if (profileDirtyRef.current) return;
    setProfileFullName(myProfile.fullName);
    setProfilePhone(myProfile.phone);
    setProfileSpecialty(myProfile.specialty);
    setProfileLicenseNo(myProfile.licenseNo);
    setProfileAvatarUrl(myProfile.avatarUrl);
    setProfileBio(myProfile.bio);
  }, [myProfile]);

  const prevOpenCallCountRef = useRef(0);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  const isAuthError = (err: unknown): boolean =>
    (err instanceof ApiError && err.status === 401) ||
    (err instanceof Error && err.message === 'Authentication required');

  /** Verify session via /api/auth/me when a 401 occurs and sign out cleanly if invalid. */
  const handleAuthFailureIfExpired = useCallback(
    async (err: unknown): Promise<boolean> => {
      if (!isAuthError(err)) return false;
      const verified = await apiClient.getMe();
      if (!verified) {
        await onLogoutRef.current();
        return true;
      }
      return false;
    },
    [apiClient],
  );

  const bannerTimerRef = useRef<number | null>(null);
  const thresholdTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
      if (thresholdTimerRef.current !== null) window.clearTimeout(thresholdTimerRef.current);
    };
  }, []);

  const flashBanner = useCallback((kind: 'success' | 'error', text: string) => {
    setBannerMessage({ kind, text });
    if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => {
      bannerTimerRef.current = null;
      setBannerMessage((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const pingCloudHealth = useCallback(
    async (forceRefresh = false) => {
      const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      const h = await apiClient.checkHealth({ refresh: forceRefresh });
      const workerOnline = browserOnline && h.ok;
      const dbConnected = workerOnline && h.supabaseConnected;
      setCloudHealth({ online: workerOnline, dbConnected, latencyMs: h.latencyMs });
    },
    [apiClient],
  );

  const applyPatientDelegationOverrides = useCallback((rows: PatientRecord[]): PatientRecord[] => {
    const localDelegations = loadCaseDelegationOverrides();
    return rows.map((p) => {
      const ov = localDelegations[p.id];
      if (ov && ov.delegatedToPtId) {
        return {
          ...p,
          delegatedToPtId: p.delegatedToPtId || ov.delegatedToPtId,
          delegationDate: p.delegationDate || ov.delegationDate,
          delegationNote: p.delegationNote ?? ov.delegationNote,
        };
      }
      return p;
    });
  }, []);

  const reconcileBrowserBiometricVaultWithCloudRoster = useCallback(
    (cloudPatients: readonly PatientRecord[]) => {
      // Only clinic Admin maintains the full clinic biometric vault cache on Kiosk devices;
      // scoped PT logins must never prune other PTs' patients from the shared local Face ID cache.
      if (!isAdmin) return;
      const allowedKeys = new Set<string>();
      for (const p of cloudPatients) {
        const pid = (p.id ?? '').trim().toLowerCase();
        const hn = (p.hn ?? '').trim().toLowerCase();
        if (pid) allowedKeys.add(pid);
        if (hn) allowedKeys.add(hn);
      }
      if (typeof DrTechCaresApiClient.readPendingBiometricOutbox === 'function') {
        for (const item of DrTechCaresApiClient.readPendingBiometricOutbox()) {
          const pid = (item.patientId ?? '').trim().toLowerCase();
          const hn = (item.hn ?? '').trim().toLowerCase();
          if (pid) allowedKeys.add(pid);
          if (hn) allowedKeys.add(hn);
        }
      }
      void reconcileLocalBiometricCachesWithCloud(allowedKeys);
    },
    [isAdmin],
  );

  const syncPatientsFromSupabase = useCallback(
    async (options?: { showSuccessToast?: boolean; silent?: boolean }) => {
      setPatientsSyncing(true);
      try {
        const res = await fetchAllPatientsUnified(apiClient, {
          forceRefresh: true,
          scope: isAdmin ? 'all' : 'assigned',
          ptUserId: isAdmin ? undefined : currentUser.id,
        });
        if (res.authError) {
          if (await handleAuthFailureIfExpired(res.authError)) return res;
        }
        if (res.patients.length > 0) {
          const merged = applyPatientDelegationOverrides(res.patients);
          setRawPatients(merged);
          setSelectedSchedulePatientId((prev) => prev || merged[0].id);
          setPatientSyncError(res.errorMessage);
          if (res.syncedFromSupabase) {
            reconcileBrowserBiometricVaultWithCloudRoster(res.patients);
          }
        } else if (res.errorMessage) {
          setPatientSyncError(res.errorMessage);
        } else if (res.syncedFromSupabase) {
          setRawPatients([]);
          setPatientSyncError(null);
          reconcileBrowserBiometricVaultWithCloudRoster([]);
        }
        if (options?.showSuccessToast) {
          const allSyncedPatients = unifyClinicPatientsDetailed(
            res.patients.length > 0 ? res.patients : rawPatients,
            isAdmin ? users : [],
          ).patients;
          const unifiedCount = isAdmin
            ? allSyncedPatients.length
            : allSyncedPatients.filter(
                (p) => p.assignedPtId === currentUser.id || p.delegatedToPtId === currentUser.id,
              ).length;
          if (res.errorMessage && res.patients.length === 0) {
            flashBanner('error', `ไม่สามารถซิงก์ข้อมูลจาก Supabase ได้: ${res.errorMessage}`);
          } else {
            flashBanner('success', `ซิงก์ข้อมูลจาก Supabase สำเร็จ: ${unifiedCount} บัญชี`);
          }
        }
        return res;
      } finally {
        setPatientsSyncing(false);
      }
    },
    [
      apiClient,
      applyPatientDelegationOverrides,
      currentUser.id,
      flashBanner,
      handleAuthFailureIfExpired,
      isAdmin,
      rawPatients,
      reconcileBrowserBiometricVaultWithCloudRoster,
      users,
    ],
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      let listUsersError: unknown = null;
      const [uRes, patientSyncRes, exRes, mpRes, sessRes, callsRes, settingsRes, secRes, healthRes] = await Promise.all([
        apiClient.listUsers({ forceRefresh: true }).catch((err) => {
          listUsersError = err;
          return null;
        }),
        fetchAllPatientsUnified(apiClient, {
          forceRefresh: true,
          scope: isAdmin ? 'all' : 'assigned',
          ptUserId: isAdmin ? undefined : currentUser.id,
        }),
        apiClient.listExercises().catch(() => []),
        apiClient.listModpacks().catch(() => []),
        apiClient.listRehabSessions().catch(() => []),
        apiClient.listStaffCalls().catch(() => []),
        apiClient.getSystemSettings().catch(() => null),
        isAdmin ? apiClient.listSecurityAudit().catch(() => null) : Promise.resolve(null),
        apiClient
          .checkHealth()
          .catch(() => ({ ok: false, persistentDb: false, supabaseConnected: false, latencyMs: 0 })),
      ]);

      const patientsHttpOk = patientSyncRes.syncedFromSupabase;

      if (listUsersError) {
        if (await handleAuthFailureIfExpired(listUsersError)) return;
        flashBanner(
          'error',
          listUsersError instanceof Error ? listUsersError.message : 'ไม่สามารถโหลดข้อมูลบุคลากรได้',
        );
      }
      if (patientSyncRes.authError) {
        if (await handleAuthFailureIfExpired(patientSyncRes.authError)) return;
      }

      const nextUsers = uRes && uRes.length > 0 ? uRes : uRes ? [currentUser] : null;
      if (nextUsers) {
        setUsers(nextUsers);
        setProfileOverrides((prev) => {
          const reconciled = reconcileStaffProfileOverridesFromServer(prev, nextUsers);
          if (reconciled !== prev) {
            saveStaffProfileOverrides(reconciled);
          }
          return reconciled;
        });
      } else {
        setUsers((prev) => (prev.length > 0 ? prev : [currentUser]));
      }

      if (patientSyncRes.patients.length > 0) {
        const mergedPatients = applyPatientDelegationOverrides(patientSyncRes.patients);
        setRawPatients(mergedPatients);
        setPatientSyncError(patientSyncRes.errorMessage);
        setSelectedSchedulePatientId((prev) => prev || mergedPatients[0].id);
        if (patientSyncRes.syncedFromSupabase) {
          reconcileBrowserBiometricVaultWithCloudRoster(patientSyncRes.patients);
        }
      } else if (patientSyncRes.errorMessage) {
        setPatientSyncError(patientSyncRes.errorMessage);
      } else if (patientSyncRes.syncedFromSupabase) {
        setRawPatients([]);
        setPatientSyncError(null);
        reconcileBrowserBiometricVaultWithCloudRoster([]);
      }
      if (isAdmin && nextUsers && patientSyncRes.patients.length === 0) {
        const mirroredOnly = unifyClinicPatientsDetailed([], nextUsers).patients;
        if (mirroredOnly.length > 0) {
          setSelectedSchedulePatientId((prev) => prev || mirroredOnly[0].id);
        }
      }

      const unifiedEx = mergeDuplicateSideExercises(
        sortExercisesElderlyUpperFirst(exRes.filter((ex) => !isDeprecatedExerciseRecord(ex))),
      );
      setExercises(unifiedEx);
      const needsLibrarySync =
        exRes.some((ex) => isDeprecatedExerciseRecord(ex)) ||
        unifiedEx.filter((ex) => ELDERLY_CANONICAL_EXERCISE_SET.has(ex.code)).length < CLINICAL_EXERCISES.length;
      if (needsLibrarySync) {
        void syncElderlyExerciseLibrary(apiClient).then((synced) => {
          setExercises(synced.exercises);
        });
      }
      setModpacks(mpRes);
      setSessions(sortNewestFirst(sessRes));
      setStaffCalls(sortNewestFirst(callsRes));
      const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      const isCloudOnline = browserOnline && (healthRes.ok || uRes !== null || patientsHttpOk);
      const dbConnected =
        browserOnline && (healthRes.ok ? healthRes.supabaseConnected : uRes !== null || patientsHttpOk);
      setCloudHealth({ online: isCloudOnline, dbConnected, latencyMs: healthRes.latencyMs });

      const nextOpenCount = callsRes.filter((c) => c.status === 'open').length;
      if (nextOpenCount > prevOpenCallCountRef.current) {
        playEmergencyChime();
      }
      prevOpenCallCountRef.current = nextOpenCount;

      if (settingsRes) {
        if (settingsRes.settings) setSystemSettings(settingsRes.settings);
        if (Array.isArray(settingsRes.kiosks)) setKiosks(settingsRes.kiosks);
      }
      if (secRes) {
        setAuditLogs(sortNewestFirst(secRes.logs));
        setBannedTargets(sortNewestFirst(secRes.bannedTargets));
        setActiveSessions(sortNewestFirst(secRes.activeSessions));
      }

      if (mpRes.length > 0) {
        setCourseModpackId((prev) => prev || mpRes[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [
    apiClient,
    isAdmin,
    currentUser,
    applyPatientDelegationOverrides,
    handleAuthFailureIfExpired,
    flashBanner,
  ]);

  const lastUsersCloudSyncAtRef = useRef(0);
  const lastTabPatientsSyncAtRef = useRef(0);
  const syncStaffUsersFromCloud = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && now - lastUsersCloudSyncAtRef.current < 120_000) return;
      lastUsersCloudSyncAtRef.current = now;
      try {
        const freshUsers = await apiClient.listUsers({ forceRefresh: force });
        if (freshUsers && freshUsers.length > 0) {
          setUsers(freshUsers);
          setProfileOverrides((prev) => {
            const reconciled = reconcileStaffProfileOverridesFromServer(prev, freshUsers);
            if (reconciled !== prev) {
              saveStaffProfileOverrides(reconciled);
            }
            return reconciled;
          });
        }
      } catch {
        // Silent background profile sync — keep existing state on transient errors
      }
    },
    [apiClient],
  );

  useEffect(() => {
    const now = Date.now();
    if (
      (activeTab === 'patients' || activeTab === 'assessments' || activeTab === 'schedules') &&
      now - lastTabPatientsSyncAtRef.current >= 60_000
    ) {
      lastTabPatientsSyncAtRef.current = now;
      void syncPatientsFromSupabase({ silent: true });
    }
    if (activeTab === 'profile' || activeTab === 'staff' || activeTab === 'pts') {
      void syncStaffUsersFromCloud(false);
    }
  }, [activeTab, syncPatientsFromSupabase, syncStaffUsersFromCloud]);

  useEffect(() => {
    refreshAll();
    const handleOnline = () => {
      void pingCloudHealth(true);
      void syncStaffUsersFromCloud(true);
    };
    const handleOffline = () => {
      setCloudHealth((prev) => ({ ...prev, online: false, dbConnected: false }));
    };
    const handleWindowFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncStaffUsersFromCloud(false);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('focus', handleWindowFocusOrVisible);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleWindowFocusOrVisible);
    }
    // Lightweight visible-only staff-call polling every 3 minutes (never downloads full 19-table state or health probes while idle/hidden)
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      apiClient
        .listStaffCalls()
        .then((calls) => {
          const nextOpen = calls.filter((c) => c.status === 'open').length;
          if (nextOpen > prevOpenCallCountRef.current) playEmergencyChime();
          prevOpenCallCountRef.current = nextOpen;
          setStaffCalls(sortNewestFirst(calls));
        })
        .catch(() => { });
    }, 180_000);

    return () => {
      window.clearInterval(pollTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('focus', handleWindowFocusOrVisible);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleWindowFocusOrVisible);
      }
    };
  }, [refreshAll, pingCloudHealth, syncStaffUsersFromCloud, apiClient]);

  const exerciseLibrarySyncAttemptedRef = useRef(false);
  useEffect(() => {
    if (activeTab !== 'exercises') return;
    if (exerciseLibrarySyncAttemptedRef.current) return;
    const needsSync =
      exercises.some((ex) => isDeprecatedExerciseRecord(ex)) ||
      mergeDuplicateSideExercises(exercises).filter((ex) => ELDERLY_CANONICAL_EXERCISE_SET.has(ex.code)).length <
      CLINICAL_EXERCISES.length;
    if (!needsSync) return;
    exerciseLibrarySyncAttemptedRef.current = true;
    let cancelled = false;
    void syncElderlyExerciseLibrary(apiClient).then((synced) => {
      if (!cancelled) {
        setExercises(synced.exercises);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, exercises, apiClient]);

  const defaultModpackId = modpacks[0]?.id ?? 'modpack-core-99';

  useEffect(() => {
    if (!selectedSchedulePatientId) {
      setPatientCourse(null);
      return;
    }
    let cancelled = false;
    apiClient
      .getPatientCourse(selectedSchedulePatientId)
      .then((course) => {
        if (cancelled) return;
        setPatientCourse(course);
        if (course) {
          setCourseTitle(course.title);
          setCourseModpackId(course.cognitiveModpackId || defaultModpackId);
          setWeeklySchedule(
            course.weeklySchedule.length === 7
              ? course.weeklySchedule
              : Array.from({ length: 7 }, (_, dayIndex) => ({
                dayIndex,
                dayType: 'rest',
                activityType: 'minigame',
                difficulty: 'easy',
                label: 'พักฟื้น',
                exercises: [],
                cognitiveModpackId: defaultModpackId,
              })),
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPatientCourse(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSchedulePatientId, apiClient, defaultModpackId]);

  const ptUsers = useMemo(() => users.filter((u) => u.role === 'pt'), [users]);
  const superAdminCount = useMemo(
    () => users.filter((acc) => acc.role === 'super_admin').length,
    [users],
  );
  const sortedMergedExercises = useMemo(
    () => mergeDuplicateSideExercises(sortExercisesElderlyUpperFirst(exercises)),
    [exercises],
  );
  const activeModalPatient = useMemo(
    () =>
      patientModalState.patientId
        ? patients.find((p) => p.id === patientModalState.patientId) ?? null
        : null,
    [patientModalState.patientId, patients],
  );
  const activeEhrLinkPatient = useMemo(
    () =>
      ehrLinkPatient
        ? patients.find((p) => p.id === ehrLinkPatient.id) ?? ehrLinkPatient
        : null,
    [ehrLinkPatient, patients],
  );
  const todayIsoStr = formatLocalIsoDate();

  useEffect(() => {
    if (!delegationPatientId && patients.length > 0) {
      setDelegationPatientId(patients[0].id);
    }
  }, [delegationPatientId, patients]);

  useEffect(() => {
    if (!delegationTargetPtId && ptUsers.length > 0) {
      const candidate = ptUsers.find((pt) => pt.id !== activeUserRecord.id) ?? ptUsers[0];
      setDelegationTargetPtId(candidate.id);
    }
  }, [delegationTargetPtId, ptUsers, activeUserRecord.id]);

  const delegatedCases = useMemo(
    () =>
      patients
        .filter((p) => Boolean(p.delegatedToPtId))
        .sort((a, b) => (b.delegationDate || '').localeCompare(a.delegationDate || '')),
    [patients],
  );
  const openStaffCalls = useMemo(() => staffCalls.filter((c) => c.status !== 'resolved'), [staffCalls]);

  const ptNameMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => map.set(u.id, u.fullName));
    return map;
  }, [users]);

  const patientNameMap = useMemo(() => {
    const map = new Map<string, string>();
    patients.forEach((p) => {
      const label = `${p.fullName} (HN: ${p.hn})`;
      map.set(p.id, label);
      map.set(p.hn, label);
    });
    return map;
  }, [patients]);

  const submitStaffCall = useCallback(
    async (kioskId: string, reason: string, patientId?: string | null) => {
      setCreatingCall(true);
      try {
        const created = await apiClient.createStaffCall(
          kioskId || kiosks[0]?.kioskId || 'KIOSK-OPD-01',
          reason,
          patientId || null,
        );
        setSecuritySubTab('calls');
        playEmergencyChime();
        setStaffCalls((prev) => {
          const next = [created, ...prev.filter((c) => c.id !== created.id)];
          prevOpenCallCountRef.current = next.filter((c) => c.status === 'open').length;
          return next;
        });
        flashBanner('success', `ส่งคำเรียกเจ้าหน้าที่จาก ${created.kioskId} เรียบร้อยแล้ว`);
        void refreshAll();
        return true;
      } catch (err) {
        flashBanner(
          'error',
          err instanceof Error ? err.message : 'ไม่สามารถส่งคำเรียกเจ้าหน้าที่ได้',
        );
        return false;
      } finally {
        setCreatingCall(false);
      }
    },
    [apiClient, kiosks, flashBanner, refreshAll],
  );

  const unifiedStaffUsers = useMemo(
    () => mergePatientsIntoStaffUsersList(users, patients),
    [users, patients],
  );

  const roleScopedStaffUsers = useMemo(
    () =>
      filterPortalStaffUsersByRole(unifiedStaffUsers, {
        isAdmin,
        currentUserId: currentUser.id,
        allowedPatients: patients,
      }),
    [unifiedStaffUsers, isAdmin, currentUser.id, patients],
  );

  const roleCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: roleScopedStaffUsers.length,
      super_admin: 0,
      pt: 0,
      patient: 0,
    };
    for (const u of roleScopedStaffUsers) {
      counts[u.role] = (counts[u.role] ?? 0) + 1;
    }
    return counts;
  }, [roleScopedStaffUsers]);

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    const qNormHn = normalizeHnKey(q);
    return roleScopedStaffUsers.filter((u) => {
      if (staffRoleFilter !== 'all' && u.role !== staffRoleFilter) return false;
      if (staffStatusFilter === 'active' && !u.active) return false;
      if (staffStatusFilter === 'inactive' && u.active) return false;
      if (!q) return true;
      const cleanUsr = u.username.replace(/^@+/, '').toLowerCase();
      return (
        u.fullName.toLowerCase().includes(q) ||
        cleanUsr.includes(q) ||
        `@${cleanUsr}`.includes(q) ||
        (Boolean(qNormHn) && normalizeHnKey(cleanUsr).includes(qNormHn)) ||
        (u.phone || '').toLowerCase().includes(q)
      );
    });
  }, [roleScopedStaffUsers, staffSearch, staffRoleFilter, staffStatusFilter]);

  const assignedPatientsCount = useMemo(
    () =>
      patients.filter(
        (p) => p.assignedPtId === currentUser.id || p.delegatedToPtId === currentUser.id,
      ).length,
    [patients, currentUser.id],
  );

  const filteredPatients = useMemo(
    () =>
      filterAdminPortalPatients(patients, {
        scopeFilter: isAdmin ? patientScopeFilter : 'assigned',
        faceFilter: patientFaceFilter,
        searchQuery: patientSearch,
        currentUserId: currentUser.id,
      }),
    [patients, isAdmin, patientScopeFilter, patientFaceFilter, patientSearch, currentUser.id],
  );

  const filteredPts = useMemo(() => {
    const q = ptSearch.trim().toLowerCase();
    return ptUsers.filter((pt) => {
      if (!isAdmin && pt.id !== currentUser.id) return false;
      if (!q) return true;
      return (
        pt.fullName.toLowerCase().includes(q) ||
        pt.username.toLowerCase().includes(q) ||
        (pt.licenseNo || '').toLowerCase().includes(q) ||
        (pt.specialty || '').toLowerCase().includes(q)
      );
    });
  }, [ptUsers, ptSearch, isAdmin, currentUser.id]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    const ordered = sortNewestFirst(auditLogs);
    if (!q) return ordered;
    return ordered.filter(
      (l) =>
        l.eventType.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q) ||
        l.detail.toLowerCase().includes(q) ||
        l.ipAddress.toLowerCase().includes(q),
    );
  }, [auditLogs, auditSearch]);

  const selectedSchedulePatient = useMemo(
    () => patients.find((p) => p.id === selectedSchedulePatientId) ?? patients[0] ?? null,
    [patients, selectedSchedulePatientId],
  );

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUri = await resizeImageFileToDataUri(file, 320);
      profileDirtyRef.current = true;
      setProfileAvatarUrl(dataUri);
    } catch (err) {
      flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถอัปโหลดรูปภาพได้');
    }
  };

  const handleSavePersonalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileFullName.trim()) {
      flashBanner('error', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }
    const existingLicense = activeUserRecord.licenseNo ?? myProfile.licenseNo;
    // Strict RBAC Payload Guard: non-admin (PT) can never mutate licenseNo in State, localStorage, or DB.
    const safeLicenseNumber = isAdminUser ? profileLicenseNo.trim() : existingLicense;
    const patch: StoredStaffProfileOverride = {
      fullName: profileFullName.trim(),
      phone: profilePhone.trim(),
      specialty: profileSpecialty.trim(),
      licenseNo: safeLicenseNumber,
      avatarUrl: profileAvatarUrl,
      bio: profileBio.trim(),
    };
    const nextOverrides: Record<string, StoredStaffProfileOverride> = {
      ...profileOverrides,
      [activeUserRecord.id]: patch,
      [`usr:${activeUserRecord.username.toLowerCase()}`]: patch,
    };
    setProfileOverrides(nextOverrides);
    saveStaffProfileOverrides(nextOverrides);
    profileDirtyRef.current = false;
    if (!isAdminUser) {
      setProfileLicenseNo(safeLicenseNumber);
    }

    setSubmitting(true);
    try {
      const updated = await apiClient.updateUser(activeUserRecord.id, {
        fullName: patch.fullName,
        phone: patch.phone,
        specialty: activeUserRecord.role !== 'patient' ? patch.specialty : undefined,
        licenseNo:
          isAdminUser && activeUserRecord.role !== 'patient' ? safeLicenseNumber : undefined,
        avatarUrl: patch.avatarUrl,
        bio: patch.bio,
      });
      const syncedAvatarUrl = updated.avatarUrl || patch.avatarUrl;
      const syncedPatch: StoredStaffProfileOverride = {
        ...patch,
        fullName: updated.fullName || patch.fullName,
        phone: updated.phone !== undefined ? updated.phone : patch.phone,
        specialty: updated.specialty || patch.specialty,
        licenseNo: updated.licenseNo ?? safeLicenseNumber,
        avatarUrl: syncedAvatarUrl,
        bio: updated.bio ?? patch.bio,
      };
      const syncedOverrides: Record<string, StoredStaffProfileOverride> = {
        ...nextOverrides,
        [updated.id]: syncedPatch,
        [`usr:${updated.username.toLowerCase()}`]: syncedPatch,
      };
      setProfileOverrides(syncedOverrides);
      saveStaffProfileOverrides(syncedOverrides);
      if (syncedAvatarUrl) {
        setProfileAvatarUrl(syncedAvatarUrl);
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === updated.id ? { ...u, ...updated, ...syncedPatch, licenseNo: updated.licenseNo ?? safeLicenseNumber } : u)),
      );
      flashBanner('success', locale.profile.savedSuccess);
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      // Preserve local profile override cleanly while letting the user know cloud sync failed
      flashBanner('error', 'บันทึกเฉพาะเครื่องนี้ชั่วคราว แต่ยังไม่สามารถซิงก์รูปโปรไฟล์ขึ้นคลาวด์ได้ กรุณาลองกดบันทึกอีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditStaffModal = (target: UserAccount) => {
    if (!isAdminUser) return;
    const resolved = resolveUserProfile(target, profileOverrides);
    setEditingStaffUser(target);
    setEditStaffFullName(resolved.fullName);
    setEditStaffPhone(resolved.phone);
    setEditStaffSpecialty(resolved.specialty);
    setEditStaffLicenseNo(target.licenseNo ?? resolved.licenseNo);
  };

  const handleSaveEditedStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaffUser || !isAdminUser) return;
    if (!editStaffFullName.trim()) {
      flashBanner('error', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }
    const existingLicense = editingStaffUser.licenseNo ?? '';
    const safeLicenseNumber = isAdminUser ? editStaffLicenseNo.trim() : existingLicense;
    const existingResolved = resolveUserProfile(editingStaffUser, profileOverrides);
    const targetPatch: StoredStaffProfileOverride = {
      fullName: editStaffFullName.trim(),
      phone: editStaffPhone.trim(),
      specialty: editStaffSpecialty.trim(),
      licenseNo: safeLicenseNumber,
      avatarUrl: existingResolved.avatarUrl,
      bio: existingResolved.bio,
    };
    const nextOverrides: Record<string, StoredStaffProfileOverride> = {
      ...profileOverrides,
      [editingStaffUser.id]: targetPatch,
      [`usr:${editingStaffUser.username.toLowerCase()}`]: targetPatch,
    };
    setProfileOverrides(nextOverrides);
    saveStaffProfileOverrides(nextOverrides);

    setSubmitting(true);
    try {
      const updated = await apiClient.updateUser(editingStaffUser.id, {
        fullName: targetPatch.fullName,
        phone: targetPatch.phone,
        specialty: editingStaffUser.role !== 'patient' ? targetPatch.specialty : undefined,
        licenseNo:
          isAdminUser && editingStaffUser.role !== 'patient'
            ? safeLicenseNumber
            : undefined,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === updated.id ? { ...u, ...updated, ...targetPatch } : u)),
      );
      if (selectedPtDetailModal?.id === editingStaffUser.id) {
        setSelectedPtDetailModal({ ...editingStaffUser, ...updated, ...targetPatch });
      }
      setEditingStaffUser(null);
      flashBanner('success', `บันทึกข้อมูลและเลขที่ใบประกอบวิชาชีพของ ${targetPatch.fullName} เรียบร้อยแล้ว`);
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลเจ้าหน้าที่ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStaffAccount = async (target: UserAccount) => {
    const deletingSelf = target.id === currentUser.id;
    const confirmMsg = deletingSelf
      ? `ยืนยันลบบัญชีแอดมินของตนเอง (${target.fullName})? ระบบจะออกจากระบบอัตโนมัติ`
      : `ยืนยันลบบัญชี ${target.fullName} (@${target.username})?`;
    if (!window.confirm(confirmMsg)) return;

    setSubmitting(true);
    try {
      const isPatientRole = String(target.role ?? '').trim().toLowerCase() === 'patient';
      const derivedHn = isPatientRole ? formatCanonicalHn(target.username, target.patientId ?? target.id) : null;
      const linkedPatient = isPatientRole
        ? patients.find(
            (p) =>
              (target.patientId && p.id === target.patientId) ||
              normalizeHnKey(p.hn) === normalizeHnKey(target.username) ||
              p.fullName.trim().toLowerCase() === target.fullName.trim().toLowerCase(),
          )
        : undefined;

      if (isPatientRole) {
        await apiClient.deleteUser(target.id, target.username).catch(() => {});
        const cascadeTarget = {
          id: linkedPatient?.id ?? target.patientId ?? target.id,
          patientId: linkedPatient?.id ?? target.patientId ?? target.id,
          hn: linkedPatient?.hn ?? derivedHn,
          username: target.username,
          fullName: target.fullName,
          role: 'patient',
        };
        await apiClient
          .deletePatientCascading(
            linkedPatient?.id ?? target.patientId ?? derivedHn ?? target.id,
            linkedPatient?.hn ?? derivedHn ?? undefined,
          )
          .catch(() => {});
        await cascadeDeletePatientInSupabase(apiClient.getSupabaseClient(), cascadeTarget);
        cleanupDeletedPatientLocalStorage(cascadeTarget);
      } else {
        await apiClient.deleteUser(target.id, target.username);
      }

      const nextState = applyCascadingPatientDeletionToState(rawPatients, users, {
        id: target.id,
        patientId: linkedPatient?.id ?? target.patientId ?? null,
        hn: linkedPatient?.hn ?? derivedHn,
        username: target.username,
        fullName: target.fullName,
        role: target.role,
      });
      setUsers(nextState.users);
      setRawPatients(nextState.patients);

      const nextOverrides = { ...profileOverrides };
      delete nextOverrides[target.id];
      delete nextOverrides[`usr:${target.username.toLowerCase()}`];
      setProfileOverrides(nextOverrides);
      saveStaffProfileOverrides(nextOverrides);
      if (linkedPatient?.id) removeProfileFromLocalBiometricVault(linkedPatient.id);
      if (target.patientId) removeProfileFromLocalBiometricVault(target.patientId);
      if (linkedPatient?.hn) removeProfileFromLocalBiometricVault(linkedPatient.hn);
      if (derivedHn) removeProfileFromLocalBiometricVault(derivedHn);
      removeProfileFromLocalBiometricVault(target.username);
      notifyBiometricIndexChanged();
      if (deletingSelf) {
        onLogout();
        return;
      }
      flashBanner('success', `ลบบัญชี @${target.username} เรียบร้อยแล้ว`);
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถลบบัญชีผู้ใช้ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePatientAccount = async (target: PatientRecord) => {
    if (!window.confirm(`ยืนยันลบข้อมูลคนไข้ ${target.fullName} (รวม Face ID)?`)) return;
    setSubmitting(true);
    try {
      const targetHnKey = normalizeHnKey(target.hn);
      const targetNameKey = target.fullName.trim().toLowerCase();
      const linkedUsers = users.filter(
        (u) =>
          u.patientId === target.id ||
          u.id === target.id ||
          (targetHnKey && normalizeHnKey(u.username) === targetHnKey) ||
          (u.role === 'patient' && u.fullName.trim().toLowerCase() === targetNameKey),
      );

      await apiClient.deletePatientCascading(target.id, target.hn);
      for (const lu of linkedUsers) {
        await apiClient.deleteUser(lu.id, lu.username).catch(() => {});
      }
      const cascadeTarget = {
        id: target.id,
        patientId: target.id,
        hn: target.hn,
        username: linkedUsers[0]?.username ?? targetHnKey,
        fullName: target.fullName,
        role: 'patient',
      };
      await cascadeDeletePatientInSupabase(apiClient.getSupabaseClient(), cascadeTarget);
      cleanupDeletedPatientLocalStorage(cascadeTarget);

      const nextState = applyCascadingPatientDeletionToState(rawPatients, users, cascadeTarget);
      setRawPatients(nextState.patients);
      setUsers(nextState.users);

      removeProfileFromLocalBiometricVault(target.id);
      removeProfileFromLocalBiometricVault(target.hn);
      for (const lu of linkedUsers) {
        removeProfileFromLocalBiometricVault(lu.username);
      }
      notifyBiometricIndexChanged();
      flashBanner('success', `ลบข้อมูลคนไข้ ${target.fullName} และบัญชีผู้ใช้ที่เชื่อมโยงเรียบร้อยแล้ว`);
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถลบข้อมูลคนไข้ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCaseDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegationPatientId) {
      flashBanner('error', 'กรุณาเลือกชื่อคนไข้ที่ต้องการฝากเคส');
      return;
    }
    if (!delegationTargetPtId) {
      flashBanner('error', 'กรุณาเลือกนักกายภาพบำบัดผู้รับฝากเคส');
      return;
    }
    const cleanDate = delegationDate || formatLocalIsoDate();
    const cleanNote = delegationNote.trim();
    const targetPatient = patients.find((p) => p.id === delegationPatientId);
    const targetPt = ptUsers.find((pt) => pt.id === delegationTargetPtId);

    setSubmitting(true);
    try {
      const updated = await apiClient.delegatePatientCase(
        delegationPatientId,
        delegationTargetPtId,
        cleanNote || undefined,
        cleanDate,
      );
      const nextOverrides = {
        ...loadCaseDelegationOverrides(),
        [delegationPatientId]: {
          delegatedToPtId: delegationTargetPtId,
          delegationDate: cleanDate,
          delegationNote: cleanNote || null,
        },
      };
      saveCaseDelegationOverrides(nextOverrides);
      setRawPatients((prev) =>
        prev.map((p) =>
          p.id === delegationPatientId
            ? {
              ...p,
              ...updated,
              delegatedToPtId: updated.delegatedToPtId ?? delegationTargetPtId,
              delegationDate: updated.delegationDate ?? cleanDate,
              delegationNote: updated.delegationNote ?? (cleanNote || null),
            }
            : p,
        ),
      );
      setDelegationNote('');
      flashBanner(
        'success',
        `บันทึกการฝากเคส ${targetPatient?.fullName ?? ''} ให้ ${targetPt?.fullName ?? 'นักกายภาพ'} (วันที่ ${cleanDate}) เรียบร้อยแล้ว`,
      );
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถฝากเคสคนไข้ได้');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelCaseDelegation = async (patient: PatientRecord) => {
    setSubmitting(true);
    try {
      await apiClient.delegatePatientCase(patient.id, null);
      const nextOverrides = { ...loadCaseDelegationOverrides() };
      delete nextOverrides[patient.id];
      saveCaseDelegationOverrides(nextOverrides);
      setRawPatients((prev) =>
        prev.map((p) =>
          p.id === patient.id
            ? { ...p, delegatedToPtId: null, delegationDate: null, delegationNote: null }
            : p,
        ),
      );
      flashBanner('success', `ยกเลิกการฝากเคสของ ${patient.fullName} เรียบร้อยแล้ว`);
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'ยกเลิกการฝากเคสไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newStaffRole === 'pt' && !newStaffLicense.trim()) {
      flashBanner('error', 'กรุณาระบุเลขที่ใบประกอบวิชาชีพสำหรับนักกายภาพบำบัด');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.createUser({
        username: newStaffUsername.trim(),
        password: newStaffPassword,
        role: newStaffRole,
        fullName: newStaffName.trim(),
        phone: newStaffPhone.trim(),
        specialty: newStaffRole === 'pt' ? newStaffSpecialty.trim() : 'บริหารโรงพยาบาล',
        licenseNo: newStaffRole === 'pt' ? newStaffLicense.trim() : undefined,
      });
      setAddStaffModalOpen(false);
      setNewStaffUsername('');
      setNewStaffPassword('');
      setNewStaffName('');
      setNewStaffPhone('');
      setNewStaffLicense('');
      flashBanner('success', 'เพิ่มบัญชีบุคลากรและบันทึก Audit Log เรียบร้อยแล้ว');
      await refreshAll();
    } catch (err) {
      if (await handleAuthFailureIfExpired(err)) return;
      flashBanner('error', err instanceof Error ? err.message : 'เพิ่มบุคลากรไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWeeklyCourse = async () => {
    if (!selectedSchedulePatient) return;
    setSubmitting(true);
    try {
      const saved = await apiClient.upsertPatientCourse({
        patientId: selectedSchedulePatient.id,
        title: courseTitle.trim() || 'แผนฟื้นฟูรายสัปดาห์',
        cognitiveModpackId: courseModpackId || modpacks[0]?.id || 'modpack-core-99',
        weeklySchedule,
      });
      await apiClient.updatePatient(selectedSchedulePatient.id, {
        rehabSchedules: [],
      });
      setPatientCourse(saved);
      setWeeklyEditorOpen(false);
      flashBanner('success', `บันทึกตารางฝึก 7 วันของ ${selectedSchedulePatient.fullName} เรียบร้อย`);
      await refreshAll();
    } catch (err) {
      flashBanner('error', err instanceof Error ? err.message : 'บันทึกตารางฝึกไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearSchedule = async () => {
    if (!selectedSchedulePatient) return;
    setSubmitting(true);
    try {
      const targetPatientId = selectedSchedulePatient.id;
      const emptyRest = Array.from({ length: 7 }, (_, dayIndex) => ({
        dayIndex,
        dayType: 'rest' as const,
        activityType: 'minigame' as const,
        difficulty: 'easy' as const,
        label: 'พักฟื้น',
        exercises: [],
        cognitiveModpackId: modpacks[0]?.id || 'modpack-core-99',
      }));
      const clearedCourse = await apiClient.upsertPatientCourse({
        patientId: targetPatientId,
        title: 'ล้างตารางนัดชั่วคราว',
        cognitiveModpackId: modpacks[0]?.id || 'modpack-core-99',
        weeklySchedule: emptyRest,
      });
      await apiClient.updatePatient(targetPatientId, {
        nextAppointmentDate: '',
        rehabSchedules: [],
      });
      setRawPatients((prev) =>
        prev.map((p) =>
          p.id === targetPatientId ? { ...p, nextAppointmentDate: '', rehabSchedules: [] } : p,
        ),
      );
      setPatientCourse(clearedCourse);
      setWeeklySchedule(emptyRest);
      flashBanner('success', `ล้างตารางนัดทั้งหมดของ ${selectedSchedulePatient.fullName} แล้ว`);
      await refreshAll();
    } catch (err) {
      flashBanner('error', err instanceof Error ? err.message : 'ล้างตารางนัดไม่สำเร็จ');
    } finally {
      setSubmitting(false);
    }
  };

  const calendarDays = useMemo(() => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDay; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calendarDate]);

  const calendarDayStateByDate = useMemo(() => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const customList: RehabScheduleItem[] = selectedSchedulePatient?.rehabSchedules ?? [];
    const hasCustomSchedules = customList.length > 0;
    const completedSessionDates = new Set(
      selectedSchedulePatient
        ? sessions
          .filter(
            (s) =>
              s.patientId === selectedSchedulePatient.id &&
              s.exerciseId !== 'CLINIC_CHECKIN' &&
              !s.painStopTriggered &&
              (s.activityType === 'minigame' || (s.completedReps ?? 0) > 0 || (s.completedSets ?? 0) > 0),
          )
          .map((s) => {
            if (!s.createdAt) return '';
            const d = new Date(s.createdAt);
            return Number.isNaN(d.getTime()) ? (s.createdAt || '').slice(0, 10) : formatLocalIsoDate(d);
          })
          .filter(Boolean)
        : [],
    );

    const map = new Map<
      string,
      {
        dateIso: string;
        customForDay: RehabScheduleItem[];
        firstCustomName: string | null;
        planDay: DailyScheduleDay | undefined;
        isTraining: boolean;
        cellStatus: 'ACTIVE' | 'REST' | 'COMPLETED' | 'MISSED';
      }
    >();

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum += 1) {
      const dateIso = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const weekday = new Date(year, month, dayNum).getDay();
      const customForDay = customList.filter((s) => s.scheduledDate === dateIso);
      const firstCustomBaseCode =
        customForDay.length > 0
          ? parseExerciseCodeAndSide(
            customForDay[0].effectiveCode || customForDay[0].exerciseCode || customForDay[0].exerciseId,
            customForDay[0].side,
          ).baseCode
          : null;
      const firstCustomEx = firstCustomBaseCode
        ? exercises.find(
          (ex) =>
            ex.id === customForDay[0].exerciseId ||
            ex.code === firstCustomBaseCode ||
            parseExerciseCodeAndSide(ex.code || ex.id).baseCode === firstCustomBaseCode,
        )
        : undefined;
      const firstCustomName = firstCustomEx ? firstCustomEx.name[lang] || firstCustomEx.name.th : null;
      const planDay = weeklySchedule[weekday];
      const isTraining =
        !hasCustomSchedules &&
        planDay?.dayType === 'training' &&
        ((planDay.exercises?.length ?? 0) > 0 ||
          (Boolean(patientCourse) &&
            !patientCourse!.title.endsWith('— แผนฟื้นฟูสมรรถภาพ') &&
            patientCourse!.title !== 'ล้างตารางนัดชั่วคราว'));
      const hasCompletedSession = completedSessionDates.has(dateIso);

      let cellStatus: 'ACTIVE' | 'REST' | 'COMPLETED' | 'MISSED' = 'REST';
      if (customForDay.length > 0) {
        if (
          customForDay.every((s) => s.status === 'COMPLETED') ||
          customForDay[0].status === 'COMPLETED' ||
          hasCompletedSession
        ) {
          cellStatus = 'COMPLETED';
        } else if (customForDay[0].status === 'REST') {
          cellStatus = 'REST';
        } else if (customForDay[0].status === 'MISSED') {
          cellStatus = 'MISSED';
        } else {
          cellStatus = 'ACTIVE';
        }
      } else if (isTraining) {
        cellStatus = hasCompletedSession ? 'COMPLETED' : 'ACTIVE';
      }

      map.set(dateIso, {
        dateIso,
        customForDay,
        firstCustomName,
        planDay,
        isTraining,
        cellStatus,
      });
    }

    return map;
  }, [calendarDate, selectedSchedulePatient, sessions, exercises, lang, weeklySchedule, patientCourse]);

  const scheduleStats = useMemo(() => {
    let active = 0;
    let paused = 0;
    let completed = 0;
    let missed = 0;

    calendarDayStateByDate.forEach((day) => {
      if (day.cellStatus === 'COMPLETED') completed += 1;
      else if (day.cellStatus === 'ACTIVE') active += 1;
      else if (day.cellStatus === 'MISSED') missed += 1;
      else if (day.customForDay.some((s) => s.status === 'REST')) paused += 1;
    });

    return {
      total: active + completed + missed,
      active,
      paused,
      completed,
      missed,
    };
  }, [calendarDayStateByDate]);

  const currentHeader = locale.headers[activeTab];
  const totalScheduledAppointmentDays = useMemo(() => {
    return patients.reduce((sum, p) => {
      const distinctDates = new Set(
        (p.rehabSchedules ?? [])
          .filter((s) => s.status !== 'REST')
          .map((s) => s.scheduledDate),
      );
      if (p.id === selectedSchedulePatient?.id) {
        return (
          sum +
          (scheduleStats.total > 0
            ? scheduleStats.total
            : distinctDates.size > 0
              ? distinctDates.size
              : p.nextAppointmentDate
                ? 1
                : 0)
        );
      }
      return sum + (distinctDates.size > 0 ? distinctDates.size : p.nextAppointmentDate ? 1 : 0);
    }, 0);
  }, [patients, selectedSchedulePatient?.id, scheduleStats.total]);

  const scheduledBadgeCount =
    scheduleSubTab === 'individual' && selectedSchedulePatient
      ? scheduleStats.total || totalScheduledAppointmentDays
      : totalScheduledAppointmentDays;

  const adminKpiMetrics = useMemo(() => {
    const activeStaff = users.filter((u) => u.active).length;
    const activePts = ptUsers.filter((pt) => pt.active).length;
    const faceVerified = filterAdminPortalPatients(patients, {
      scopeFilter: isAdmin ? 'all' : 'assigned',
      faceFilter: 'enrolled',
      searchQuery: '',
      currentUserId: currentUser.id,
    }).length;
    const onlineKiosks = kiosks.filter((k) => k.online).length;
    return {
      activeStaff,
      totalStaff: users.length,
      activePts,
      totalPatients: patients.length,
      faceVerified,
      totalSessions: sessions.length,
      onlineKiosks,
      totalKiosks: Math.max(1, kiosks.length),
    };
  }, [users, ptUsers, patients, isAdmin, currentUser.id, kiosks, sessions.length]);

  const headerSubtitleText =
    currentHeader.subtitle ||
    (lang === 'en'
      ? 'Clinical Operations & Care Management'
      : lang === 'cn'
        ? '临床运营与康复管理中心'
        : 'ศูนย์บริหารจัดการคลินิก • หมอเทค Dr.Tech.Care');

  const handleToggleStaffActive = async (u: UserAccount) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const nextActive = !u.active;
      const updated = await apiClient.updateUser(u.id, { active: nextActive });
      setUsers((prev) => {
        const exists = prev.some((item) => item.id === updated.id || item.id === u.id);
        if (exists) {
          return prev.map((item) =>
            item.id === updated.id || item.id === u.id
              ? { ...item, ...updated, active: nextActive }
              : item,
          );
        }
        return [...prev, { ...u, ...updated, active: nextActive }];
      });
      setInspectedStaffUser((prev) =>
        prev && (prev.id === updated.id || prev.id === u.id)
          ? { ...prev, ...updated, active: nextActive }
          : prev,
      );
      if (u.role === 'patient') {
        const linkedPat = patients.find(
          (p) =>
            p.id === u.id ||
            p.id === u.patientId ||
            normalizeHnKey(p.hn) === normalizeHnKey(u.username),
        );
        if (linkedPat) {
          void upsertPatientStaffUserInSupabase(
            apiClient.getSupabaseClient(),
            linkedPat,
            { active: nextActive },
          );
        }
      }
      flashBanner(
        'success',
        u.active
          ? `ระงับสิทธิ์ @${u.username.replace(/^@+/, '')} แล้ว`
          : `เปิดใช้งาน @${u.username.replace(/^@+/, '')} แล้ว`,
      );
      await refreshAll();
    } catch (err) {
      flashBanner(
        'error',
        err instanceof Error ? err.message : 'อัปเดตสถานะบัญชีไม่สำเร็จ',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const navItems: Array<{
    id: PortalTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'staff', label: locale.nav.staff, icon: Users },
    { id: 'patients', label: locale.nav.patients, icon: Activity },
    { id: 'assessments', label: locale.nav.assessments, icon: ClipboardList },
    { id: 'pts', label: locale.nav.pts, icon: UserCheck },
    { id: 'exercises', label: locale.nav.exercises, icon: Gamepad2 },
    { id: 'schedules', label: locale.nav.schedules, icon: Calendar, badge: scheduledBadgeCount || undefined },
    {
      id: 'security',
      label: locale.nav.security,
      icon: Shield,
      badge: openStaffCalls.length || undefined,
    },
    { id: 'profile', label: locale.nav.profile, icon: UserCheck },
  ];

  const activeNavMeta = navItems.find((item) => item.id === activeTab) ?? navItems[0];
  const ActiveTabIcon = activeNavMeta.icon;

  return (
    <MotionConfig reducedMotion="user">
    <div className="admin-os-stage admin-os-grid-overlay animate-view-enter relative h-screen w-full max-w-full overflow-hidden flex text-[#1E293B]">
      {/* Subtle Drifting Matte Sky & Mint Depth Orbs behind Floating OS */}
      <div
        aria-hidden="true"
        className="admin-ambient-orb-sky pointer-events-none absolute -top-28 left-[16%] h-[360px] w-[360px] rounded-full z-0"
      />
      <div
        aria-hidden="true"
        className="admin-ambient-orb-mint pointer-events-none absolute -bottom-28 right-[8%] h-[380px] w-[380px] rounded-full z-0"
      />

      {/* Centered Two-Pane Editorial All-Modes Command Hub (White + Light Green + Blue) */}
      <AnimatePresence>
        {modeMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
            style={{ perspective: '1600px' }}
          >
            <motion.div
              key="portal-mode-menu-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => setModeMenuOpen(false)}
              className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-[12px]"
            />
            {(() => {
              const faceScanPct =
                adminKpiMetrics.totalPatients > 0
                  ? Math.round((adminKpiMetrics.faceVerified / adminKpiMetrics.totalPatients) * 100)
                  : 0;

              type ModeSpotlightInfo = {
                key: string;
                title: string;
                subtitle: string;
                detail: string;
                statLabel: string;
                statValue: string;
                statBadge?: string;
                tone: 'blue' | 'mint';
                icon: React.ComponentType<{ className?: string }>;
              };

              const describeMode = (id: PortalTab): Omit<ModeSpotlightInfo, 'key' | 'title' | 'icon'> => {
                switch (id) {
                  case 'staff':
                    return {
                      subtitle: lang === 'en' ? 'Doctors, PTs & roles' : lang === 'cn' ? '管理医生与权限' : 'จัดการหมอ PT และสิทธิ์',
                      detail:
                        lang === 'en'
                          ? 'Manage clinic accounts, doctor & PT permissions, and active status in one place.'
                          : 'จัดการบัญชีแพทย์ นักกายภาพบำบัด บทบาทสิทธิ์การใช้งาน และตรวจสอบสถานะบัญชีทั้งหมดในคลินิก',
                      statLabel: lang === 'en' ? 'Active Staff Accounts' : 'บุคลากรที่พร้อมใช้งาน',
                      statValue: `${adminKpiMetrics.activeStaff} / ${adminKpiMetrics.totalStaff} บัญชี`,
                      statBadge: `${adminKpiMetrics.activeStaff}/${adminKpiMetrics.totalStaff}`,
                      tone: 'blue',
                    };
                  case 'patients':
                    return {
                      subtitle: lang === 'en' ? 'HN records & 3D Face' : lang === 'cn' ? '患者档案与3D人脸' : 'ทะเบียน HN และสแกนหน้า',
                      detail:
                        lang === 'en'
                          ? 'Browse patient HN profiles, 3D Face ID verification status, and clinical records.'
                          : 'ดูทะเบียนคนไข้ รหัส HN เวชระเบียน และตรวจสอบสถานะการสแกนยืนยันใบหน้า 3D แบบเรียลไทม์',
                      statLabel: lang === 'en' ? 'Registered Patients' : 'คนไข้ในระบบ & ยืนยันใบหน้า 3D',
                      statValue: `${adminKpiMetrics.totalPatients} ราย • ${faceScanPct}%`,
                      statBadge: `${adminKpiMetrics.totalPatients} ราย`,
                      tone: 'mint',
                    };
                  case 'assessments':
                    return {
                      subtitle: lang === 'en' ? 'Motor recovery Lv.0-6' : lang === 'cn' ? '运动功能评估 0-6' : 'ประเมินฟื้นฟูระดับ 0-6',
                      detail:
                        lang === 'en'
                          ? 'Evaluate motor recovery levels 0-6 and automatically tailor rehab exercise sets.'
                          : 'ประเมินระดับการฟื้นตัวของกล้ามเนื้อและข้อต่อ (ระดับ 0-6) เพื่อปรับแผนท่าฝึกให้เหมาะกับผู้ป่วยแต่ละราย',
                      statLabel: lang === 'en' ? 'Assessment Scale' : 'เกณฑ์ประเมินมาตรฐาน',
                      statValue: 'Motor Recovery Lv.0 - 6',
                      statBadge: 'Lv.0-6',
                      tone: 'blue',
                    };
                  case 'pts':
                    return {
                      subtitle: lang === 'en' ? 'Therapists & workload' : lang === 'cn' ? '康复师与负责病例' : 'ดูแลเคสและภาระงาน PT',
                      detail:
                        lang === 'en'
                          ? 'Assign patients to physical therapists and balance daily clinic workloads.'
                          : 'จัดสรรคนไข้ให้นักกายภาพบำบัดแต่ละท่าน ติดตามจำนวนเคสที่ดูแล และบริหารภาระงานรายวัน',
                      statLabel: lang === 'en' ? 'Physical Therapists' : 'นักกายภาพบำบัดประจำคลินิก',
                      statValue: `${adminKpiMetrics.activePts} ท่านพร้อมดูแล`,
                      statBadge: `${adminKpiMetrics.activePts} PT`,
                      tone: 'mint',
                    };
                  case 'exercises':
                    return {
                      subtitle: lang === 'en' ? '15 poses & card games' : lang === 'cn' ? '15个动作与小游戏' : 'คลัง 15 ท่าฝึกและเกม',
                      detail:
                        lang === 'en'
                          ? 'Configure 15 clinical AI poses, custom modpacks, and hybrid cognitive photo card games.'
                          : 'ตั้งค่าคลัง 15 ท่ากายภาพบำบัด AI ชุดฝึกเฉพาะทาง และมินิเกมการ์ดภาพจริงฝึกสมอง 100 ใบ',
                      statLabel: lang === 'en' ? 'Clinical Library' : 'คลังท่าฝึกและมินิเกม',
                      statValue: `${exercises.length || 15} ท่าฝึก + 100 การ์ด`,
                      statBadge: `${exercises.length || 15} ท่า`,
                      tone: 'blue',
                    };
                  case 'schedules':
                    return {
                      subtitle: lang === 'en' ? 'Calendar & rehab plan' : lang === 'cn' ? '预约日程与训练计划' : 'ตารางฝึกและวันนัดหมาย',
                      detail:
                        lang === 'en'
                          ? 'Track upcoming rehab sessions, appointment calendars, and daily follow-ups.'
                          : 'ดูปฏิทินนัดหมายกายภาพบำบัด วางแผนรอบฝึกประจำวัน และติดตามการมาฝึกของคนไข้',
                      statLabel: lang === 'en' ? 'Scheduled Sessions' : 'รายการนัดหมายที่วางไว้',
                      statValue: scheduledBadgeCount > 0 ? `${scheduledBadgeCount} นัดหมาย` : 'พร้อมจัดตารางฝึก',
                      statBadge: scheduledBadgeCount > 0 ? `${scheduledBadgeCount} นัด` : 'ตารางฝึก',
                      tone: 'mint',
                    };
                  case 'security':
                    return {
                      subtitle: lang === 'en' ? 'Kiosk calls & audit log' : lang === 'cn' ? '求助告警与审计日志' : 'คำขอช่วยจากตู้และ Audit',
                      detail:
                        lang === 'en'
                          ? 'Monitor live Kiosk help alerts, online terminals, and full system audit history.'
                          : 'รับแจ้งเตือนคำขอความช่วยเหลือจากตู้ Kiosk ตรวจสอบสถานะตู้ออนไลน์ และประวัติการใช้งานระบบ',
                      statLabel: lang === 'en' ? 'Safety & Kiosk Status' : 'สถานะความปลอดภัย & ตู้ Kiosk',
                      statValue:
                        openStaffCalls.length > 0
                          ? `มีคำขอช่วยเหลือ ${openStaffCalls.length} รายการ`
                          : `ปกติ • ออนไลน์ ${adminKpiMetrics.onlineKiosks}/${adminKpiMetrics.totalKiosks} ตู้`,
                      statBadge: openStaffCalls.length > 0 ? `${openStaffCalls.length} แจ้งเตือน` : 'ปกติ',
                      tone: 'blue',
                    };
                  case 'profile':
                  default:
                    return {
                      subtitle: lang === 'en' ? 'Profile & case handover' : lang === 'cn' ? '个人资料与转交病例' : 'โปรไฟล์และฝากเคสดูแล',
                      detail:
                        lang === 'en'
                          ? 'Update your staff profile, photo, contact details, and transfer patient cases.'
                          : 'แก้ไขข้อมูลส่วนตัว รูปโปรไฟล์ เบอร์ติดต่อ และจัดการการฝากเคสคนไข้ให้แพทย์หรือ PT ท่านอื่นดูแลต่อ',
                      statLabel: lang === 'en' ? 'Current Account' : 'บัญชีที่กำลังใช้งาน',
                      statValue: `${myProfile.fullName} (${isAdmin ? 'Admin' : 'PT'})`,
                      statBadge: isAdmin ? 'Admin' : 'PT',
                      tone: 'mint',
                    };
                }
              };

              const quickActionSpotlights: Record<string, ModeSpotlightInfo> = {
                'action-pose': {
                  key: 'action-pose',
                  title: 'ทดลองท่ากายภาพ (15 ท่า)',
                  subtitle: 'กล้อง AI ตรวจจับสด',
                  detail: 'เปิดกล้อง AI ทดสอบระบบตรวจจับโครงกระดูกและวัดองศาการเคลื่อนไหวทั้ง 15 ท่ากายภาพบำบัดทันที',
                  statLabel: 'โหมดทดสอบสด',
                  statValue: '15 ท่ามาตรฐาน + AI Real-time',
                  tone: 'blue',
                  icon: Activity,
                },
                'action-cards': {
                  key: 'action-cards',
                  title: locale.actions.cardGame,
                  subtitle: 'มินิเกมฝึกสมองภาพจริง',
                  detail: 'ทดลองเล่นเกมการ์ดกายภาพ 10 ข้อด้วยภาพจริงคุณภาพสูง ตอบคำถามแบบยกมือซ้าย–ขวาพร้อมเสียงพากย์ไทย',
                  statLabel: 'คลังการ์ดฝึกสมอง',
                  statValue: '67 ภาพจริง + 33 การ์ดเฉพาะทาง',
                  tone: 'mint',
                  icon: Gamepad2,
                },
                'action-kiosk': {
                  key: 'action-kiosk',
                  title: locale.actions.kioskBtn,
                  subtitle: 'หน้าตู้คนไข้ Kiosk',
                  detail: 'สลับกลับไปยังหน้าจอตู้บริการคนไข้สำหรับสแกนใบหน้า 3D เช็กอิน และเริ่มโปรแกรมฝึกกายภาพ',
                  statLabel: 'สถานะตู้บริการ',
                  statValue: `ออนไลน์ ${adminKpiMetrics.onlineKiosks}/${adminKpiMetrics.totalKiosks} จุด`,
                  tone: 'blue',
                  icon: Monitor,
                },
              };

              const resolveSpotlight = (): ModeSpotlightInfo => {
                if (hoveredModeId && quickActionSpotlights[hoveredModeId]) {
                  return quickActionSpotlights[hoveredModeId];
                }
                const targetTabId = (hoveredModeId as PortalTab | null) ?? activeTab;
                const matchedNav = navItems.find((n) => n.id === targetTabId) ?? navItems[0];
                const meta = describeMode(matchedNav.id);
                return {
                  key: matchedNav.id,
                  title: matchedNav.label.replace(/^\d+\.\s*/, ''),
                  subtitle: meta.subtitle,
                  detail: meta.detail,
                  statLabel: meta.statLabel,
                  statValue: meta.statValue,
                  statBadge: meta.statBadge,
                  tone: meta.tone,
                  icon: matchedNav.icon,
                };
              };

              const spotlight = resolveSpotlight();
              const SpotlightIcon = spotlight.icon;

              return (
                <motion.div
                  key="portal-mode-menu-drawer"
                  role="dialog"
                  aria-modal="true"
                  aria-label="เลือกโหมดการทำงาน"
                  data-testid="portal-mode-menu-drawer"
                  initial={{ opacity: 0, scale: 0.9, y: 32, rotateX: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
                  exit={{ opacity: 0, scale: 0.93, y: 18, rotateX: -2 }}
                  transition={{ type: 'spring', stiffness: 340, damping: 26, mass: 0.85 }}
                  onMouseLeave={() => setHoveredModeId(null)}
                  className="relative z-10 w-[96vw] max-w-[1480px] h-[92dvh] max-h-[94dvh] rounded-[32px] bg-white border border-[#DBEAFE]/80 ring-1 ring-white/80 text-[#0F172A] flex flex-col lg:flex-row overflow-hidden select-none shadow-[0_40px_110px_-24px_rgba(7,30,68,0.45)]"
                >
                  {/* Signature Top Luminous Accent Line */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[3px] bg-gradient-to-r from-[#0EA5E9] via-[#38BDF8] to-[#34D399]"
                  />

                  {/* LEFT PANE — Flagship Deep Clinical Navy Spotlight Stage + Live Clinic Summary + Profile */}
                  <div className="relative lg:w-[340px] xl:w-[375px] shrink-0 flex flex-col justify-between gap-5 overflow-hidden bg-gradient-to-br from-[#071E44] via-[#0C2D67] to-[#0B4A6F] text-white p-5 sm:p-6">
                    {/* Ambient Glowing Clinical Orbs */}
                    <div
                      aria-hidden="true"
                      className="mode-launcher-aurora-a pointer-events-none absolute -top-24 -left-20 h-72 w-72 rounded-full bg-[#38BDF8]/25 blur-3xl"
                    />
                    <div
                      aria-hidden="true"
                      className="mode-launcher-aurora-b pointer-events-none absolute -bottom-24 -right-16 h-72 w-72 rounded-full bg-[#34D399]/22 blur-3xl"
                    />

                    {/* Top Brand Header */}
                    <motion.div
                      initial={{ opacity: 0, y: -12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.05, duration: 0.3 }}
                      className="relative flex items-center justify-between gap-3 pb-4 border-b border-white/12"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="mode-gentle-float flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white p-1.5 ring-2 ring-white/30 shadow-[0_12px_28px_-6px_rgba(14,165,233,0.45)] overflow-hidden">
                          <DrTechCareLogo variant="icon" className="h-full w-full" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xl sm:text-[22px] font-black text-white leading-tight tracking-tight">
                            หมอเทค Dr.Tech.Care
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 border border-emerald-300/35 px-3 py-0.5 text-xs sm:text-sm font-extrabold text-emerald-200">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  cloudHealth.dbConnected ? 'bg-[#34D399] animate-status-halo' : 'bg-rose-400'
                                }`}
                              />
                              {cloudHealth.dbConnected ? locale.sidebar.dbNormal : locale.sidebar.dbOffline}
                            </span>
                            <span className="inline-flex items-center rounded-full bg-sky-400/15 border border-sky-300/35 px-3 py-0.5 text-xs sm:text-sm font-extrabold text-sky-100">
                              {isAdmin ? locale.sidebar.adminRole : locale.sidebar.ptRole}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setModeMenuOpen(false)}
                        aria-label="ปิดเมนู"
                        className="lg:hidden flex h-11 w-11 items-center justify-center rounded-2xl bg-white/12 border border-white/20 text-white hover:bg-white/20 cursor-pointer"
                      >
                        <X className="h-6 w-6" />
                      </button>
                    </motion.div>

                    {/* Center Dynamic Live Mode Spotlight + Clinic Overview Grid */}
                    <div className="relative hidden lg:flex flex-1 min-h-0 overflow-y-auto flex-col justify-center gap-4 py-1 pr-0.5">
                      <AnimatePresence mode="wait">
                        <motion.div
                          key={`spotlight-${spotlight.key}`}
                          initial={{ opacity: 0, y: 14, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -10, scale: 0.97 }}
                          transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                          className="relative rounded-[26px] bg-white/[0.1] backdrop-blur-md border border-white/20 p-5 sm:p-6 shadow-[0_24px_60px_-20px_rgba(2,12,34,0.65)] overflow-hidden"
                        >
                          <div
                            aria-hidden="true"
                            className={`pointer-events-none absolute -top-12 -right-12 h-40 w-40 rounded-full blur-2xl ${
                              spotlight.tone === 'mint' ? 'bg-[#34D399]/25' : 'bg-[#38BDF8]/25'
                            }`}
                          />

                          {/* Glowing Icon + Live State Pill */}
                          <div className="relative flex items-center justify-between gap-3 mb-5">
                            <div className="relative inline-flex items-center justify-center">
                              <span
                                aria-hidden="true"
                                className={`mode-spotlight-ring pointer-events-none absolute inset-0 rounded-[22px] border-2 ${
                                  spotlight.tone === 'mint' ? 'border-[#34D399]/60' : 'border-[#38BDF8]/60'
                                }`}
                              />
                              <motion.div
                                initial={{ rotate: -8, scale: 0.88 }}
                                animate={{ rotate: 0, scale: 1 }}
                                transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                                className={`relative flex h-16 w-16 items-center justify-center rounded-[20px] text-white ${
                                  spotlight.tone === 'mint'
                                    ? 'bg-gradient-to-br from-[#059669] via-[#10B981] to-[#34D399] shadow-[0_14px_30px_-8px_rgba(16,185,129,0.65)]'
                                    : 'bg-gradient-to-br from-[#2563EB] via-[#0EA5E9] to-[#38BDF8] shadow-[0_14px_30px_-8px_rgba(14,165,233,0.65)]'
                                }`}
                              >
                                <SpotlightIcon className="h-8 w-8 drop-shadow-xs" />
                              </motion.div>
                            </div>

                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs sm:text-sm font-extrabold border ${
                                spotlight.tone === 'mint'
                                  ? 'bg-emerald-400/15 text-emerald-200 border-emerald-300/35'
                                  : 'bg-sky-400/15 text-sky-100 border-sky-300/35'
                              }`}
                            >
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  spotlight.tone === 'mint' ? 'bg-[#34D399]' : 'bg-[#38BDF8]'
                                }`}
                              />
                              {hoveredModeId
                                ? lang === 'en'
                                  ? 'Preview'
                                  : 'กำลังชี้ดู'
                                : lang === 'en'
                                  ? 'Active'
                                  : 'โหมดปัจจุบัน'}
                            </span>
                          </div>

                          <div className="relative">
                            <h3 className="text-2xl xl:text-[28px] font-black tracking-tight text-white leading-snug">
                              {spotlight.title}
                            </h3>
                            <p className="mt-2.5 text-sm sm:text-base leading-relaxed font-medium text-sky-100/90">
                              {spotlight.detail}
                            </p>

                            {/* Luminous Live Metric Tile */}
                            <div
                              className={`mt-5 rounded-2xl p-4 border ${
                                spotlight.tone === 'mint'
                                  ? 'bg-emerald-400/12 border-emerald-300/25'
                                  : 'bg-sky-400/12 border-sky-300/25'
                              }`}
                            >
                              <div className="text-xs sm:text-sm font-bold tracking-wide text-sky-200/85">
                                {spotlight.statLabel}
                              </div>
                              <div
                                className={`mt-1 text-2xl font-black tracking-tight ${
                                  spotlight.tone === 'mint' ? 'text-[#6EE7B7]' : 'text-[#7DD3FC]'
                                }`}
                              >
                                {spotlight.statValue}
                              </div>
                            </div>
                          </div>
                        </motion.div>
                      </AnimatePresence>

                      {/* Live Clinic Snapshot 2x2 Summary Grid (Balances Vertical Navy Column) */}
                      <div className="rounded-[24px] bg-white/[0.06] border border-white/14 p-4 space-y-3">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-xs sm:text-sm font-extrabold tracking-wide text-sky-200/90">
                            {lang === 'en' ? 'Clinic Live Summary' : 'ภาพรวมคลินิกแบบเรียลไทม์'}
                          </span>
                          <span className="h-2 w-2 rounded-full bg-[#34D399] animate-pulse" />
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="rounded-2xl bg-white/[0.07] border border-white/10 p-3">
                            <div className="text-xs font-bold text-sky-200/75">บุคลากรคลินิก</div>
                            <div className="mt-1 text-xl font-black text-white">
                              {adminKpiMetrics.activeStaff}
                              <span className="text-sm font-bold text-sky-200/70">/{adminKpiMetrics.totalStaff}</span>
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white/[0.07] border border-white/10 p-3">
                            <div className="text-xs font-bold text-sky-200/75">คนไข้ในระบบ</div>
                            <div className="mt-1 text-xl font-black text-[#6EE7B7]">
                              {adminKpiMetrics.totalPatients} <span className="text-sm font-bold">ราย</span>
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white/[0.07] border border-white/10 p-3">
                            <div className="text-xs font-bold text-sky-200/75">รอบฝึกสะสม</div>
                            <div className="mt-1 text-xl font-black text-[#7DD3FC]">
                              {adminKpiMetrics.totalSessions} <span className="text-sm font-bold">รอบ</span>
                            </div>
                          </div>
                          <div className="rounded-2xl bg-white/[0.07] border border-white/10 p-3">
                            <div className="text-xs font-bold text-sky-200/75">ตู้ Kiosk</div>
                            <div className="mt-1 text-xl font-black text-white">
                              {adminKpiMetrics.onlineKiosks}
                              <span className="text-sm font-bold text-emerald-300">/{adminKpiMetrics.totalKiosks} ออนไลน์</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Bottom Clean Glass Profile & Logout */}
                    <motion.div
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.16, duration: 0.28 }}
                      className="relative space-y-3 pt-4 border-t border-white/12"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('profile');
                          setModeMenuOpen(false);
                        }}
                        className="group w-full flex items-center gap-3.5 rounded-2xl bg-white/10 hover:bg-white/16 border border-white/15 px-4 py-3.5 text-left transition-all cursor-pointer"
                      >
                        <div className="relative shrink-0">
                          <img
                            src={myProfile.avatarUrl}
                            alt={myProfile.fullName}
                            className="h-12 w-12 rounded-xl object-cover border-2 border-sky-300/60 bg-white transition-transform duration-200 group-hover:scale-105"
                          />
                          <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-[#34D399] ring-2 ring-[#0B2C66]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-lg font-black text-white leading-tight truncate">
                            {myProfile.fullName}
                          </div>
                          <div className="mt-0.5 text-sm font-mono font-bold text-sky-200/85 truncate">
                            {myProfile.phone || locale.profile.noPhone}
                          </div>
                        </div>
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/12 text-sky-200 group-hover:bg-[#38BDF8] group-hover:text-[#071E44] transition-colors">
                          <Pencil className="h-4.5 w-4.5" />
                        </span>
                      </button>

                      <motion.button
                        type="button"
                        whileHover={{ y: -1, scale: 1.01 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => {
                          setModeMenuOpen(false);
                          void onLogout();
                        }}
                        title={locale.actions.logout}
                        className="w-full h-12 sm:h-13 px-4 inline-flex items-center justify-center gap-2 rounded-2xl border border-rose-400/40 bg-rose-500/16 hover:bg-rose-500 hover:border-rose-400 text-rose-100 hover:text-white text-base sm:text-lg font-black cursor-pointer transition-colors"
                      >
                        <LogOut className="h-5 w-5 shrink-0" />
                        <span>{locale.actions.logout}</span>
                      </motion.button>
                    </motion.div>
                  </div>

                  {/* RIGHT PANE — Crisp Porcelain Bento Grid + Balanced Quick-Launch Dock */}
                  <div className="min-w-0 min-h-0 flex-1 flex flex-col bg-[#F7FAFE]">
                    {/* Clean Editorial Header */}
                    <motion.div
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.06, duration: 0.28 }}
                      className="shrink-0 bg-white px-6 sm:px-7 pt-5 pb-4 flex items-center justify-between gap-4 border-b border-[#E5EFF9]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-[#071E44] leading-tight">
                            {lang === 'en'
                              ? 'Select Workspace Mode'
                              : lang === 'cn'
                                ? '选择工作模式'
                                : 'เลือกโหมดการทำงาน'}
                          </h2>
                          <span className="hidden sm:inline-flex items-center rounded-full bg-[#EFF6FF] border border-[#BFDBFE] px-3 py-0.5 text-sm font-extrabold text-[#1D4ED8]">
                            1 – {navItems.length}
                          </span>
                        </div>
                        <p className="mt-1 text-sm sm:text-base font-medium text-[#64748B]">
                          {lang === 'en'
                            ? 'Click any mode or press keys 1-8 to switch instantly'
                            : 'คลิกเลือกโหมดที่ต้องการ หรือกดเลข 1-8 บนคีย์บอร์ดเพื่อสลับหน้าทันที'}
                        </p>
                      </div>
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.06, rotate: 90 }}
                        whileTap={{ scale: 0.92 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                        onClick={() => setModeMenuOpen(false)}
                        aria-label="ปิดเมนู"
                        title="ปิดเมนู (ESC)"
                        className="hidden lg:flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[#DCE8F5] bg-[#F8FBFF] text-[#475569] hover:bg-[#071E44] hover:border-[#071E44] hover:text-white shadow-2xs cursor-pointer shrink-0 transition-colors"
                      >
                        <X className="h-6 w-6" />
                      </motion.button>
                    </motion.div>

                    {/* Balanced 2-Column Bento Cards + Symmetrical 3-Column Quick Dock */}
                    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 sm:px-7 py-5 sm:py-6 flex flex-col gap-5">
                      {/* 8 Balanced Clinical Bento Cards — 3 Evenly Distributed Zones (Header / Body / Footer) */}
                      <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-2 auto-rows-fr gap-4 sm:gap-5">
                        {navItems.map((item, idx) => {
                          const Icon = item.icon;
                          const isActive = activeTab === item.id;
                          const isUrgentAlert = item.id === 'security' && openStaffCalls.length > 0;
                          const meta = describeMode(item.id);
                          const cleanTitle = item.label.replace(/^\d+\.\s*/, '');
                          const isHovered = hoveredModeId === item.id;

                          return (
                            <motion.button
                              key={item.id}
                              type="button"
                              initial={{ opacity: 0, y: 16, scale: 0.96 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              transition={{
                                delay: 0.04 + idx * 0.032,
                                type: 'spring',
                                stiffness: 380,
                                damping: 26,
                              }}
                              whileHover={{ y: -3, scale: 1.01 }}
                              whileTap={{ scale: 0.985 }}
                              onMouseEnter={() => setHoveredModeId(item.id)}
                              onFocus={() => setHoveredModeId(item.id)}
                              onClick={() => {
                                selectPortalTab(item.id);
                                setModeMenuOpen(false);
                              }}
                              className={`group relative h-full min-h-[168px] rounded-[24px] p-5 sm:p-6 text-left flex flex-col justify-between gap-3.5 transition-all duration-200 cursor-pointer overflow-hidden ${
                                isUrgentAlert
                                  ? 'border-2 border-rose-300 bg-gradient-to-br from-rose-50 to-white shadow-[0_10px_24px_-12px_rgba(244,63,94,0.3)]'
                                  : isActive
                                    ? 'border-2 border-[#38BDF8]/80 bg-gradient-to-br from-[#0B2A6B] via-[#1D4ED8] to-[#0284C7] text-white shadow-[0_18px_38px_-14px_rgba(29,78,216,0.58)]'
                                    : 'border border-[#E2ECF7] bg-white hover:border-[#93C5FD] shadow-[0_4px_16px_-10px_rgba(15,23,42,0.1)] hover:shadow-[0_16px_32px_-14px_rgba(37,99,235,0.22)]'
                              }`}
                            >
                              {/* Silky Sliding Hover Aura */}
                              {isHovered && !isActive && !isUrgentAlert && (
                                <motion.span
                                  layoutId="portal-mode-hover-aura"
                                  aria-hidden="true"
                                  transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                                  className={`pointer-events-none absolute inset-0 rounded-[23px] ${
                                    meta.tone === 'mint'
                                      ? 'bg-gradient-to-br from-[#ECFDF5]/85 via-white/30 to-[#D1FAE5]/40'
                                      : 'bg-gradient-to-br from-[#EFF6FF]/85 via-white/30 to-[#DBEAFE]/40'
                                  }`}
                                />
                              )}

                              {/* Subtle Glossy Sheen Sweep */}
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 ${
                                  isActive
                                    ? 'mode-active-shimmer bg-gradient-to-r from-transparent via-white/25 to-transparent'
                                    : 'mode-card-sheen bg-gradient-to-r from-transparent via-white/80 to-transparent'
                                }`}
                              />

                              {/* Zone 1: Icon + Status Pill + Keycap */}
                              <div className="relative flex items-center justify-between gap-3 w-full">
                                <div
                                  className={`flex h-14 w-14 sm:h-15 sm:w-15 shrink-0 items-center justify-center rounded-2xl transition-all duration-300 group-hover:scale-108 group-hover:-rotate-4 ${
                                    isUrgentAlert
                                      ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-md'
                                      : isActive
                                        ? 'bg-white/18 border border-white/30 text-white backdrop-blur-xs'
                                        : meta.tone === 'mint'
                                          ? 'bg-gradient-to-br from-[#059669] via-[#10B981] to-[#34D399] text-white shadow-[0_8px_18px_-6px_rgba(16,185,129,0.5)]'
                                          : 'bg-gradient-to-br from-[#1D4ED8] via-[#2563EB] to-[#38BDF8] text-white shadow-[0_8px_18px_-6px_rgba(37,99,235,0.48)]'
                                  }`}
                                >
                                  <Icon className="h-7 w-7 sm:h-8 sm:w-8" />
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {isActive ? (
                                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/18 border border-white/30 px-3.5 py-1 text-sm sm:text-base font-extrabold text-white whitespace-nowrap">
                                      <CheckCircle2 className="h-4 w-4 sm:h-5 sm:w-5 text-[#6EE7B7]" />
                                      <span>{lang === 'en' ? 'Active' : 'ใช้งานอยู่'}</span>
                                    </span>
                                  ) : (
                                    meta.statBadge && (
                                      <span
                                        className={`inline-flex items-center rounded-full px-3.5 py-1 text-sm sm:text-base font-extrabold whitespace-nowrap ${
                                          isUrgentAlert
                                            ? 'bg-rose-500 text-white'
                                            : meta.tone === 'mint'
                                              ? 'bg-[#ECFDF5] text-[#047857] border border-[#B7F2D9]'
                                              : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#C8DFFA]'
                                        }`}
                                      >
                                        {meta.statBadge}
                                      </span>
                                    )
                                  )}
                                  <span
                                    aria-hidden="true"
                                    className={`hidden sm:inline-flex h-8 min-w-[32px] shrink-0 items-center justify-center rounded-xl px-2 font-mono text-sm font-black ${
                                      isActive
                                        ? 'bg-white/16 text-sky-100 border border-white/25'
                                        : 'bg-[#F1F5F9] text-[#64748B] border border-[#E2E8F0] group-hover:border-[#BFDBFE] group-hover:text-[#2563EB]'
                                    }`}
                                  >
                                    {idx + 1}
                                  </span>
                                </div>
                              </div>

                              {/* Zone 2: Centered Title + Subtitle + Clinical Detail (Eliminates Empty White Gap!) */}
                              <div className="relative w-full my-auto py-1 space-y-1.5">
                                <div
                                  className={`text-2xl sm:text-[26px] font-black leading-tight tracking-tight transition-colors ${
                                    isUrgentAlert
                                      ? 'text-rose-800'
                                      : isActive
                                        ? 'text-white'
                                        : meta.tone === 'mint'
                                          ? 'text-[#071E44] group-hover:text-[#047857]'
                                          : 'text-[#071E44] group-hover:text-[#1D4ED8]'
                                  }`}
                                >
                                  {cleanTitle}
                                </div>
                                <div
                                  className={`text-sm sm:text-base font-bold leading-snug ${
                                    isActive ? 'text-sky-100' : meta.tone === 'mint' ? 'text-[#059669]' : 'text-[#2563EB]'
                                  }`}
                                >
                                  {meta.subtitle}
                                </div>
                                <p
                                  className={`text-sm sm:text-[15px] leading-relaxed line-clamp-2 ${
                                    isActive ? 'text-sky-100/85' : 'text-[#64748B]'
                                  }`}
                                >
                                  {meta.detail}
                                </p>
                              </div>

                              {/* Zone 3: Balanced Metric Footer + Action Arrow */}
                              <div
                                className={`relative w-full pt-3 border-t flex items-center justify-between gap-2 ${
                                  isActive ? 'border-white/20' : 'border-slate-100'
                                }`}
                              >
                                <span
                                  className={`text-sm sm:text-base font-extrabold truncate ${
                                    isActive ? 'text-[#6EE7B7]' : 'text-[#334155]'
                                  }`}
                                >
                                  {meta.statValue}
                                </span>
                                <span
                                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all duration-200 group-hover:translate-x-0.5 ${
                                    isActive
                                      ? 'bg-white/20 text-white'
                                      : meta.tone === 'mint'
                                        ? 'bg-[#ECFDF5] text-[#059669] group-hover:bg-[#10B981] group-hover:text-white'
                                        : 'bg-[#EFF6FF] text-[#2563EB] group-hover:bg-[#2563EB] group-hover:text-white'
                                  }`}
                                >
                                  <ChevronRight className="h-5 w-5" />
                                </span>
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>

                      {/* Balanced Quick-Launch Dock — Symmetrical Vertical-Header Tiles (Zero Cramped Wrapping!) */}
                      <motion.div
                        initial={{ opacity: 0, y: 16 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.24, duration: 0.3 }}
                        className="shrink-0 rounded-[24px] border border-[#DDEAF7] bg-white p-5 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.12)]"
                      >
                        <div className="px-1 pb-4 flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2.5 text-lg sm:text-xl font-black text-[#071E44]">
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#059669]">
                              <Zap className="h-5 w-5" />
                            </span>
                            {lang === 'en' ? 'Quick Launch & Kiosk' : lang === 'cn' ? '快捷测试与终端' : 'โหมดทดสอบ & ตู้ Kiosk'}
                          </span>
                          <span className="text-sm sm:text-base font-semibold text-[#64748B]">
                            {lang === 'en' ? 'Instant camera & terminal switch' : 'เปิดกล้องหรือสลับหน้าตู้ได้ทันที'}
                          </span>
                        </div>

                        <div className={`grid grid-cols-1 gap-4 ${onReturnToKiosk ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                          <motion.button
                            type="button"
                            whileHover={{ y: -2, scale: 1.01 }}
                            whileTap={{ scale: 0.985 }}
                            onMouseEnter={() => setHoveredModeId('action-pose')}
                            onClick={() => {
                              setModeMenuOpen(false);
                              handleLaunchPoseTest();
                            }}
                            data-testid="sidebar-pose-test-btn"
                            className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0B2A6B] via-[#1D4ED8] to-[#0284C7] p-5 text-left text-white shadow-[0_14px_30px_-12px_rgba(29,78,216,0.55)] flex flex-col justify-between gap-4 cursor-pointer"
                          >
                            <span
                              aria-hidden="true"
                              className="mode-card-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                            />
                            <div className="relative flex items-center justify-between gap-3 w-full">
                              <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-white/16 border border-white/25 transition-transform duration-200 group-hover:scale-110">
                                <Activity className="h-7 w-7 text-[#6EE7B7]" />
                              </div>
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-transform duration-200 group-hover:translate-x-1">
                                <ChevronRight className="h-5 w-5" />
                              </span>
                            </div>
                            <div className="relative min-w-0">
                              <div className="text-lg sm:text-xl font-black leading-snug">
                                ทดลองท่ากายภาพ (15 ท่า)
                              </div>
                              <div className="mt-1 text-sm sm:text-base font-medium text-sky-100/90 leading-snug">
                                เปิดกล้อง AI ตรวจจับสด
                              </div>
                            </div>
                          </motion.button>

                          <motion.button
                            type="button"
                            whileHover={{ y: -2, scale: 1.01 }}
                            whileTap={{ scale: 0.985 }}
                            onMouseEnter={() => setHoveredModeId('action-cards')}
                            onClick={() => {
                              setModeMenuOpen(false);
                              setActiveCardGameModpack(null);
                              setCardGameModalOpen(true);
                            }}
                            className="group relative overflow-hidden rounded-2xl border-2 border-[#A7F3D0] bg-gradient-to-br from-[#ECFDF5] via-[#F0FDF9] to-[#D1FAE5]/75 hover:border-[#10B981] p-5 text-left flex flex-col justify-between gap-4 cursor-pointer transition-shadow hover:shadow-[0_12px_24px_-12px_rgba(16,185,129,0.35)]"
                          >
                            <span
                              aria-hidden="true"
                              className="mode-card-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-gradient-to-r from-transparent via-white/75 to-transparent"
                            />
                            <div className="relative flex items-center justify-between gap-3 w-full">
                              <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#059669] to-[#34D399] text-white shadow-sm transition-transform duration-200 group-hover:scale-110">
                                <Gamepad2 className="h-7 w-7" />
                              </div>
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-[#059669] transition-transform duration-200 group-hover:translate-x-1">
                                <ChevronRight className="h-5 w-5" />
                              </span>
                            </div>
                            <div className="relative min-w-0">
                              <div className="text-lg sm:text-xl font-black text-[#065F46] leading-snug">
                                {locale.actions.cardGame}
                              </div>
                              <div className="mt-1 text-sm sm:text-base font-semibold text-[#047857]/85 leading-snug">
                                มินิเกมฝึกสมองภาพจริง
                              </div>
                            </div>
                          </motion.button>

                          {onReturnToKiosk && (
                            <motion.button
                              type="button"
                              whileHover={{ y: -2, scale: 1.01 }}
                              whileTap={{ scale: 0.985 }}
                              onMouseEnter={() => setHoveredModeId('action-kiosk')}
                              onClick={() => {
                                setModeMenuOpen(false);
                                onReturnToKiosk();
                              }}
                              className="group relative overflow-hidden rounded-2xl border-2 border-[#BFDBFE] bg-gradient-to-br from-[#EFF6FF] via-white to-[#DBEAFE]/65 hover:border-[#2563EB] p-5 text-left flex flex-col justify-between gap-4 cursor-pointer transition-shadow hover:shadow-[0_12px_24px_-12px_rgba(37,99,235,0.3)]"
                            >
                              <span
                                aria-hidden="true"
                                className="mode-card-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-gradient-to-r from-transparent via-white/80 to-transparent"
                              />
                              <div className="relative flex items-center justify-between gap-3 w-full">
                                <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1D4ED8] to-[#38BDF8] text-white shadow-sm transition-transform duration-200 group-hover:scale-110">
                                  <Monitor className="h-7 w-7" />
                                </div>
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-500/12 text-[#2563EB] transition-transform duration-200 group-hover:translate-x-1">
                                  <ChevronRight className="h-5 w-5" />
                                </span>
                              </div>
                              <div className="relative min-w-0">
                                <div className="text-lg sm:text-xl font-black text-[#071E44] leading-snug">
                                  {locale.actions.kioskBtn}
                                </div>
                                <div className="mt-1 text-sm sm:text-base font-semibold text-[#1D4ED8]/80 leading-snug">
                                  สลับกลับไปหน้าตู้คนไข้
                                </div>
                              </div>
                            </motion.button>
                          )}
                        </div>
                      </motion.div>
                    </div>
                  </div>
                </motion.div>
              );
            })()}
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area (Full Width!) */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Top White Header — Refined Clinical Minimal Style for Exercises & Modpacks Tab */}
        {activeTab === 'exercises' ? (
          <header className="azure-glass-nav shrink-0 border-x-0 border-t-0 rounded-none px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <motion.button
                type="button"
                data-testid="portal-menu-drawer-btn"
                whileHover={{ y: -1, scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setModeMenuOpen(true)}
                aria-label={lang === 'en' ? 'Open all modes menu' : lang === 'cn' ? '打开全部模式菜单' : 'เปิดเมนูเลือกทุกโหมด'}
                className="relative h-9 px-3 inline-flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-gradient-to-r from-[#EFF6FF] to-[#ECFDF5] hover:from-[#DBEAFE] hover:to-[#D1FAE5] text-[#1D4ED8] text-xs font-extrabold shadow-2xs transition-colors cursor-pointer shrink-0"
              >
                <Menu className="h-4 w-4 text-[#2563EB] shrink-0" />
                <span>{lang === 'en' ? 'All Modes' : lang === 'cn' ? '其他菜单' : 'เมนูอื่นๆ'}</span>
                {openStaffCalls.length > 0 && (
                  <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-black text-white">
                    {openStaffCalls.length}
                  </span>
                )}
              </motion.button>
              <DrTechCareLogo variant="icon" className="w-9 h-9 drop-shadow-xs" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg font-black text-[#1E3A8A] leading-tight truncate">
                    {lang === 'en'
                      ? 'Rehab Exercises & Minigames'
                      : lang === 'cn'
                        ? '康复动作与小游戏'
                        : 'ท่ากายภาพ & มินิเกม'}
                  </h1>
                  <span className="hidden sm:inline-flex items-center rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#047857] shrink-0">
                    Dr.Tech.Care
                  </span>
                </div>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  {lang === 'en'
                    ? 'Manage clinical rehab exercise library, cognitive minigame decks, and AI camera pose tests'
                    : lang === 'cn'
                      ? '管理康复训练动作库、益智小游戏题库及 AI 摄像头姿态检测测试'
                      : 'จัดการคลังท่ากายภาพบำบัด ชุดแบบฝึกมินิเกม และทดสอบตรวจจับท่าทางผ่านกล้อง AI'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Group 1: Rust Auto + Cloud Online */}
              <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50/80 px-2.5 h-8 shrink-0">
                <RustTurboBadge compact className="hidden md:inline-flex !border-0 !bg-transparent !px-0 !py-0 !shadow-none" />
                <span className="hidden md:inline-block h-3.5 w-px bg-sky-200" />
                <button
                  type="button"
                  onClick={() => void pingCloudHealth(true)}
                  title={
                    cloudHealth.latencyMs !== undefined
                      ? `API Latency: ${cloudHealth.latencyMs}ms`
                      : 'Cloud Health'
                  }
                  className={`inline-flex items-center gap-1.5 font-bold cursor-pointer transition ${
                    cloudHealth.online ? 'text-[#0F4C81] hover:text-[#0284C7]' : 'text-rose-700'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      cloudHealth.online ? 'bg-[#0EA5E9] animate-status-halo' : 'bg-rose-500'
                    }`}
                  />
                  <span>{cloudHealth.online ? locale.actions.cloudConnected : locale.actions.cloudOffline}</span>
                </button>
              </div>

              {/* Group 2: Segmented Quick Tools (Face | Check-in | Test Pose | Kiosk) */}
              <div className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50/75 p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setWelcomeFaceModalOpen(true)}
                  className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[#0F4C81] hover:bg-white font-bold transition cursor-pointer whitespace-nowrap"
                >
                  <ScanFace className="h-3.5 w-3.5 text-[#0284C7] shrink-0" />
                  <span>{locale.actions.welcomeScan}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuickCheckinModalOpen(true)}
                  className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[#0F4C81] hover:bg-white font-bold transition cursor-pointer whitespace-nowrap"
                >
                  <Zap className="h-3.5 w-3.5 text-[#0EA5E9] shrink-0" />
                  <span>{locale.actions.quickCheckin}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLaunchPoseTest()}
                  data-testid="header-pose-test-btn"
                  className="btn-azure-primary h-7 px-3 inline-flex items-center gap-1.5 rounded-full font-extrabold text-white cursor-pointer whitespace-nowrap"
                >
                  <Activity className="h-3.5 w-3.5 shrink-0" />
                  <span>ทดลองท่ากายภาพ</span>
                </button>
                {onReturnToKiosk && (
                  <button
                    type="button"
                    onClick={onReturnToKiosk}
                    className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[#0F4C81] hover:bg-white font-bold transition cursor-pointer whitespace-nowrap"
                  >
                    <Monitor className="h-3.5 w-3.5 text-[#0284C7] shrink-0" />
                    <span>{locale.actions.kioskBtn}</span>
                  </button>
                )}
              </div>

              {/* Group 3: Compact Language Toggle */}
              <div className="flex items-center rounded-full border border-sky-200 bg-sky-50/80 p-0.5 font-bold shrink-0">
                {(['cn', 'th', 'en'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`px-2 h-7 inline-flex items-center justify-center whitespace-nowrap rounded-full text-[11px] transition cursor-pointer ${
                      lang === code
                        ? 'bg-[#0F4C81] text-white shadow-xs font-extrabold'
                        : 'text-[#0F4C81]/75 hover:text-[#0B2545]'
                    }`}
                  >
                    {code === 'cn' ? 'CN' : code === 'th' ? 'TH' : 'EN'}
                  </button>
                ))}
              </div>
            </div>
          </header>
        ) : (
          <header className="mx-3.5 mt-3 shrink-0 flex flex-wrap items-center justify-between gap-3">
            <motion.button
              type="button"
              data-testid="portal-menu-drawer-btn"
              whileHover={{ y: -1, scale: 1.015 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setModeMenuOpen(true)}
              aria-label={lang === 'en' ? 'Open all modes menu' : lang === 'cn' ? '打开全部模式菜单' : 'เปิดเมนูเลือกทุกโหมด'}
              className="group relative h-12 px-5 inline-flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#0B2A6B] via-[#1D4ED8] to-[#0284C7] hover:from-[#071E44] hover:via-[#1E40AF] hover:to-[#0369A1] text-white text-base sm:text-lg font-black shadow-[0_10px_24px_-10px_rgba(29,78,216,0.55)] transition-all cursor-pointer shrink-0"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 border border-white/20 text-[#6EE7B7]">
                <Menu className="h-5 w-5" />
              </span>
              <span>{lang === 'en' ? 'All Modes' : lang === 'cn' ? '全部菜单' : 'เมนูอื่นๆ'}</span>
              {openStaffCalls.length > 0 && (
                <span className="flex h-6 min-w-[24px] items-center justify-center rounded-full bg-rose-500 border border-white/60 px-1.5 text-xs font-black text-white">
                  {openStaffCalls.length}
                </span>
              )}
              <ChevronRight className="h-4.5 w-4.5 text-sky-200 transition-transform duration-200 group-hover:translate-x-0.5" />
            </motion.button>

            <div className="flex items-center gap-2.5">
              {activeTab === 'profile' && (
                <div className="flex flex-wrap items-center gap-2.5 text-base">
                  <button
                    type="button"
                    onClick={() => setWelcomeFaceModalOpen(true)}
                    className="btn-azure-soft whitespace-nowrap h-12 inline-flex items-center justify-center gap-2 rounded-2xl px-5 font-extrabold cursor-pointer shrink-0"
                  >
                    <ScanFace className="h-5 w-5 text-[#0F4C81] shrink-0" />
                    <span>{locale.actions.welcomeScan}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQuickCheckinModalOpen(true)}
                    className="btn-azure-white whitespace-nowrap h-12 inline-flex items-center justify-center gap-2 rounded-2xl px-5 font-extrabold cursor-pointer shrink-0"
                  >
                    <Zap className="h-5 w-5 text-[#0284C7] shrink-0" />
                    <span>{locale.actions.quickCheckin}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => selectPortalTab('profile')}
                className="group h-12 pl-2 pr-4 inline-flex items-center gap-2.5 rounded-2xl border border-[#DCE8F5] bg-white hover:border-[#93C5FD] shadow-xs transition-all cursor-pointer shrink-0"
              >
                <div className="relative">
                  <img
                    src={myProfile.avatarUrl}
                    alt={myProfile.fullName}
                    className="h-8 w-8 rounded-xl object-cover border border-[#BFDBFE]"
                  />
                  <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#10B981] ring-2 ring-white" />
                </div>
                <div className="text-left leading-tight">
                  <div className="text-sm font-black text-[#071E44] max-w-[140px] truncate">{myProfile.fullName}</div>
                  <div className="text-[11px] font-bold text-[#2563EB]">{isAdmin ? locale.sidebar.adminRole : locale.sidebar.ptRole}</div>
                </div>
              </button>
            </div>
          </header>
        )}

        {/* Single-Screen Workspace Body */}
        <main
          className={`flex-1 min-w-0 min-h-0 overflow-x-hidden overflow-y-auto flex flex-col gap-3 ${
            activeTab === 'exercises'
              ? 'bg-gradient-to-br from-white via-[#F0F9FF] to-[#E6F4FA] p-4 sm:p-6'
              : 'px-3.5 pb-4 pt-3'
          }`}
        >
          {activeTab !== 'exercises' && activeTab !== 'profile' && (
            <AdminCommandDeck
              activeTab={activeTab}
              onSelectTab={(tab) => selectPortalTab(tab)}
              staffName={myProfile.fullName}
              roleLabel={isAdmin ? locale.sidebar.adminRole : locale.sidebar.ptRole}
              lang={lang}
              cloudOnline={cloudHealth.online}
              latencyMs={cloudHealth.latencyMs}
              onPingCloud={() => void pingCloudHealth(true)}
              metrics={{
                activeStaff: adminKpiMetrics.activeStaff,
                totalStaff: adminKpiMetrics.totalStaff,
                activePts: adminKpiMetrics.activePts,
                totalPatients: adminKpiMetrics.totalPatients,
                faceVerified: adminKpiMetrics.faceVerified,
                scheduledCount: scheduledBadgeCount,
                totalSessions: adminKpiMetrics.totalSessions,
                openStaffCalls: openStaffCalls.length,
                onlineKiosks: adminKpiMetrics.onlineKiosks,
                totalKiosks: adminKpiMetrics.totalKiosks,
              }}
              actions={{
                onWelcomeScan: () => setWelcomeFaceModalOpen(true),
                onQuickCheckin: () => setQuickCheckinModalOpen(true),
                onLaunchPoseTest: () => handleLaunchPoseTest(),
                welcomeScanLabel: locale.actions.welcomeScan,
                quickCheckinLabel: locale.actions.quickCheckin,
                poseTestLabel: 'ทดลองท่ากายภาพ (15 ท่า)',
              }}
            />
          )}

          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: tabDirection * 24, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 340, damping: 28, mass: 0.72 }}
            className="flex-1 min-h-0 flex flex-col"
          >
            {/* TAB 1: STAFF MANAGEMENT */}
            {activeTab === 'staff' && (
              <div className="space-y-2.5 flex-1 min-h-0 flex flex-col">
                <div className="admin-bento-card rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3">
                  {/* Row 1: Large Search Input + Refresh + Prominent Add Staff Button */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[240px]">
                      <Search className="h-5 w-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={staffSearch}
                        onChange={(e) => setStaffSearch(e.target.value)}
                        placeholder={locale.staff.searchPlaceholder}
                        className="w-full h-12 sm:h-13 rounded-2xl border-2 border-slate-200 bg-slate-50/70 pl-11 pr-11 text-base sm:text-lg font-semibold text-slate-800 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-100 focus:outline-none transition-colors"
                      />
                      {staffSearch && (
                        <button
                          type="button"
                          onClick={() => setStaffSearch('')}
                          aria-label="ล้างคำค้นหา"
                          className="absolute right-3 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full bg-slate-200/90 text-slate-600 hover:bg-slate-300 cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void refreshAll()}
                      className="flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-2xl border-2 border-slate-200 bg-white text-slate-600 hover:bg-sky-50 hover:border-sky-300 cursor-pointer shrink-0 transition-colors"
                      title={locale.staff.refreshTitle}
                    >
                      <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
                    </button>

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setAddStaffModalOpen(true)}
                        className="btn-azure-primary whitespace-nowrap h-12 sm:h-13 px-6 inline-flex items-center justify-center gap-2 shrink-0 rounded-2xl text-base sm:text-lg font-black text-white cursor-pointer shadow-sm"
                      >
                        <Plus className="h-5 w-5 shrink-0" />
                        <span>{locale.staff.addBtn.replace(/^\+\s*/, '')}</span>
                      </button>
                    )}
                  </div>

                  {/* Row 2: Large Easy-to-Tap Role Filter + Status Filter + View Switcher */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {/* Animated Spring Role Filter Pills with Live Counts */}
                      <div
                        role="group"
                        aria-label={locale.staff.allRoles}
                        className="inline-flex flex-wrap items-center rounded-2xl border border-slate-200 bg-slate-100/90 p-1 gap-1 text-sm sm:text-base font-bold"
                      >
                        {(
                          [
                            ...(isAdmin ? [{ id: 'super_admin', label: locale.staff.roleAdmin }] : []),
                            { id: 'pt', label: locale.staff.rolePt },
                            { id: 'patient', label: locale.staff.rolePatient },
                          ] as Array<{ id: UserRole; label: string }>
                        ).map((opt) => {
                          const activeOpt = staffRoleFilter === opt.id;
                          const roleCount = roleCounts[opt.id] ?? 0;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setStaffRoleFilter((prev) => (prev === opt.id ? 'all' : opt.id))}
                              className={`relative h-11 px-4 inline-flex items-center gap-2 rounded-xl whitespace-nowrap transition-colors cursor-pointer ${
                                activeOpt ? 'text-white font-black' : 'text-slate-700 hover:text-[#071E44]'
                              }`}
                            >
                              {activeOpt && (
                                <motion.span
                                  layoutId="staff-role-filter-pill"
                                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                                  className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] shadow-sm"
                                />
                              )}
                              <span className="relative z-10">{opt.label}</span>
                              <span
                                className={`relative z-10 rounded-full px-2 py-0.5 text-xs sm:text-sm font-black ${
                                  activeOpt ? 'bg-white/22 text-white' : 'bg-white text-slate-700'
                                }`}
                              >
                                {roleCount}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Animated Spring Status Filter Pills */}
                      <div
                        role="group"
                        aria-label={locale.staff.allStatus}
                        className="inline-flex items-center rounded-2xl border border-slate-200 bg-slate-100/90 p-1 gap-1 text-sm sm:text-base font-bold shrink-0"
                      >
                        {(
                          [
                            { id: 'all', label: locale.staff.allStatus },
                            { id: 'active', label: locale.staff.statusBadgeActive },
                            { id: 'inactive', label: locale.staff.statusBadgeSuspended },
                          ] as const
                        ).map((opt) => {
                          const activeOpt = staffStatusFilter === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setStaffStatusFilter(opt.id)}
                              className={`relative h-11 px-4 inline-flex items-center rounded-xl whitespace-nowrap transition-colors cursor-pointer ${
                                activeOpt ? 'text-white font-black' : 'text-slate-700 hover:text-[#071E44]'
                              }`}
                            >
                              {activeOpt && (
                                <motion.span
                                  layoutId="staff-status-filter-pill"
                                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                                  className={`pointer-events-none absolute inset-0 rounded-xl shadow-sm ${
                                    opt.id === 'inactive'
                                      ? 'bg-gradient-to-r from-rose-600 to-rose-500'
                                      : 'bg-gradient-to-r from-[#059669] to-[#10B981]'
                                  }`}
                                />
                              )}
                              <span className="relative z-10">{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <AnimatePresence mode="wait">
                {staffViewMode === 'cards' ? (
                  <motion.div
                    key="staff-cards-view"
                    initial={{ opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.985 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    className="flex-1 min-h-[260px] overflow-y-auto px-0.5 pt-1 pb-6"
                  >
                    {filteredStaff.length === 0 ? (
                      <div className="admin-bento-card rounded-2xl p-12 text-center text-base font-bold text-slate-400">
                        {locale.staff.emptyStaff}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3.5">
                        <div className="flex items-center justify-between px-1 text-sm font-bold text-slate-500">
                          <span>
                            {lang === 'en'
                              ? `Showing ${filteredStaff.length} accounts`
                              : lang === 'cn'
                                ? `共显示 ${filteredStaff.length} 个账号`
                                : `รายชื่อทั้งหมด ${filteredStaff.length} บัญชี`}
                          </span>
                        </div>

                        {filteredStaff.map((u, rowIdx) => {
                          const ptLicense = u.licenseNo || profileOverrides[u.id]?.licenseNo;
                          const displayInitial = extractDisplayInitial(u.fullName);
                          const accentBarClass = !u.active
                            ? 'from-rose-500 to-rose-400'
                            : u.role === 'super_admin'
                              ? 'from-[#0B2A6B] via-[#1D4ED8] to-[#38BDF8]'
                              : u.role === 'pt'
                                ? 'from-[#059669] via-[#10B981] to-[#34D399]'
                                : 'from-[#0284C7] via-[#0EA5E9] to-[#7DD3FC]';
                          const avatarGradientClass = !u.active
                            ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-rose-500/25'
                            : u.role === 'super_admin'
                              ? 'bg-gradient-to-br from-[#0B2A6B] via-[#1D4ED8] to-[#0EA5E9] text-white shadow-blue-600/30'
                              : u.role === 'pt'
                                ? 'bg-gradient-to-br from-[#059669] via-[#10B981] to-[#34D399] text-white shadow-emerald-500/30'
                                : 'bg-gradient-to-br from-[#E0F2FE] via-[#DBEAFE] to-[#CCFBF1] text-[#0B2A6B] border border-[#BFDBFE]';
                          return (
                            <motion.div
                              key={u.id}
                              layout
                              style={{ ['--row-idx' as string]: rowIdx }}
                              whileHover={{ y: -2 }}
                              whileTap={{ scale: 0.995 }}
                              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                              onClick={() => setInspectedStaffUser(u)}
                              className="group admin-row-cascade relative overflow-hidden rounded-[24px] border border-[#DCE8F5] bg-white pl-6 pr-5 py-4 sm:pl-7 sm:pr-6 sm:py-5 shadow-[0_6px_22px_-12px_rgba(15,23,42,0.1)] hover:border-[#60A5FA] hover:shadow-[0_16px_36px_-16px_rgba(37,99,235,0.22)] transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer"
                            >
                              {/* Color-Coded Left Role/Status Accent Bar */}
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute inset-y-3 left-0 w-1.5 rounded-r-full bg-gradient-to-b ${accentBarClass}`}
                              />

                              {/* Left: Rich Gradient Avatar + Huge Name + Structured Metadata */}
                              <div className="flex items-center gap-4 min-w-0 flex-1">
                                <div
                                  className={`relative flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-2xl text-xl sm:text-2xl font-black shadow-md transition-transform duration-200 group-hover:scale-105 ${avatarGradientClass}`}
                                >
                                  {displayInitial}
                                  <span
                                    className={`absolute -bottom-1 -right-1 h-4 w-4 rounded-full border-2 border-white shadow-xs ${
                                      u.active ? 'bg-[#10B981]' : 'bg-rose-500'
                                    }`}
                                  />
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <span className="text-xl sm:text-2xl font-black text-[#071E44] group-hover:text-[#1D4ED8] transition-colors leading-snug">
                                      {u.fullName}
                                    </span>
                                    {u.role === 'super_admin' && (
                                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-sm font-extrabold text-[#1D4ED8]">
                                        <Shield className="h-4 w-4 shrink-0 text-[#2563EB]" /> {locale.staff.roleAdmin}
                                      </span>
                                    )}
                                    {u.role === 'pt' && (
                                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-sm font-extrabold text-[#047857]">
                                        <UserCheck className="h-4 w-4 shrink-0" /> {locale.staff.rolePt}
                                      </span>
                                    )}
                                    {u.role === 'patient' && (
                                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#DBEAFE] bg-[#F8FBFF] px-3 py-1 text-sm font-extrabold text-[#1E40AF]">
                                        <Users className="h-4 w-4 shrink-0" /> {locale.staff.rolePatient}
                                      </span>
                                    )}
                                    <span
                                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-sm font-extrabold shrink-0 ${
                                        u.active
                                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                          : 'border-rose-200 bg-rose-50 text-rose-700'
                                      }`}
                                    >
                                      <span
                                        className={`h-2 w-2 rounded-full shrink-0 ${u.active ? 'bg-[#10B981]' : 'bg-rose-500'}`}
                                      />
                                      {u.active ? locale.staff.statusBadgeActive : locale.staff.statusBadgeSuspended}
                                    </span>
                                  </div>

                                  <div className="mt-2 flex flex-wrap items-center gap-2.5 text-base sm:text-[17px]">
                                    <span className="inline-flex items-center rounded-lg bg-[#F0F7FF] border border-[#DBEAFE] px-2.5 py-0.5 font-mono font-extrabold text-[#1D4ED8]">
                                      @{u.username.replace(/^@+/, '')}
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 font-bold text-[#475569]">
                                      <Phone className="h-4 w-4 text-slate-400 shrink-0" />
                                      <span>{u.phone || '08X-XXX-XXXX'}</span>
                                    </span>
                                    {u.role === 'pt' && ptLicense && (
                                      <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-sm font-bold text-amber-900">
                                        {ptLicense}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Right: Crisp Tactile Action Buttons */}
                              <div
                                className="flex flex-wrap items-center justify-end gap-2 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-[#EFF6FF]"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => setInspectedStaffUser(u)}
                                  title="ดูรายละเอียด"
                                  className="h-11 px-4 inline-flex items-center justify-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#1D4ED8] hover:border-[#1D4ED8] text-sm sm:text-base font-extrabold text-[#1D4ED8] hover:text-white cursor-pointer transition-all shadow-2xs"
                                >
                                  <Eye className="h-4.5 w-4.5 shrink-0" />
                                  <span>ดูประวัติ</span>
                                </button>
                                {isAdmin && u.role !== 'patient' && (
                                  <button
                                    type="button"
                                    onClick={() => openEditStaffModal(u)}
                                    className="h-11 inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-500 hover:border-amber-500 px-4 text-sm sm:text-base font-extrabold text-amber-800 hover:text-white cursor-pointer transition-all shadow-2xs"
                                    title="แก้ไขข้อมูลและเลขที่ใบประกอบวิชาชีพ"
                                  >
                                    <Pencil className="h-4 w-4" />
                                    <span>แก้ไข</span>
                                  </button>
                                )}
                                {isAdmin && u.id !== currentUser.id && (
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => void handleToggleStaffActive(u)}
                                    className="h-11 inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-700 hover:border-slate-700 px-4 text-sm sm:text-base font-extrabold text-slate-700 hover:text-white cursor-pointer transition-all shadow-2xs"
                                  >
                                    {u.active ? locale.staff.suspendBtn : locale.staff.activateBtn}
                                  </button>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setResetPassUser(u)}
                                    className="h-11 w-11 inline-flex items-center justify-center rounded-xl border border-sky-200 bg-sky-50 hover:bg-[#0284C7] hover:border-[#0284C7] text-sky-700 hover:text-white cursor-pointer transition-all shadow-2xs"
                                    title={locale.staff.resetPwdTitle}
                                  >
                                    <KeyRound className="h-5 w-5" />
                                  </button>
                                )}
                                {isAdmin && (u.role !== 'super_admin' || superAdminCount > 1) && (
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => void handleDeleteStaffAccount(u)}
                                    className="h-11 w-11 inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-600 hover:border-rose-600 text-rose-600 hover:text-white disabled:opacity-50 cursor-pointer transition-all shadow-2xs"
                                    title={locale.staff.deleteTitle}
                                  >
                                    <Trash2 className="h-5 w-5" />
                                  </button>
                                )}
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                ) : (
                <motion.div
                  key="staff-table-view"
                  initial={{ opacity: 0, scale: 0.985 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.985 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  className="admin-bento-card rounded-2xl overflow-hidden flex-1 min-h-[260px] flex flex-col"
                >
                  <div className="overflow-y-auto flex-1">
                    <table className="table-fixed w-full text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-[#F4F8FC] text-[11px] font-extrabold text-[#0B2B5B]/85 uppercase tracking-wide">
                        <tr>
                          <th className="w-[31%] px-4 py-3">{locale.staff.colName}</th>
                          <th className="w-[18%] px-2.5 py-3">{locale.staff.colUsername}</th>
                          <th className="w-[17%] px-2.5 py-3">{locale.staff.colRole}</th>
                          <th className="w-[11%] px-2.5 py-3">{locale.staff.colStatus}</th>
                          {isAdmin && <th className="w-[23%] px-4 py-3 text-right">{locale.staff.colActions}</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredStaff.map((u, rowIdx) => (
                          <tr
                            key={u.id}
                            style={{ ['--row-idx' as string]: rowIdx }}
                            onClick={() => setInspectedStaffUser(u)}
                            className="admin-row-cascade admin-table-row cursor-pointer"
                          >
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EBF4FF] border border-sky-200/80 text-[11.5px] font-extrabold text-[#0F4C81]">
                                  {u.fullName.trim().slice(0, 1) || 'U'}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-[#071E44] truncate">{u.fullName}</div>
                                  <div className="text-[10.5px] text-slate-400 truncate">{u.phone || '08X-XXX-XXXX'}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-2.5 py-2.5 font-mono text-[11px] font-bold text-[#0284C7] truncate">
                              @{u.username.replace(/^@+/, '')}
                            </td>
                            <td className="px-2.5 py-2.5">
                              {u.role === 'super_admin' && (
                                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-sky-300 bg-[#EEF6FF] px-2.5 py-0.5 text-[10.5px] font-bold text-[#0B2B5B]">
                                  <Shield className="h-3 w-3 shrink-0 text-[#0F4C81]" /> {locale.staff.roleAdmin}
                                </span>
                              )}
                              {u.role === 'pt' && (
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                                    <UserCheck className="h-3 w-3 shrink-0" /> {locale.staff.rolePt}
                                  </span>
                                  {(u.licenseNo || profileOverrides[u.id]?.licenseNo) && (
                                    <span className="whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-amber-900 truncate max-w-full">
                                      {u.licenseNo || profileOverrides[u.id]?.licenseNo}
                                    </span>
                                  )}
                                </div>
                              )}
                              {u.role === 'patient' && (
                                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-bold text-sky-700">
                                  <Users className="h-3 w-3 shrink-0" /> {locale.staff.rolePatient}
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              <span
                                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${u.active
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-rose-200 bg-rose-50 text-rose-700'
                                  }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${u.active ? 'bg-emerald-500' : 'bg-rose-500'}`}
                                />
                                {u.active ? locale.staff.statusBadgeActive : locale.staff.statusBadgeSuspended}
                              </span>
                            </td>
                            {isAdmin && (
                              <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center justify-end gap-1">
                                  {u.role !== 'patient' && (
                                    <button
                                      type="button"
                                      onClick={() => openEditStaffModal(u)}
                                      className="whitespace-nowrap rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10.5px] font-bold text-amber-800 hover:bg-amber-100 cursor-pointer inline-flex items-center gap-1"
                                      title="แก้ไขข้อมูลและเลขที่ใบประกอบวิชาชีพ"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      <span>แก้ไข</span>
                                    </button>
                                  )}
                                  {u.id !== currentUser.id && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => void handleToggleStaffActive(u)}
                                      className="whitespace-nowrap rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    >
                                      {u.active ? locale.staff.suspendBtn : locale.staff.activateBtn}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setResetPassUser(u)}
                                    className="whitespace-nowrap rounded-lg border border-sky-200 bg-sky-50 p-1 text-sky-700 hover:bg-sky-100 cursor-pointer"
                                    title={locale.staff.resetPwdTitle}
                                  >
                                    <KeyRound className="h-3.5 w-3.5" />
                                  </button>
                                  {(u.role !== 'super_admin' || superAdminCount > 1) && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => void handleDeleteStaffAccount(u)}
                                      className="whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                                      title={locale.staff.deleteTitle}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                        {filteredStaff.length === 0 && (
                          <tr>
                            <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-slate-400">
                              {locale.staff.emptyStaff}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </motion.div>
                )}
                </AnimatePresence>
              </div>
            )}

            {/* TAB 2: PATIENTS DIRECTORY */}
            {activeTab === 'patients' && (
              <div className="space-y-3.5 flex-1 min-h-0 flex flex-col">
                <div className="rounded-2xl border-2 border-slate-200/90 bg-white p-3.5 sm:p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    {/* Segmented Clinic Scope Toggle — Large, Prominent & Easy to Tap */}
                    <div
                      role="tablist"
                      aria-label="ขอบเขตการแสดงรายชื่อผู้ป่วย"
                      data-testid="patient-scope-toggle"
                      className="inline-flex flex-wrap items-center rounded-2xl border-2 border-slate-200 bg-slate-100/90 p-1 gap-1"
                    >
                      {isAdmin && (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={patientScopeFilter === 'all'}
                          data-testid="patient-scope-all"
                          onClick={() => setPatientScopeFilter('all')}
                          className={`btn-tactile relative whitespace-nowrap h-12 sm:h-13 inline-flex items-center gap-2 rounded-xl px-4 sm:px-5 text-base sm:text-lg font-black transition-colors cursor-pointer ${patientScopeFilter === 'all'
                              ? 'text-[#071E44]'
                              : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          {patientScopeFilter === 'all' && (
                            <motion.span
                              layoutId="admin-patient-scope-pill"
                              transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                              className="pointer-events-none absolute inset-0 rounded-xl bg-white shadow-sm ring-2 ring-sky-300"
                            />
                          )}
                          <span className="relative z-10">คนไข้ทั้งหมดในคลินิก (All)</span>
                          <span
                            className={`relative z-10 rounded-full px-2.5 py-0.5 text-sm sm:text-base font-black ${patientScopeFilter === 'all'
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                              }`}
                          >
                            {patients.length}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isAdmin ? patientScopeFilter === 'assigned' : true}
                        data-testid="patient-scope-assigned"
                        onClick={() => setPatientScopeFilter('assigned')}
                        className={`btn-tactile relative whitespace-nowrap h-12 sm:h-13 inline-flex items-center gap-2 rounded-xl px-4 sm:px-5 text-base sm:text-lg font-black transition-colors cursor-pointer ${(isAdmin ? patientScopeFilter === 'assigned' : true)
                            ? 'text-[#071E44]'
                            : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        {(isAdmin ? patientScopeFilter === 'assigned' : true) && (
                          <motion.span
                            layoutId="admin-patient-scope-pill"
                            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                            className="pointer-events-none absolute inset-0 rounded-xl bg-white shadow-sm ring-2 ring-sky-300"
                          />
                        )}
                        <span className="relative z-10">คนไข้ในความดูแลของฉัน (Assigned)</span>
                        <span
                          className={`relative z-10 rounded-full px-2.5 py-0.5 text-sm sm:text-base font-black ${(isAdmin ? patientScopeFilter === 'assigned' : true)
                              ? 'bg-sky-100 text-sky-700'
                              : 'bg-slate-200 text-slate-600'
                            }`}
                        >
                          {assignedPatientsCount}
                        </span>
                      </button>
                    </div>

                    <span
                      data-testid="admin-supabase-sync-pill"
                      className={`inline-flex items-center gap-2 rounded-full border-2 px-4 py-2 text-sm sm:text-base font-extrabold transition-colors ${patientSyncError
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        }`}
                    >
                      <span
                        className={`h-2.5 w-2.5 rounded-full shrink-0 ${patientSyncError
                            ? 'bg-rose-500'
                            : patientsSyncing
                              ? 'bg-sky-500 animate-pulse'
                              : 'bg-emerald-500'
                          }`}
                      />
                      <span>ซิงก์ข้อมูลจาก Supabase: {patients.length} บัญชี</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      data-testid="admin-refresh-patients-btn"
                      disabled={patientsSyncing || loading}
                      onClick={() => void syncPatientsFromSupabase({ showSuccessToast: true })}
                      className="btn-azure-white whitespace-nowrap h-12 sm:h-13 px-4 sm:px-5 inline-flex items-center justify-center gap-2 rounded-2xl text-base sm:text-lg font-extrabold disabled:opacity-60 cursor-pointer shrink-0"
                      title={locale.staff.refreshTitle}
                    >
                      <RefreshCw className={`h-5 w-5 text-[#0284C7] shrink-0 ${patientsSyncing || loading ? 'animate-spin' : ''}`} />
                      <span>รีเฟรชข้อมูล</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEnrollTargetPatient(null);
                        setEnrollModalOpen(true);
                      }}
                      className="btn-azure-primary whitespace-nowrap h-12 sm:h-13 px-5 sm:px-6 inline-flex items-center justify-center gap-2 shrink-0 rounded-2xl text-base sm:text-lg font-black text-white cursor-pointer"
                    >
                      <UserPlus className="h-5 w-5 shrink-0" />
                      {locale.patients.addBtn}
                    </button>
                  </div>
                </div>

                {patientSyncError && (
                  <div
                    role="alert"
                    data-testid="patient-sync-error-banner"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800 animate-toast-in"
                  >
                    <div className="min-w-0 truncate font-bold">
                      ซิงก์ไม่สำเร็จ: <span className="font-mono font-normal">{patientSyncError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void syncPatientsFromSupabase({ showSuccessToast: true })}
                      className="btn-tactile whitespace-nowrap rounded-xl border-2 border-rose-300 bg-white px-4 py-2 text-sm sm:text-base font-extrabold text-rose-700 hover:bg-rose-100 cursor-pointer shrink-0"
                    >
                      ลองใหม่
                    </button>
                  </div>
                )}

                <div className="rounded-2xl border-2 border-slate-200/90 bg-white p-3.5 sm:p-4 shadow-xs flex flex-wrap items-center gap-3">
                  <div className="flex flex-1 min-w-[240px] h-13 items-center rounded-2xl border-2 border-emerald-200/80 bg-[#F6FBF8] p-1.5 focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-100 transition-colors">
                    <Search className="h-5 w-5 text-slate-400 ml-2.5 mr-2 shrink-0" />
                    <input
                      value={patientSearch}
                      onChange={(e) => setPatientSearch(e.target.value)}
                      placeholder={locale.patients.searchPlaceholder}
                      className="w-full bg-transparent px-1 text-base sm:text-lg font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none"
                    />
                    {patientSearch && (
                      <button
                        type="button"
                        onClick={() => setPatientSearch('')}
                        aria-label="ล้างคำค้นหาคนไข้"
                        className="mr-2 flex h-7 w-7 items-center justify-center rounded-full bg-slate-200/80 text-slate-600 hover:bg-slate-300 cursor-pointer shrink-0"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void syncPatientsFromSupabase({ showSuccessToast: true })}
                      className="btn-azure-sky whitespace-nowrap h-10 px-5 inline-flex items-center justify-center shrink-0 rounded-xl text-base font-extrabold text-white cursor-pointer"
                    >
                      {locale.patients.searchBtn}
                    </button>
                  </div>
                  {/* Animated Spring Face-ID Status Filter Pills */}
                  <div
                    role="group"
                    aria-label="กรองสถานะใบหน้าผู้ป่วย"
                    className="inline-flex flex-wrap items-center rounded-2xl border-2 border-slate-200 bg-slate-100/90 p-1 gap-1 text-base font-extrabold shrink-0"
                  >
                    {(
                      [
                        { id: 'all', label: locale.patients.allFace },
                        { id: 'enrolled', label: locale.patients.faceVerified },
                        { id: 'pending', label: locale.patients.facePending },
                      ] as const
                    ).map((opt) => {
                      const activeOpt = patientFaceFilter === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPatientFaceFilter(opt.id)}
                          className={`relative h-11 sm:h-12 px-4 inline-flex items-center rounded-xl whitespace-nowrap transition-colors cursor-pointer ${
                            activeOpt ? 'text-white font-black' : 'text-slate-600 hover:text-[#071E44]'
                          }`}
                        >
                          {activeOpt && (
                            <motion.span
                              layoutId="patient-face-filter-pill"
                              transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                              className={`pointer-events-none absolute inset-0 rounded-xl shadow-2xs ${
                                opt.id === 'enrolled'
                                  ? 'bg-gradient-to-r from-[#059669] to-[#10B981]'
                                  : opt.id === 'pending'
                                    ? 'bg-gradient-to-r from-amber-500 to-orange-500'
                                    : 'bg-gradient-to-r from-[#1D4ED8] to-[#2563EB]'
                              }`}
                            />
                          )}
                          <span className="relative z-10">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="inline-flex items-center rounded-2xl border-2 border-slate-200 bg-slate-100/90 p-1 gap-1 shrink-0">
                    {(
                      [
                        { id: 'cards', Icon: LayoutGrid, label: lang === 'en' ? 'Cards' : lang === 'cn' ? '卡片' : 'การ์ด' },
                        { id: 'table', Icon: Table2, label: lang === 'en' ? 'Table' : lang === 'cn' ? '表格' : 'ตาราง' },
                      ] as const
                    ).map((vm) => {
                      const activeVm = patientsViewMode === vm.id;
                      return (
                        <button
                          key={vm.id}
                          type="button"
                          onClick={() => setPatientsViewMode(vm.id)}
                          title={vm.label}
                          className={`relative h-11 sm:h-12 px-4 inline-flex items-center gap-2 rounded-xl text-base font-extrabold transition-colors cursor-pointer ${
                            activeVm ? 'text-[#071E44]' : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {activeVm && (
                            <motion.span
                              layoutId="patients-view-mode-pill"
                              transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                              className="pointer-events-none absolute inset-0 rounded-xl bg-white shadow-xs ring-2 ring-sky-200"
                            />
                          )}
                          <vm.Icon className="relative z-10 h-5 w-5" />
                          <span className="relative z-10 hidden sm:inline">{vm.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(() => {
                  const reenrollCount = patients.filter(
                    (item) => getPatientBiometricStatusDetail(item) === 'REENROLL_REQUIRED',
                  ).length;
                  if (reenrollCount <= 0) return null;
                  return (
                    <div
                      data-testid="patients-reenroll-required-banner"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-1.5 text-[11px] font-bold text-rose-800"
                    >
                      <span>ต้องสแกนใบหน้าใหม่ {reenrollCount} คน (1024-D)</span>
                    </div>
                  );
                })()}

                <AnimatePresence mode="wait">
                {patientsViewMode === 'cards' ? (
                  <motion.div
                    key="patients-cards-view"
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    className="flex-1 min-h-[240px] overflow-y-auto pr-0.5 pb-1"
                  >
                    {filteredPatients.length === 0 ? (
                      <div className="admin-bento-card rounded-2xl p-10 text-center text-xs font-semibold text-slate-400">
                        {locale.patients.emptyPatients}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3">
                        {filteredPatients.map((p, rowIdx) => {
                          const bioStatus = getPatientBiometricStatusDetail(p);
                          const verified = bioStatus === 'VERIFIED';
                          const ptLabel = ptNameMap.get(p.delegatedToPtId || p.assignedPtId) || 'กภ. ประจำคลินิก';
                          const motorLevel = Math.max(0, Math.min(6, Number(p.motorAssessmentScore ?? 3)));
                          const patientInitial = extractDisplayInitial(p.fullName);
                          const patientAvatarPalette = resolveCalmAvatarStyle(p.fullName, 'patient');
                          return (
                            <motion.div
                              key={p.id}
                              layout
                              style={{ ['--row-idx' as string]: rowIdx }}
                              whileHover={{ y: -2 }}
                              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                              className="group admin-row-cascade relative overflow-hidden rounded-[22px] border border-[#DCE8F5] bg-white px-5 py-4 sm:px-6 sm:py-5 shadow-xs hover:border-[#60A5FA] hover:shadow-md transition-all flex flex-col gap-4"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                                <div className="flex items-center gap-4 min-w-0 flex-1">
                                  <div
                                    className={`flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-2xl border-2 text-xl sm:text-2xl font-black transition-transform duration-200 group-hover:scale-105 ${patientAvatarPalette}`}
                                  >
                                    {patientInitial}
                                  </div>
                                  <div className="min-w-0 space-y-1.5 flex-1">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                      <span className="shrink-0 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-sm sm:text-base font-black text-[#1D4ED8]">
                                        {p.hn}
                                      </span>
                                      <span className="text-xl sm:text-2xl font-black text-[#0B2A6B] leading-snug">
                                        {p.fullName}
                                      </span>
                                      <span className="text-base sm:text-lg font-bold text-slate-500 shrink-0">
                                        ({p.age}{locale.patients.ageUnit} / {p.gender || 'ชาย'})
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-semibold text-slate-600">
                                      <span>{p.diagnosis}</span>
                                      {p.affectedSide && p.affectedSide !== 'NONE' && (
                                        <span className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-sm font-extrabold text-amber-800">
                                          {p.affectedSide}
                                        </span>
                                      )}
                                      <span className="text-slate-300">•</span>
                                      <span className="font-bold text-emerald-700">{ptLabel}</span>
                                      <span className="text-slate-300">•</span>
                                      <span className="font-mono font-bold text-slate-600">{p.phone || '-'}</span>
                                    </div>
                                  </div>
                                </div>

                                {bioStatus === 'VERIFIED' ? (
                                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-emerald-700 shrink-0">
                                    <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
                                    {locale.patients.verifiedBadge}
                                  </span>
                                ) : bioStatus === 'REENROLL_REQUIRED' ? (
                                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-rose-700 shrink-0">
                                    <Clock className="h-4.5 w-4.5 shrink-0" />
                                    สแกนใหม่
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1.5 text-sm sm:text-base font-extrabold text-amber-800 shrink-0">
                                    <Clock className="h-4.5 w-4.5 shrink-0" />
                                    {locale.patients.pendingBadge}
                                  </span>
                                )}
                              </div>

                              {/* Bottom Row: Motor Recovery Progress + Big Action Buttons */}
                              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                                <div className="flex items-center gap-3 rounded-xl border border-slate-100 bg-[#F8FBFF] px-3.5 py-2 min-w-[240px]">
                                  <span className="text-sm font-extrabold text-[#0B2A6B] whitespace-nowrap">
                                    Motor Lv.{motorLevel}/6
                                  </span>
                                  <div className="flex items-center gap-1.5 flex-1 min-w-[110px]" aria-hidden="true">
                                    {[1, 2, 3, 4, 5, 6].map((seg) => (
                                      <span
                                        key={seg}
                                        className={`h-2.5 flex-1 rounded-full ${
                                          seg <= motorLevel
                                            ? 'bg-gradient-to-r from-[#0EA5E9] to-[#10B981]'
                                            : 'bg-slate-200'
                                        }`}
                                      />
                                    ))}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedAssessmentPatientId(p.id);
                                      selectPortalTab('assessments');
                                    }}
                                    className="btn-azure-sky whitespace-nowrap h-12 inline-flex items-center gap-2 rounded-xl px-4 sm:px-5 text-base font-extrabold text-white cursor-pointer"
                                  >
                                    <ClipboardList className="h-5 w-5 shrink-0" />
                                    <span>ประเมิน 0-6</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPatientModalState({ patientId: p.id, tab: 'profile' })}
                                    className="btn-azure-primary whitespace-nowrap h-12 inline-flex items-center gap-2 rounded-xl px-4 sm:px-5 text-base font-extrabold text-white cursor-pointer"
                                  >
                                    <FileText className="h-5 w-5 shrink-0" />
                                    {locale.patients.emrBtn}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEnrollTargetPatient(p);
                                      setEnrollModalOpen(true);
                                    }}
                                    title="สแกนอัปเดตใบหน้าใหม่ (Re-enroll Face)"
                                    className={`whitespace-nowrap h-12 inline-flex items-center gap-2 rounded-xl px-4 sm:px-5 text-base font-extrabold cursor-pointer ${
                                      verified ? 'btn-azure-soft' : 'btn-azure-white'
                                    }`}
                                  >
                                    <ScanFace className="h-5 w-5 text-[#0284C7] shrink-0" />
                                    <span>{verified ? locale.patients.updateFaceBtn : locale.patients.scanFaceBtn}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPatientModalState({ patientId: p.id, tab: 'history' })}
                                    className="btn-azure-white whitespace-nowrap h-12 rounded-xl px-4 sm:px-5 text-base font-extrabold cursor-pointer"
                                  >
                                    {locale.patients.historyBtn}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEhrLinkPatient(p)}
                                    title="Universal EHR"
                                    className="whitespace-nowrap h-12 inline-flex items-center gap-2 rounded-xl border-2 border-sky-200 bg-sky-50 px-4 text-base font-extrabold text-[#0F4C81] hover:bg-sky-100 cursor-pointer"
                                  >
                                    <Link2 className="h-4.5 w-4.5 shrink-0" />
                                    <span>EHR</span>
                                  </button>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => void handleDeletePatientAccount(p)}
                                      className="whitespace-nowrap h-12 w-12 inline-flex items-center justify-center rounded-xl border-2 border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                                      title={locale.patients.deleteTitle}
                                    >
                                      <Trash2 className="h-5 w-5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                ) : (
                <motion.div
                  key="patients-table-view"
                  initial={{ opacity: 0, scale: 0.985 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.985 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  className="admin-bento-card rounded-2xl overflow-hidden flex-1 min-h-[260px] flex flex-col"
                >
                  <div className="overflow-y-auto flex-1">
                    <table className="table-fixed w-full text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-[#F4F8FC] text-[11px] font-extrabold text-[#0B2B5B]/85 uppercase tracking-wide">
                        <tr>
                          <th className="w-[33%] px-4 py-3">{locale.patients.colPatientName}</th>
                          <th className="w-[21%] px-2.5 py-3">{locale.patients.colPhonePt}</th>
                          <th className="w-[14%] px-2.5 py-3">{locale.patients.colBiometric}</th>
                          <th className="w-[32%] px-4 py-3 text-right">{locale.patients.colActions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredPatients.map((p, rowIdx) => {
                          const bioStatus = getPatientBiometricStatusDetail(p);
                          const verified = bioStatus === 'VERIFIED';
                          const ptLabel = ptNameMap.get(p.delegatedToPtId || p.assignedPtId) || 'กภ. ประจำคลินิก';
                          return (
                            <tr
                              key={p.id}
                              style={{ ['--row-idx' as string]: rowIdx }}
                              className="admin-row-cascade admin-table-row"
                            >
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="shrink-0 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-sky-700">
                                    {p.hn}
                                  </span>
                                  <span className="font-bold text-slate-900 truncate">{p.fullName}</span>
                                  <span className="shrink-0 text-[10.5px] text-slate-500">
                                    ({p.age}{locale.patients.ageUnit}/{p.gender || 'ชาย'})
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px] text-slate-400">
                                  <span className="truncate max-w-[140px]">{p.diagnosis}</span>
                                  <span className="rounded bg-emerald-50 border border-emerald-200 px-1 py-0.5 text-[9.5px] font-extrabold text-emerald-700">
                                    Lv.{p.motorAssessmentScore ?? 3}/6
                                  </span>
                                  {p.affectedSide && p.affectedSide !== 'NONE' && (
                                    <span className="rounded bg-amber-50 border border-amber-200 px-1 py-0.5 text-[9.5px] font-bold text-amber-800">
                                      {p.affectedSide}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2 py-2">
                                <div className="font-mono text-[11px] text-slate-700 truncate">{p.phone || '-'}</div>
                                <div className="text-[10.5px] font-semibold text-emerald-700 truncate">{ptLabel}</div>
                                {p.delegatedToPtId && (
                                  <div className="mt-0.5 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 text-[9.5px] font-bold text-amber-800 max-w-full truncate">
                                    ฝากเคส{p.delegationDate ? ` ${p.delegationDate}` : ''}
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-2">
                                {bioStatus === 'VERIFIED' ? (
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
                                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                                    {locale.patients.verifiedBadge}
                                  </span>
                                ) : bioStatus === 'REENROLL_REQUIRED' ? (
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-bold text-rose-700">
                                    <Clock className="h-3 w-3 shrink-0" />
                                    สแกนใหม่
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">
                                    <Clock className="h-3 w-3 shrink-0" />
                                    {locale.patients.pendingBadge}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedAssessmentPatientId(p.id);
                                      selectPortalTab('assessments');
                                    }}
                                    className="btn-azure-sky whitespace-nowrap inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold text-white cursor-pointer"
                                  >
                                    <ClipboardList className="h-3 w-3 shrink-0" />
                                    <span>ประเมิน 0-6</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPatientModalState({ patientId: p.id, tab: 'profile' })}
                                    className="btn-azure-primary whitespace-nowrap inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold text-white cursor-pointer"
                                  >
                                    <FileText className="h-3 w-3 shrink-0" />
                                    {locale.patients.emrBtn}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEnrollTargetPatient(p);
                                      setEnrollModalOpen(true);
                                    }}
                                    title="สแกนอัปเดตใบหน้าใหม่ (Re-enroll Face)"
                                    className={`whitespace-nowrap inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold cursor-pointer ${verified
                                        ? 'btn-azure-soft'
                                        : 'btn-azure-white'
                                      }`}
                                  >
                                    <ScanFace className="h-3 w-3 text-[#0284C7] shrink-0" />
                                    <span>{verified ? locale.patients.updateFaceBtn : locale.patients.scanFaceBtn}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPatientModalState({ patientId: p.id, tab: 'history' })}
                                    className="btn-azure-white whitespace-nowrap rounded-lg px-2 py-1 text-[10.5px] font-bold cursor-pointer"
                                  >
                                    {locale.patients.historyBtn}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEhrLinkPatient(p)}
                                    title="Universal EHR"
                                    className="whitespace-nowrap inline-flex items-center gap-0.5 rounded-lg border border-indigo-200 bg-indigo-50 px-1.5 py-1 text-[10.5px] font-bold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                                  >
                                    <Link2 className="h-3 w-3 shrink-0" />
                                    <span>EHR</span>
                                  </button>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => void handleDeletePatientAccount(p)}
                                      className="whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                                      title={locale.patients.deleteTitle}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredPatients.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                              {locale.patients.emptyPatients}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </motion.div>
                )}
                </AnimatePresence>
              </div>
            )}

            {/* TAB 2B: INDIVIDUAL CLINICAL ASSESSMENT (0-6) & LONGITUDINAL ROM RECORD */}
            {activeTab === 'assessments' && (
              <PatientClinicalRecordPanel
                apiClient={apiClient}
                patients={patients}
                sessions={sessions}
                currentUser={currentUser}
                selectedPatientId={selectedAssessmentPatientId}
                onSelectPatientId={setSelectedAssessmentPatientId}
                onOpenUniversalEhrModal={(pat) => setEhrLinkPatient(pat)}
                onAssessmentSaved={refreshAll}
              />
            )}

            {/* TAB 3: PT DIRECTORY */}
            {activeTab === 'pts' && (() => {
              const totalManagedPatients = filteredPts.reduce(
                (acc, pt) =>
                  acc +
                  patients.filter(
                    (p) => p.assignedPtId === pt.id || p.delegatedToPtId === pt.id,
                  ).length,
                0,
              );
              return (
                <div className="space-y-4 sm:space-y-5 flex-1 min-h-0 flex flex-col">
                  {/* Top Header, Search & Actions Toolbar */}
                  <div className="rounded-[26px] border-2 border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 min-w-0">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border-2 border-emerald-200 text-emerald-700">
                          <UserCheck className="h-6 w-6" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                              {locale.pts.title}
                            </h2>
                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-sm sm:text-base font-extrabold text-emerald-700">
                              {filteredPts.length} บัญชี
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-3.5 py-1 text-sm sm:text-base font-extrabold text-sky-700">
                              <Users className="h-4 w-4 shrink-0" />
                              <span>ดูแลคนไข้รวม {totalManagedPatients} {locale.pts.patientsUnit}</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void refreshAll()}
                          disabled={loading}
                          className="btn-azure-white whitespace-nowrap h-12 sm:h-13 px-4 sm:px-5 inline-flex items-center justify-center gap-2 rounded-2xl text-base sm:text-lg font-extrabold disabled:opacity-60 cursor-pointer shrink-0"
                          title={locale.staff.refreshTitle}
                        >
                          <RefreshCw className={`h-5 w-5 text-[#0284C7] shrink-0 ${loading ? 'animate-spin' : ''}`} />
                          <span>รีเฟรชข้อมูล</span>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setAddStaffModalOpen(true)}
                            className="btn-azure-primary whitespace-nowrap h-12 sm:h-13 px-5 sm:px-6 inline-flex items-center justify-center gap-2 shrink-0 rounded-2xl text-base sm:text-lg font-black text-white cursor-pointer shadow-sm"
                          >
                            <UserPlus className="h-5 w-5 shrink-0" />
                            <span>เพิ่มนักกายภาพ</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex h-13 sm:h-14 items-center rounded-2xl border-2 border-emerald-200/85 bg-[#F6FBF8] px-3.5 focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-100 transition-colors">
                      <Search className="h-5 w-5 text-slate-400 mr-2.5 shrink-0" />
                      <input
                        value={ptSearch}
                        onChange={(e) => setPtSearch(e.target.value)}
                        placeholder={locale.pts.searchPlaceholder}
                        className="w-full bg-transparent text-base sm:text-lg font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none"
                      />
                      {ptSearch && (
                        <button
                          type="button"
                          onClick={() => setPtSearch('')}
                          aria-label="ล้างคำค้นหานักกายภาพ"
                          className="ml-2 flex h-8 w-8 items-center justify-center rounded-full bg-slate-200/80 text-slate-600 hover:bg-slate-300 cursor-pointer shrink-0"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Spacious PT Directory Cards */}
                  <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4 sm:gap-5 animate-stagger-children overflow-y-auto pr-0.5 pb-4">
                    {filteredPts.length === 0 ? (
                      <div className="col-span-full rounded-[26px] border-2 border-dashed border-slate-200 bg-white/90 px-6 py-12 text-center space-y-3">
                        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                          <UserCheck className="h-8 w-8" />
                        </div>
                        <p className="text-xl font-black text-slate-700">
                          ไม่พบรายชื่อนักกายภาพบำบัดที่ตรงกับการค้นหา
                        </p>
                        {ptSearch && (
                          <button
                            type="button"
                            onClick={() => setPtSearch('')}
                            className="btn-azure-white h-12 px-6 rounded-2xl text-base font-extrabold cursor-pointer"
                          >
                            แสดงนักกายภาพทั้งหมด
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredPts.map((pt) => {
                        const ptProfile = resolveUserProfile(pt, profileOverrides);
                        const ptPatients = patients.filter(
                          (p) => p.assignedPtId === pt.id || p.delegatedToPtId === pt.id,
                        );
                        return (
                          <motion.div
                            key={pt.id}
                            whileHover={{ y: -4, scale: 1.006 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                            className="admin-bento-card relative overflow-hidden rounded-[26px] border-2 border-emerald-100/90 bg-white p-5 sm:p-6 shadow-sm flex flex-col justify-between gap-4 sm:gap-5 animate-card-enter"
                          >
                            <span
                              aria-hidden="true"
                              className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#10B981] via-[#34D399] to-[#0EA5E9]"
                            />

                            <div className="space-y-4">
                              {/* PT Identity Header */}
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-4 min-w-0">
                                  <img
                                    src={ptProfile.avatarUrl}
                                    alt={ptProfile.fullName}
                                    className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-2xl object-cover border-2 border-emerald-200 bg-white shadow-sm"
                                  />
                                  <div className="min-w-0 space-y-1.5">
                                    <h3 className="text-xl sm:text-2xl font-black text-slate-900 leading-tight break-words">
                                      {ptProfile.fullName}
                                    </h3>
                                    <div className="flex flex-wrap items-center gap-2.5 text-sm sm:text-base font-mono">
                                      <span className="inline-flex items-center rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-extrabold text-sky-700">
                                        @{pt.username}
                                      </span>
                                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
                                        <Phone className="h-4 w-4 text-slate-400 shrink-0" />
                                        <span>{ptProfile.phone || locale.profile.noPhone}</span>
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 border-2 border-emerald-200 px-3.5 py-1.5 text-sm sm:text-base font-black text-emerald-700">
                                    <Award className="h-4 w-4 shrink-0" />
                                    <span>PT</span>
                                  </span>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={submitting}
                                      onClick={() => void handleDeleteStaffAccount(pt)}
                                      className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 cursor-pointer transition-colors"
                                      title={locale.staff.deleteTitle}
                                    >
                                      <Trash2 className="h-5 w-5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* License & Specialty Info Boxes */}
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border-2 border-amber-200/90 bg-amber-50/75 px-4 py-3">
                                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                                    <span className="text-sm sm:text-base font-extrabold text-amber-900 whitespace-nowrap">
                                      {locale.pts.licenseLabel}
                                    </span>
                                    <span className="whitespace-nowrap rounded-xl bg-white border border-amber-200 px-3 py-1 font-mono text-base sm:text-lg font-black text-slate-900">
                                      {ptProfile.licenseNo}
                                    </span>
                                  </div>
                                  {isAdminUser ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditStaffModal(pt)}
                                      className="inline-flex h-10 items-center gap-1.5 rounded-xl border-2 border-amber-300 bg-white px-3.5 text-sm sm:text-base font-extrabold text-amber-800 hover:bg-amber-100 cursor-pointer transition-colors shrink-0"
                                    >
                                      <Pencil className="h-4 w-4 shrink-0" />
                                      <span>แก้ไข</span>
                                    </button>
                                  ) : (
                                    <Lock className="h-5 w-5 text-slate-400 shrink-0" />
                                  )}
                                </div>

                                <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-sky-100 bg-sky-50/60 px-4 py-3">
                                  <div className="min-w-0">
                                    <div className="text-xs sm:text-sm font-bold text-slate-500">
                                      {locale.pts.specialtyLabel}
                                    </div>
                                    <div className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                                      {ptProfile.specialty}
                                    </div>
                                  </div>
                                  <span className="inline-flex items-center gap-1.5 rounded-xl border-2 border-sky-200 bg-white px-3.5 py-1.5 text-base sm:text-lg font-black text-sky-700 whitespace-nowrap shrink-0">
                                    <Users className="h-4 w-4 shrink-0" />
                                    <span>
                                      {ptPatients.length} {locale.pts.patientsUnit}
                                    </span>
                                  </span>
                                </div>
                              </div>

                              {/* Assigned Patients Quick Preview */}
                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                {ptPatients.length > 0 ? (
                                  <>
                                    {ptPatients.slice(0, 4).map((p) => (
                                      <span
                                        key={p.id}
                                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm sm:text-base font-bold text-slate-700"
                                      >
                                        <span className="font-mono text-xs sm:text-sm font-extrabold text-sky-700">
                                          {p.hn}
                                        </span>
                                        <span>{p.fullName}</span>
                                      </span>
                                    ))}
                                    {ptPatients.length > 4 && (
                                      <span className="inline-flex items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm sm:text-base font-extrabold text-emerald-700">
                                        +{ptPatients.length - 4} {locale.pts.patientsUnit}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-sm sm:text-base font-semibold text-slate-400">
                                    ยังไม่มีคนไข้ในความดูแล
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Large Prominent Detail CTA Button */}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPtDetailModal(pt);
                                const unassigned = patients.find((p) => p.assignedPtId !== pt.id) ?? patients[0];
                                setAssignPatientIdForPt(unassigned?.id ?? '');
                              }}
                              className="flex w-full h-13 sm:h-14 items-center justify-between rounded-2xl border-2 border-emerald-200 bg-gradient-to-r from-emerald-50 to-sky-50 hover:from-emerald-100 hover:to-sky-100 hover:border-emerald-400 px-5 text-base sm:text-lg font-black text-emerald-900 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span className="inline-flex items-center gap-2.5">
                                <Users className="h-5 w-5 text-emerald-700 shrink-0" />
                                <span>{locale.pts.viewDetailBtn}</span>
                              </span>
                              <ChevronRight className="h-6 w-6 text-emerald-700 shrink-0" />
                            </button>
                          </motion.div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}

            {/* TAB 4: EXERCISES & MODPACKS */}
            {activeTab === 'exercises' && (
              <ExercisesAndModpacksWorkspace
                lang={lang}
                isAdmin={isAdmin}
                currentUserId={currentUser.id}
                submitting={submitting}
                systemSettings={systemSettings}
                exercises={sortedMergedExercises}
                modpacks={modpacks}
                onToggleAiPose={async () => {
                  setSubmitting(true);
                  try {
                    const updated = await apiClient.updateSystemSettings({
                      aiPoseDetectionEnabled: !systemSettings.aiPoseDetectionEnabled,
                    });
                    setSystemSettings(updated);
                    flashBanner(
                      'success',
                      updated.aiPoseDetectionEnabled
                        ? locale.exercises.aiPoseEnabled
                        : locale.exercises.aiPoseLocked,
                    );
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onLaunchPoseTest={handleLaunchPoseTest}
                onOpenCardGame={(mp) => {
                  setActiveCardGameModpack(mp ?? null);
                  setCardGameModalOpen(true);
                }}
                onSyncCanonicalExercises={async () => {
                  setSubmitting(true);
                  try {
                    const synced = await syncElderlyExerciseLibrary(apiClient);
                    setExercises(synced.exercises);
                    flashBanner(
                      'success',
                      `ซิงก์คลังท่ากายภาพผู้สูงอายุมาตรฐาน สธ. ${synced.exercises.length} ท่าเรียบร้อย`,
                    );
                  } catch (err) {
                    flashBanner(
                      'error',
                      err instanceof Error ? err.message : 'ซิงก์คลังท่ากายภาพไม่สำเร็จ',
                    );
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onCreateExercise={async ({ code, nameTh, instructionTh, category, defaultSide, jointGroup }) => {
                  setSubmitting(true);
                  try {
                    const cleanCode = (code.trim() || `CUSTOM_${Date.now()}`).toUpperCase();
                    await apiClient.createExercise({
                      id: cleanCode.toLowerCase(),
                      code: cleanCode,
                      category,
                      name: {
                        th: nameTh.trim(),
                        en: nameTh.trim(),
                        cn: nameTh.trim(),
                      },
                      instruction: {
                        th: instructionTh.trim() || 'ทำตามคำแนะนำนักกายภาพบำบัด',
                        en: instructionTh.trim() || 'Follow PT posture guide',
                        cn: '请按照康复师指导完成动作',
                      },
                      detection: {
                        mode: jointGroup === 'wrist' ? 'wrist_finger' : jointGroup === 'neck' ? 'neck_tilt' : 'angle_rep_hold',
                        jointGroup,
                        side: defaultSide,
                        targetMinDeg: 30,
                        targetMaxDeg: 135,
                        startRestMaxDeg: 25,
                        holdSec: 2,
                        defaultSets: 2,
                        defaultReps: 8,
                      },
                    });
                    flashBanner('success', 'เพิ่มท่ากายภาพบำบัดลง Supabase เรียบร้อย');
                    await refreshAll();
                    return true;
                  } catch (err) {
                    flashBanner('error', err instanceof Error ? err.message : 'เพิ่มท่ากายภาพไม่สำเร็จ');
                    return false;
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onDeleteExercise={async (ex) => {
                  try {
                    await apiClient.deleteExercise(ex.id);
                    flashBanner('success', `ลบท่ากายภาพ "${ex.name.th}" แล้ว`);
                    await refreshAll();
                  } catch (err) {
                    flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถลบท่ากายภาพกลางได้');
                  }
                }}
                onCreateModpack={async ({ name, category, questionCount }) => {
                  setSubmitting(true);
                  try {
                    await apiClient.createModpack({
                      name: name.trim(),
                      categories: [category],
                      questionCount,
                    });
                    flashBanner('success', 'บันทึกชุดมินิเกม Modpack ลง Supabase เรียบร้อย');
                    await refreshAll();
                    return true;
                  } catch (err) {
                    flashBanner('error', err instanceof Error ? err.message : 'เพิ่ม Modpack ไม่สำเร็จ');
                    return false;
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onDeleteModpack={async (m) => {
                  try {
                    await apiClient.deleteModpack(m.id);
                    flashBanner('success', `ลบ Modpack "${m.name}" แล้ว`);
                    await refreshAll();
                  } catch (err) {
                    flashBanner('error', err instanceof Error ? err.message : 'ไม่สามารถลบ Modpack กลางได้');
                  }
                }}
              />
            )}

            {/* TAB 5: SCHEDULES & CALENDAR */}
            {activeTab === 'schedules' && (
              <div className="space-y-4 flex-1 min-h-0 flex flex-col">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3.5">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                      <Users className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="whitespace-nowrap rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1 font-mono text-xs sm:text-sm font-extrabold text-sky-700">
                          {selectedSchedulePatient?.hn ?? '-'}
                        </span>
                        <h2 className="text-lg sm:text-xl font-black text-slate-900 truncate">
                          {selectedSchedulePatient?.fullName ?? locale.schedules.noPatient}
                        </h2>
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs sm:text-sm font-extrabold text-emerald-700">
                          <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                          {locale.schedules.activeBadge}
                        </span>
                      </div>
                      <p className="text-sm text-slate-500 truncate">
                        {selectedSchedulePatient?.diagnosis ?? '-'} • {locale.schedules.ptLabel}{' '}
                        <span className="font-bold text-slate-700">
                          {selectedSchedulePatient
                            ? ptNameMap.get(selectedSchedulePatient.delegatedToPtId || selectedSchedulePatient.assignedPtId) ||
                            'กภ. ประจำคลินิก'
                            : '-'}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <select
                      value={selectedSchedulePatient?.id ?? ''}
                      onChange={(e) => setSelectedSchedulePatientId(e.target.value)}
                      className="h-11 max-w-[260px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm sm:text-base font-bold text-slate-800 cursor-pointer"
                    >
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} ({p.hn})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleClearSchedule()}
                      className="whitespace-nowrap h-11 px-4 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-sm sm:text-base font-extrabold text-slate-700 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 cursor-pointer shrink-0 transition"
                    >
                      <Trash2 className="h-4.5 w-4.5 shrink-0" />
                      {locale.schedules.clearScheduleBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeeklyEditorOpen((v) => !v)}
                      className="btn-azure-soft whitespace-nowrap h-11 px-4 inline-flex items-center justify-center gap-2 rounded-xl text-sm sm:text-base font-extrabold cursor-pointer shrink-0"
                    >
                      <SlidersHorizontal className="h-4.5 w-4.5 text-[#0284C7] shrink-0" />
                      {locale.schedules.weeklyPlanBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCalendarDateIso(formatLocalIsoDate());
                        setScheduleModalMode('create');
                      }}
                      className="btn-azure-primary btn-azure-glow whitespace-nowrap h-11 px-5 inline-flex items-center justify-center gap-2 rounded-xl text-sm sm:text-base font-black text-white cursor-pointer shrink-0"
                    >
                      <Plus className="h-5 w-5 shrink-0" />
                      {locale.schedules.createScheduleBtn.replace(/^\+\s*/, '')}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex rounded-xl border border-sky-200 bg-white p-1 text-sm sm:text-base font-extrabold shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setScheduleSubTab('individual')}
                      className={`relative whitespace-nowrap h-10 px-4 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${scheduleSubTab === 'individual' ? 'text-white' : 'text-[#0F4C81] hover:bg-sky-50'
                        }`}
                    >
                      {scheduleSubTab === 'individual' && (
                        <motion.span
                          layoutId="admin-schedule-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                          className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{locale.schedules.subIndividual}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScheduleSubTab('all')}
                      className={`relative whitespace-nowrap h-10 px-4 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${scheduleSubTab === 'all' ? 'text-white' : 'text-[#0F4C81] hover:bg-sky-50'
                        }`}
                    >
                      {scheduleSubTab === 'all' && (
                        <motion.span
                          layoutId="admin-schedule-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                          className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-r from-[#071E44] via-[#0F4C81] to-[#0284C7] shadow-xs"
                        />
                      )}
                      <span className="relative z-10">
                        {locale.schedules.subAll} ({totalScheduledAppointmentDays})
                      </span>
                    </button>
                  </div>

                  {scheduleSubTab === 'individual' && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1 max-w-2xl animate-stagger-children">
                      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex items-center justify-between gap-2 card-hover-lift animate-card-enter">
                        <span className="text-xs sm:text-sm font-bold text-slate-500 truncate">{locale.schedules.statTotal}</span>
                        <span className="text-lg sm:text-xl font-black text-slate-900 whitespace-nowrap tabular-nums">{scheduleStats.total}</span>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex items-center justify-between gap-2 card-hover-lift animate-card-enter">
                        <span className="text-xs sm:text-sm font-bold text-slate-500 truncate">{locale.schedules.statActive}</span>
                        <span className="text-lg sm:text-xl font-black text-emerald-600 whitespace-nowrap tabular-nums">{scheduleStats.active}</span>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex items-center justify-between gap-2 card-hover-lift animate-card-enter">
                        <span className="text-xs sm:text-sm font-bold text-slate-500 truncate">{locale.schedules.statRest}</span>
                        <span className="text-lg sm:text-xl font-black text-amber-600 whitespace-nowrap tabular-nums">{scheduleStats.paused}</span>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex items-center justify-between gap-2 card-hover-lift animate-card-enter">
                        <span className="text-xs sm:text-sm font-bold text-slate-500 truncate">{locale.schedules.statCompleted}</span>
                        <span className="text-lg sm:text-xl font-black text-blue-600 whitespace-nowrap tabular-nums">{scheduleStats.completed}</span>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void refreshAll()}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
                    title={locale.staff.refreshTitle}
                  >
                    <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {weeklyEditorOpen && selectedSchedulePatient && (
                  <div className="rounded-2xl border-2 border-emerald-200 bg-white p-5 space-y-3.5 shadow-md animate-popup-spring">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base sm:text-lg font-black text-slate-900">
                        {locale.schedules.weeklyPlanBtn} — {selectedSchedulePatient.fullName}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setWeeklyEditorOpen(false)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm sm:text-base">
                      <input
                        value={courseTitle}
                        onChange={(e) => setCourseTitle(e.target.value)}
                        placeholder={
                          lang === 'cn' ? '康复计划名称' : lang === 'en' ? 'Rehab plan title' : 'ชื่อแผนฟื้นฟู'
                        }
                        className="h-11 rounded-xl border border-slate-200 px-3.5 font-semibold"
                      />
                      <select
                        value={courseModpackId}
                        onChange={(e) => setCourseModpackId(e.target.value)}
                        className="h-11 rounded-xl border border-slate-200 px-3.5 font-semibold"
                      >
                        {modpacks.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.questionCount} Q)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                      {weeklySchedule.map((day, idx) => (
                        <div
                          key={idx}
                          style={{ animationDelay: `${idx * 25}ms` }}
                          className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2 text-xs sm:text-sm card-hover-lift animate-card-enter"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-black text-slate-800">
                              {locale.schedules.calendarHeaders[idx]}
                            </span>
                            <select
                              value={day.dayType}
                              onChange={(e) => {
                                const next = [...weeklySchedule];
                                next[idx] = {
                                  ...day,
                                  dayType: e.target.value as 'training' | 'rest',
                                  label: e.target.value === 'rest' ? 'วันพักฟื้น' : 'ฝึกตามโปรแกรม',
                                };
                                setWeeklySchedule(next);
                              }}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold"
                            >
                              <option value="training">{lang === 'cn' ? '训练' : lang === 'en' ? 'Train' : 'ฝึก'}</option>
                              <option value="rest">{lang === 'cn' ? '休' : lang === 'en' ? 'Rest' : 'พัก'}</option>
                            </select>
                          </div>
                          {day.dayType === 'training' && (
                            <select
                              value={day.activityType}
                              onChange={(e) => {
                                const val = e.target.value as 'minigame' | 'physio_exercise';
                                const next = [...weeklySchedule];
                                next[idx] = { ...day, activityType: val };
                                setWeeklySchedule(next);
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold"
                            >
                              <option value="minigame">{lang === 'cn' ? '游戏' : lang === 'en' ? 'Game' : 'การ์ด'}</option>
                              <option
                                value="physio_exercise"
                                disabled={!isAdmin && !systemSettings.aiPoseDetectionEnabled}
                              >
                                {lang === 'cn' ? 'AI' : lang === 'en' ? 'AI' : 'ท่า AI'}
                              </option>
                            </select>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setWeeklyEditorOpen(false)}
                        className="whitespace-nowrap h-11 px-5 inline-flex items-center justify-center rounded-xl border border-slate-200 text-sm sm:text-base font-extrabold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {lang === 'cn' ? '取消' : lang === 'en' ? 'Cancel' : 'ยกเลิก'}
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleSaveWeeklyCourse()}
                        className="whitespace-nowrap h-11 px-6 inline-flex items-center justify-center rounded-xl bg-emerald-600 text-sm sm:text-base font-black text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        {lang === 'cn' ? '保存' : lang === 'en' ? 'Save Plan' : 'บันทึกแผน 7 วัน'}
                      </button>
                    </div>
                  </div>
                )}

                <div key={scheduleSubTab} className="animate-view-enter space-y-4">
                  {scheduleSubTab === 'individual' ? (
                    <>
                      {/* Large Spacious Monthly Calendar Card */}
                      <div className="rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
                        {/* Calendar Top Ribbon */}
                        <div className="bg-gradient-to-r from-[#F0FDF9] via-white to-[#EFF6FF] border-b border-slate-100 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F4C81] to-[#0D9488] text-white shadow-xs">
                              <Calendar className="h-5 w-5" />
                            </div>
                            <h3
                              key={`cal-title-${calendarDate.getFullYear()}-${calendarDate.getMonth()}`}
                              className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight whitespace-nowrap animate-toast-in"
                            >
                              {lang === 'cn'
                                ? `${calendarDate.getFullYear()}年 ${CN_MONTHS[calendarDate.getMonth()]}`
                                : lang === 'en'
                                  ? `${EN_MONTHS[calendarDate.getMonth()]} ${calendarDate.getFullYear()}`
                                  : `${THAI_MONTHS[calendarDate.getMonth()]} ${calendarDate.getFullYear() + 543}`}
                            </h3>
                            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1 shadow-2xs ml-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setCalendarDate(new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1))
                                }
                                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                                title="เดือนก่อนหน้า"
                              >
                                <ChevronLeft className="h-5 w-5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setCalendarDate(new Date())}
                                className="px-4 py-1.5 text-sm sm:text-base font-extrabold text-[#0F4C81] hover:bg-sky-50 rounded-lg cursor-pointer"
                              >
                                {lang === 'cn' ? '今天' : lang === 'en' ? 'Today' : 'วันนี้'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCalendarDate(new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1))
                                }
                                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                                title="เดือนถัดไป"
                              >
                                <ChevronRight className="h-5 w-5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-extrabold">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200/80 px-3 py-1 text-emerald-700 whitespace-nowrap">
                              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" /> {locale.schedules.legendActive}
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200/80 px-3 py-1 text-amber-800 whitespace-nowrap">
                              <span className="h-2.5 w-2.5 rounded-full bg-amber-400 shrink-0" /> {locale.schedules.legendRest}
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 border border-sky-200/80 px-3 py-1 text-sky-700 whitespace-nowrap">
                              <span className="h-2.5 w-2.5 rounded-full bg-sky-500 shrink-0" /> {locale.schedules.legendCompleted}
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 border border-rose-200/80 px-3 py-1 text-rose-700 whitespace-nowrap">
                              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shrink-0" /> {locale.schedules.legendMissed}
                            </span>
                          </div>
                        </div>

                        <div className="p-4 sm:p-5 space-y-2.5">
                          {/* Enlarged Weekday Header Strip */}
                          <div className="grid grid-cols-7 gap-2 text-center text-sm sm:text-base font-black rounded-xl bg-slate-50/90 border border-slate-100 py-2.5">
                            {locale.schedules.calendarHeaders.map((h, i) => (
                              <div
                                key={h}
                                className={`whitespace-nowrap ${i === 0 ? 'text-rose-500' : i === 6 ? 'text-sky-600' : 'text-slate-600'
                                  }`}
                              >
                                {h}
                              </div>
                            ))}
                          </div>

                          {/* Enlarged Comfortable Day Grid */}
                          <div
                            key={`cal-grid-${calendarDate.getFullYear()}-${calendarDate.getMonth()}`}
                            className="grid grid-cols-7 gap-2 sm:gap-2.5 animate-calendar-month"
                          >
                            {calendarDays.map((dayNum, idx) => {
                              const colIdx = idx % 7;
                              const isWeekend = colIdx === 0 || colIdx === 6;
                              if (dayNum === null) {
                                return (
                                  <div
                                    key={`empty-${idx}`}
                                    className="h-[104px] sm:h-[120px] lg:h-[132px] rounded-2xl bg-slate-50/55 border border-dashed border-slate-100"
                                  />
                                );
                              }
                              const year = calendarDate.getFullYear();
                              const month = calendarDate.getMonth();
                              const dateIso = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                              const today = new Date();
                              const isToday =
                                dayNum === today.getDate() && month === today.getMonth() && year === today.getFullYear();

                              const dayState = calendarDayStateByDate.get(dateIso);
                              const customForDay = dayState?.customForDay ?? [];
                              const firstCustomName = dayState?.firstCustomName ?? null;
                              const planDay = dayState?.planDay;
                              const isTraining = Boolean(dayState?.isTraining);
                              const cellStatus = dayState?.cellStatus ?? 'REST';
                              const hasExplicitRest = customForDay.some((s) => s.status === 'REST');
                              const hasEvent = customForDay.length > 0 || (isTraining && Boolean(planDay));

                              const tileToneClass = isToday
                                ? 'border-emerald-400 border-t-[3px] border-t-emerald-500 bg-gradient-to-b from-emerald-50/85 to-white ring-2 ring-emerald-400/25 shadow-sm'
                                : hasEvent && cellStatus === 'COMPLETED'
                                  ? 'border-sky-200 border-t-[3px] border-t-sky-500 bg-sky-50/45 hover:bg-sky-50/80'
                                  : hasEvent && cellStatus === 'ACTIVE'
                                    ? 'border-emerald-200 border-t-[3px] border-t-emerald-500 bg-emerald-50/35 hover:bg-emerald-50/70'
                                    : hasEvent && cellStatus === 'MISSED'
                                      ? 'border-rose-200 border-t-[3px] border-t-rose-400 bg-rose-50/40 hover:bg-rose-50/70'
                                      : hasExplicitRest
                                        ? 'border-amber-200 border-t-[3px] border-t-amber-400 bg-amber-50/35 hover:bg-amber-50/70'
                                        : isWeekend
                                          ? 'border-slate-200/75 bg-slate-50/60 hover:border-sky-300 hover:bg-white'
                                          : 'border-slate-200/80 bg-white hover:border-emerald-300 hover:shadow-xs';

                              return (
                                <button
                                  key={dateIso}
                                  type="button"
                                  style={{ animationDelay: `${Math.min(idx, 35) * 8}ms` }}
                                  onClick={() => {
                                    setSelectedCalendarDateIso(dateIso);
                                    setScheduleModalMode('day_detail');
                                  }}
                                  className={`group calendar-day-tile animate-card-enter h-[104px] sm:h-[120px] lg:h-[132px] rounded-2xl border p-2.5 sm:p-3 flex flex-col justify-between text-left transition-all cursor-pointer ${tileToneClass}`}
                                >
                                  <div className="w-full flex items-center justify-between gap-1.5">
                                    <span
                                      className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-base sm:text-lg font-black transition-transform tabular-nums ${isToday
                                          ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-xs animate-status-halo'
                                          : colIdx === 0
                                            ? 'text-rose-500 group-hover:bg-rose-50'
                                            : colIdx === 6
                                              ? 'text-sky-600 group-hover:bg-sky-50'
                                              : 'text-slate-800 group-hover:bg-slate-100'
                                        }`}
                                    >
                                      {dayNum}
                                    </span>
                                    {customForDay.length > 1 ? (
                                      <span className="rounded-full bg-slate-900/5 border border-slate-200 px-2 py-0.5 text-xs font-black text-slate-700">
                                        +{customForDay.length - 1}
                                      </span>
                                    ) : !hasEvent ? (
                                      <span className="opacity-0 group-hover:opacity-100 transition-opacity text-xs sm:text-sm font-extrabold text-emerald-600">
                                        + นัด
                                      </span>
                                    ) : null}
                                  </div>

                                  <div className="w-full space-y-1 min-h-[34px] flex flex-col justify-end">
                                    {customForDay.length > 0 ? (
                                      <>
                                        <span
                                          className={`inline-flex items-center gap-1.5 self-start whitespace-nowrap rounded-lg px-2.5 py-1 text-xs sm:text-[13px] font-extrabold ${cellStatus === 'COMPLETED'
                                              ? 'bg-sky-100 text-sky-800'
                                              : cellStatus === 'REST'
                                                ? 'bg-amber-100 text-amber-800'
                                                : cellStatus === 'MISSED'
                                                  ? 'bg-rose-100 text-rose-800'
                                                  : 'bg-emerald-100 text-emerald-800'
                                            }`}
                                        >
                                          <span
                                            className={`h-2 w-2 rounded-full shrink-0 ${cellStatus === 'COMPLETED'
                                                ? 'bg-sky-500'
                                                : cellStatus === 'REST'
                                                  ? 'bg-amber-500'
                                                  : cellStatus === 'MISSED'
                                                    ? 'bg-rose-500'
                                                    : 'bg-emerald-500'
                                              }`}
                                          />
                                          {cellStatus === 'COMPLETED'
                                            ? locale.schedules.statusCompleted
                                            : cellStatus === 'REST'
                                              ? locale.schedules.statusRest
                                              : cellStatus === 'MISSED'
                                                ? locale.schedules.statusMissed
                                                : locale.schedules.statusActive}
                                        </span>
                                        {firstCustomName && (
                                          <div className="w-full truncate text-xs sm:text-sm font-bold text-slate-700 leading-snug">
                                            {firstCustomName}
                                          </div>
                                        )}
                                      </>
                                    ) : isTraining && planDay ? (
                                      <span
                                        className={`inline-flex items-center gap-1.5 self-start whitespace-nowrap rounded-lg px-2.5 py-1 text-xs sm:text-[13px] font-extrabold ${cellStatus === 'COMPLETED'
                                            ? 'bg-sky-100 text-sky-800'
                                            : 'bg-emerald-100 text-emerald-800'
                                          }`}
                                      >
                                        <span
                                          className={`h-2 w-2 rounded-full shrink-0 ${cellStatus === 'COMPLETED' ? 'bg-sky-500' : 'bg-emerald-500'
                                            }`}
                                        />
                                        {cellStatus === 'COMPLETED'
                                          ? locale.schedules.statusCompleted
                                          : lang === 'cn'
                                            ? planDay.activityType === 'physio_exercise'
                                              ? 'AI 训练'
                                              : '认知游戏'
                                            : lang === 'en'
                                              ? planDay.activityType === 'physio_exercise'
                                                ? 'AI Rehab'
                                                : 'Game'
                                              : planDay.activityType === 'physio_exercise'
                                                ? 'ฝึก AI'
                                                : 'มินิเกม'}
                                      </span>
                                    ) : (
                                      <span className="h-1.5 w-6 rounded-full bg-slate-200/70 group-hover:bg-emerald-300/80 transition-colors" />
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Enlarged Bottom Summary Deck: Weekly Rhythm + Monthly Appointment List */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                        {/* Left: 7-Day Weekly Rhythm Strip */}
                        <div className="md:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-sm space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-base sm:text-lg font-black text-slate-900">แผนประจำสัปดาห์</span>
                            <button
                              type="button"
                              onClick={() => setWeeklyEditorOpen((v) => !v)}
                              className="rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-3.5 py-1.5 text-sm font-extrabold text-emerald-700 cursor-pointer transition"
                            >
                              แก้ไข 7 วัน
                            </button>
                          </div>
                          <div className="grid grid-cols-7 gap-2">
                            {weeklySchedule.map((day, idx) => {
                              const isTrain = day.dayType === 'training';
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setWeeklyEditorOpen(true)}
                                  className={`rounded-2xl border px-1.5 py-3.5 flex flex-col items-center justify-center gap-1.5 transition cursor-pointer ${isTrain
                                      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80'
                                      : 'border-slate-200/80 bg-slate-50/70 text-slate-500 hover:border-slate-300'
                                    }`}
                                >
                                  <span className="text-xs sm:text-sm font-black">{locale.schedules.calendarHeaders[idx]}</span>
                                  <span
                                    className={`h-3 w-3 rounded-full ${isTrain ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                  />
                                  <span className="text-xs font-extrabold truncate max-w-full">
                                    {isTrain
                                      ? day.activityType === 'physio_exercise'
                                        ? 'AI'
                                        : 'เกม'
                                      : 'พัก'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Right: Scheduled Sessions in Current Month */}
                        <div className="md:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-sm space-y-3">
                          {(() => {
                            const monthEvents = Array.from(calendarDayStateByDate.values()).filter(
                              (d) => d.customForDay.length > 0 || (d.isTraining && d.planDay),
                            );
                            return (
                              <>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-base sm:text-lg font-black text-slate-900">
                                    รายการนัดเดือนนี้ ({monthEvents.length})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedCalendarDateIso(formatLocalIsoDate());
                                      setScheduleModalMode('create');
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-1.5 text-sm font-extrabold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition"
                                  >
                                    <Plus className="h-4 w-4" /> เพิ่มนัด
                                  </button>
                                </div>
                                {monthEvents.length === 0 ? (
                                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-sm font-semibold text-slate-500">
                                    ยังไม่มีนัดหมายในเดือนนี้ — คลิกวันที่บนปฏิทินเพื่อเพิ่มตารางฝึก
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[220px] overflow-y-auto pr-1">
                                    {monthEvents.slice(0, 8).map((ev) => (
                                      <button
                                        key={ev.dateIso}
                                        type="button"
                                        onClick={() => {
                                          setSelectedCalendarDateIso(ev.dateIso);
                                          setScheduleModalMode('day_detail');
                                        }}
                                        className="flex items-center justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 hover:border-emerald-300 hover:bg-emerald-50/40 px-4 py-3 text-left transition cursor-pointer"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span className="rounded-xl bg-white border border-slate-200 px-2.5 py-1 font-mono text-xs sm:text-sm font-black text-[#0F4C81] shrink-0">
                                            {ev.dateIso.slice(8, 10)}/{ev.dateIso.slice(5, 7)}
                                          </span>
                                          <span className="text-sm sm:text-base font-extrabold text-slate-800 truncate">
                                            {ev.firstCustomName || (ev.planDay?.activityType === 'physio_exercise' ? 'ฝึก AI กายภาพ' : 'มินิเกมการ์ด')}
                                          </span>
                                        </div>
                                        <span
                                          className={`shrink-0 rounded-full px-3 py-1 text-xs sm:text-sm font-black ${ev.cellStatus === 'COMPLETED'
                                              ? 'bg-sky-100 text-sky-700'
                                              : ev.cellStatus === 'REST'
                                                ? 'bg-amber-100 text-amber-800'
                                                : ev.cellStatus === 'MISSED'
                                                  ? 'bg-rose-100 text-rose-700'
                                                  : 'bg-emerald-100 text-emerald-700'
                                            }`}
                                        >
                                          {ev.cellStatus === 'COMPLETED'
                                            ? locale.schedules.statusCompleted
                                            : ev.cellStatus === 'REST'
                                              ? locale.schedules.statusRest
                                              : ev.cellStatus === 'MISSED'
                                                ? locale.schedules.statusMissed
                                                : locale.schedules.statusActive}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm max-h-[calc(100vh-210px)] flex flex-col">
                      <div className="overflow-y-auto">
                        <table className="table-fixed w-full text-left text-sm sm:text-base">
                          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs sm:text-sm font-black text-slate-600">
                            <tr>
                              <th className="w-[15%] px-4 py-3.5">{locale.schedules.colHn}</th>
                              <th className="w-[26%] px-3 py-3.5">{locale.schedules.colPatientName}</th>
                              <th className="w-[22%] px-3 py-3.5">{locale.schedules.colPt}</th>
                              <th className="w-[21%] px-3 py-3.5">{locale.schedules.colNextAppt}</th>
                              <th className="w-[16%] px-4 py-3.5 text-right">{locale.schedules.colActions}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {patients.map((p) => {
                              const scheduledDates = Array.from(
                                new Set(
                                  (p.rehabSchedules ?? [])
                                    .filter((s) => s.status !== 'REST')
                                    .map((s) => s.scheduledDate),
                                ),
                              ).sort();
                              const apptCount =
                                scheduledDates.length > 0
                                  ? scheduledDates.length
                                  : p.id === selectedSchedulePatient?.id
                                    ? scheduleStats.total
                                    : p.nextAppointmentDate
                                      ? 1
                                      : 0;
                              const nextAppt =
                                resolveNextAppointmentDate({
                                  rehabSchedules: p.rehabSchedules,
                                  fallbackNextAppointmentDate: p.nextAppointmentDate,
                                  todayIso: todayIsoStr,
                                }) || '-';
                              return (
                                <tr key={p.id} className="hover:bg-slate-50/80 transition-colors duration-150">
                                  <td className="px-4 py-3.5 font-mono font-bold text-sky-700 truncate">{p.hn}</td>
                                  <td className="px-3 py-3.5 font-extrabold text-slate-900 truncate">{p.fullName}</td>
                                  <td className="px-3 py-3.5 text-slate-600 truncate">
                                    {ptNameMap.get(p.delegatedToPtId || p.assignedPtId) || 'กภ. ประจำคลินิก'}
                                  </td>
                                  <td className="px-3 py-3.5 font-bold text-emerald-700 truncate">
                                    {nextAppt} ({apptCount})
                                  </td>
                                  <td className="px-4 py-3.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedSchedulePatientId(p.id);
                                        setScheduleSubTab('individual');
                                      }}
                                      className="whitespace-nowrap rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2 text-sm font-extrabold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition"
                                    >
                                      {locale.schedules.openCalendarBtn}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 6: SECURITY & AUDIT */}
            {activeTab === 'security' && (
              <div className="space-y-4 sm:space-y-5 flex-1 min-h-0 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border-2 border-slate-200/90 bg-white p-1.5 shadow-xs text-base sm:text-lg font-extrabold">
                    {(
                      [
                        { id: 'calls', label: `${locale.security.tabCalls} (${staffCalls.length})`, Icon: Bell },
                        { id: 'audit', label: `${locale.security.tabAudit} (${auditLogs.length})`, Icon: Clock },
                        { id: 'sessions', label: `${locale.security.tabSessions} (${activeSessions.length})`, Icon: Users },
                        { id: 'bans', label: `${locale.security.tabBans} (${bannedTargets.length})`, Icon: Ban },
                        { id: 'kiosks', label: `${locale.security.tabKiosks} (${kiosks.length})`, Icon: Monitor },
                      ] as const
                    ).map((sub) => {
                      const isSubActive = securitySubTab === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setSecuritySubTab(sub.id)}
                          className={`relative whitespace-nowrap h-12 sm:h-13 px-4 sm:px-5 inline-flex items-center justify-center gap-2 rounded-xl transition-colors cursor-pointer ${
                            isSubActive ? 'text-white font-black' : 'text-slate-700 hover:bg-slate-50 hover:text-[#071E44]'
                          }`}
                        >
                          {isSubActive && (
                            <motion.span
                              layoutId="admin-security-subtab-pill"
                              transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                              className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#071E44] to-[#0284C7] shadow-xs"
                            />
                          )}
                          <sub.Icon className="relative z-10 h-5 w-5 shrink-0" />
                          <span className="relative z-10">{sub.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={creatingCall}
                      onClick={() => {
                        void submitStaffCall(
                          kiosks[0]?.kioskId || 'KIOSK-OPD-01',
                          'ทดสอบสัญญาณเรียกเจ้าหน้าที่จากหน้าตู้ Kiosk',
                        );
                      }}
                      className="whitespace-nowrap h-12 sm:h-13 px-5 inline-flex items-center justify-center rounded-2xl border-2 border-amber-300 bg-amber-50 text-base sm:text-lg font-extrabold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer shrink-0 transition-colors"
                    >
                      {locale.security.testAlertBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshAll()}
                      className="flex h-12 w-12 sm:h-13 sm:w-13 items-center justify-center rounded-2xl bg-gradient-to-r from-[#0F4C81] to-[#0D9488] text-white hover:brightness-105 cursor-pointer shrink-0 shadow-xs"
                      title={locale.staff.refreshTitle}
                    >
                      <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {openStaffCalls.length > 0 && (
                  <div className="rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-3.5 text-white shadow-sm flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Bell className="h-6 w-6 animate-bounce shrink-0" />
                      <span className="text-lg sm:text-xl font-black truncate">
                        {locale.security.emergencyBannerTitle} ({openStaffCalls.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSecuritySubTab('calls')}
                      className="whitespace-nowrap h-11 px-5 inline-flex items-center justify-center shrink-0 rounded-xl bg-white text-base font-extrabold text-blue-700 hover:bg-blue-50 cursor-pointer"
                    >
                      {locale.security.viewCallsBtn}
                    </button>
                  </div>
                )}

                {securitySubTab === 'calls' && (
                  <div className="space-y-4 sm:space-y-5 flex-1 min-h-0 flex flex-col">
                    {/* Spacious Manual Staff Call / Dispatch Form */}
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const trimmed = callReason.trim();
                        if (!trimmed) {
                          flashBanner('error', 'กรุณาระบุสาเหตุหรือข้อความสำหรับเรียกเจ้าหน้าที่');
                          return;
                        }
                        const ok = await submitStaffCall(
                          callKioskId || kiosks[0]?.kioskId || 'KIOSK-OPD-01',
                          trimmed,
                          callPatientId || null,
                        );
                        if (ok) {
                          setCallReason('');
                        }
                      }}
                      className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4 shrink-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                          {lang === 'cn' ? '呼叫医护' : lang === 'en' ? 'Dispatch Staff Call' : 'สร้างคำเรียกเจ้าหน้าที่'}
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {[
                            'ปวด/เวียนศีรษะระหว่างฝึก',
                            'ช่วยปรับกล้อง/ระยะยืน',
                            'ช่วยสแกนใบหน้า',
                          ].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setCallReason(preset)}
                              className="rounded-xl border-2 border-sky-200 bg-sky-50 px-3.5 py-2 text-sm sm:text-base font-extrabold text-sky-800 hover:bg-sky-100 cursor-pointer transition-colors"
                            >
                              + {preset}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                        <div className="lg:col-span-3">
                          <select
                            value={callKioskId}
                            onChange={(e) => setCallKioskId(e.target.value)}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                          >
                            {kiosks.length > 0 ? (
                              kiosks.map((k) => (
                                <option key={k.kioskId} value={k.kioskId}>
                                  {k.kioskId}
                                </option>
                              ))
                            ) : (
                              <option value="KIOSK-OPD-01">KIOSK-OPD-01</option>
                            )}
                          </select>
                        </div>
                        <div className="lg:col-span-3">
                          <select
                            value={callPatientId}
                            onChange={(e) => setCallPatientId(e.target.value)}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                          >
                            <option value="">
                              {lang === 'cn' ? '— 患者 —' : lang === 'en' ? '— Patient —' : '— ไม่ระบุคนไข้ —'}
                            </option>
                            {patients.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.fullName} ({p.hn})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-4">
                          <input
                            type="text"
                            maxLength={240}
                            value={callReason}
                            onChange={(e) => setCallReason(e.target.value)}
                            placeholder={lang === 'cn' ? '原因...' : lang === 'en' ? 'Call reason...' : 'ระบุสาเหตุ...'}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-semibold text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-2">
                          <button
                            type="submit"
                            disabled={creatingCall}
                            className="w-full h-13 sm:h-14 rounded-2xl bg-rose-600 px-5 text-lg sm:text-xl font-black text-white shadow-sm hover:bg-rose-500 disabled:opacity-50 cursor-pointer transition-colors"
                          >
                            {creatingCall ? '...' : lang === 'cn' ? '+ 呼叫' : lang === 'en' ? '+ Send' : '+ เรียก'}
                          </button>
                        </div>
                      </div>
                    </form>

                    <div className="rounded-[26px] border-2 border-slate-200 bg-white shadow-sm overflow-hidden flex-1 min-h-[340px] flex flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-100 px-5 sm:px-6 py-4 shrink-0">
                        <span className="text-xl sm:text-2xl font-black text-slate-900">{locale.security.callsTableTitle}</span>
                        <div className="flex items-center gap-3">
                          {staffCalls.some((c) => c.status === 'resolved') && (
                            <button
                              type="button"
                              onClick={async () => {
                                const resolvedIds = staffCalls
                                  .filter((c) => c.status === 'resolved')
                                  .map((c) => c.id);
                                setStaffCalls((prev) => prev.filter((c) => c.status !== 'resolved'));
                                try {
                                  await Promise.all(resolvedIds.map((id) => apiClient.deleteStaffCall(id)));
                                  flashBanner('success', `ล้างรายการที่แก้ไขแล้วจำนวน ${resolvedIds.length} รายการ`);
                                } catch (err) {
                                  flashBanner(
                                    'error',
                                    err instanceof Error ? err.message : 'ไม่สามารถล้างรายการได้',
                                  );
                                  await refreshAll();
                                }
                              }}
                              className="inline-flex h-10 items-center gap-1.5 rounded-xl border-2 border-slate-200 bg-slate-50 px-3.5 text-sm sm:text-base font-extrabold text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4 text-slate-500" />
                              <span>{lang === 'cn' ? '清除已处理' : lang === 'en' ? 'Clear' : 'ล้างที่เสร็จ'}</span>
                            </button>
                          )}
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-sm sm:text-base font-extrabold text-emerald-700 whitespace-nowrap">
                            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
                            <span>{locale.security.callsPollNote}</span>
                          </span>
                        </div>
                      </div>
                      <div className="overflow-x-auto overflow-y-auto flex-1">
                        <table className="w-full min-w-[760px] text-left text-base sm:text-lg">
                          <thead className="sticky top-0 z-10 bg-slate-50 text-sm sm:text-base font-extrabold text-slate-600 border-b border-slate-200">
                            <tr>
                              <th className="w-[19%] px-5 py-3.5">{locale.security.colTime}</th>
                              <th className="w-[16%] px-3 py-3.5">{locale.security.colKiosk}</th>
                              <th className="w-[30%] px-3 py-3.5">{locale.security.colReason}</th>
                              <th className="w-[14%] px-3 py-3.5">{locale.security.colStatus}</th>
                              <th className="w-[21%] px-5 py-3.5 text-right">{locale.security.colActions}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {staffCalls.map((call) => {
                              const patientLabel = call.patientId
                                ? patientNameMap.get(call.patientId) ?? call.patientId
                                : null;
                              return (
                                <tr key={call.id} className="hover:bg-slate-50/80 transition-colors duration-150">
                                  <td className="px-5 py-4 text-sm sm:text-base font-semibold text-slate-700 whitespace-nowrap">
                                    {lang === 'th'
                                      ? formatThaiDateTime(call.createdAt)
                                      : new Date(call.createdAt).toLocaleString(lang === 'cn' ? 'zh-CN' : 'en-US')}
                                  </td>
                                  <td className="px-3 py-4">
                                    <span className="inline-block max-w-full truncate rounded-xl bg-sky-50 border border-sky-200 px-3 py-1 text-sm sm:text-base font-extrabold text-sky-700">
                                      {call.kioskId}
                                    </span>
                                  </td>
                                  <td className="px-3 py-4">
                                    <div className="text-base sm:text-lg font-extrabold text-rose-600 break-words">{call.reason}</div>
                                    {patientLabel && (
                                      <div className="mt-1 inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-slate-600 max-w-full">
                                        <User className="h-4 w-4 shrink-0" />
                                        <span className="truncate">{patientLabel}</span>
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-4">
                                    <span
                                      className={`inline-flex items-center whitespace-nowrap rounded-full px-3.5 py-1 text-sm sm:text-base font-extrabold ${call.status === 'resolved'
                                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                          : call.status === 'acknowledged'
                                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                            : 'bg-sky-50 text-sky-700 border border-sky-200'
                                        }`}
                                    >
                                      {call.status === 'resolved'
                                        ? locale.security.statusResolved
                                        : call.status === 'acknowledged'
                                          ? locale.security.statusAck
                                          : locale.security.statusOpen}
                                    </span>
                                  </td>
                                  <td className="px-5 py-4 text-right">
                                    <div className="inline-flex items-center justify-end gap-2">
                                      {call.status === 'open' && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            setStaffCalls((prev) =>
                                              prev.map((c) =>
                                                c.id === call.id ? { ...c, status: 'acknowledged' } : c,
                                              ),
                                            );
                                            try {
                                              await apiClient.acknowledgeStaffCall(call.id);
                                              flashBanner('success', `รับเรื่องแจ้งเตือนจาก ${call.kioskId} แล้ว`);
                                              void refreshAll();
                                            } catch (err) {
                                              flashBanner(
                                                'error',
                                                err instanceof Error ? err.message : 'ไม่สามารถรับเรื่องคำเรียกได้',
                                              );
                                              await refreshAll();
                                            }
                                          }}
                                          className="whitespace-nowrap h-10 rounded-xl border-2 border-amber-300 bg-amber-50 px-3.5 text-sm sm:text-base font-extrabold text-amber-900 hover:bg-amber-100 cursor-pointer"
                                        >
                                          {locale.security.ackBtn}
                                        </button>
                                      )}
                                      {call.status !== 'resolved' && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            setStaffCalls((prev) =>
                                              prev.map((c) =>
                                                c.id === call.id ? { ...c, status: 'resolved' } : c,
                                              ),
                                            );
                                            try {
                                              await apiClient.resolveStaffCall(call.id);
                                              flashBanner('success', `ปิดเคสช่วยเหลือจาก ${call.kioskId} แล้ว`);
                                              void refreshAll();
                                            } catch (err) {
                                              flashBanner(
                                                'error',
                                                err instanceof Error ? err.message : 'ไม่สามารถปิดเคสคำเรียกได้',
                                              );
                                              await refreshAll();
                                            }
                                          }}
                                          className="whitespace-nowrap h-10 rounded-xl bg-emerald-600 px-3.5 text-sm sm:text-base font-extrabold text-white hover:bg-emerald-500 cursor-pointer"
                                        >
                                          {locale.security.resolveBtn}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        title="ลบรายการ"
                                        onClick={async () => {
                                          setStaffCalls((prev) => prev.filter((c) => c.id !== call.id));
                                          try {
                                            await apiClient.deleteStaffCall(call.id);
                                            flashBanner('success', 'ลบรายการคำเรียกเจ้าหน้าที่เรียบร้อย');
                                          } catch (err) {
                                            flashBanner(
                                              'error',
                                              err instanceof Error ? err.message : 'ไม่สามารถลบรายการได้',
                                            );
                                            await refreshAll();
                                          }
                                        }}
                                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border-2 border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                      >
                                        <Trash2 className="h-5 w-5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                            {staffCalls.length === 0 && (
                              <tr>
                                <td colSpan={5} className="px-6 py-16 text-center text-xl sm:text-2xl font-bold text-slate-400">
                                  {locale.security.emptyCalls}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}

                {securitySubTab === 'audit' && (
                  <div className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 space-y-4 flex-1 min-h-0 flex flex-col">
                    {!isAdmin ? (
                      <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-5 text-lg font-extrabold text-amber-800">
                        403: เฉพาะ Admin เท่านั้น
                      </div>
                    ) : (
                      <>
                        <div className="relative max-w-xl shrink-0">
                          <Search className="h-5 w-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                          <input
                            value={auditSearch}
                            onChange={(e) => setAuditSearch(e.target.value)}
                            placeholder={lang === 'cn' ? '筛选审计日志...' : lang === 'en' ? 'Filter audit logs...' : 'กรอง Action, ชื่อ, IP...'}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 pl-12 pr-4 text-base sm:text-lg font-semibold text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                        <div className="space-y-2.5 flex-1 min-h-0 max-h-[65vh] overflow-y-auto pr-1">
                          {filteredAuditLogs.map((log) => (
                            <div
                              key={log.id}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-slate-100 bg-slate-50/80 px-5 py-4 text-base sm:text-lg hover:bg-white hover:border-slate-200 transition-colors"
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-black text-indigo-700">{log.eventType}</span>
                                  <span className="font-extrabold text-slate-900">{log.actorName}</span>
                                  <span className="text-sm sm:text-base font-bold text-slate-500">({log.actorRole})</span>
                                </div>
                                <div className="text-sm sm:text-base text-slate-600 break-words">{log.detail}</div>
                              </div>
                              <div className="text-right text-sm sm:text-base text-slate-500 font-mono whitespace-nowrap">
                                <div className="font-bold text-slate-700">{log.ipAddress}</div>
                                <div>
                                  {lang === 'th'
                                    ? formatThaiDateTime(log.createdAt)
                                    : new Date(log.createdAt).toLocaleString(lang === 'cn' ? 'zh-CN' : 'en-US')}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {securitySubTab === 'sessions' && (
                  <div className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 space-y-3 flex-1 min-h-0 overflow-y-auto">
                    {!isAdmin ? (
                      <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-5 text-lg font-extrabold text-amber-800">
                        403: เฉพาะ Admin เท่านั้น
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {activeSessions.map((s) => (
                          <div
                            key={s.token}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-slate-200 px-5 py-4 text-base sm:text-lg"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 font-black text-slate-900 text-lg sm:text-xl">
                                <span>{ptNameMap.get(s.userId) ?? s.userId}</span>
                                <span className="rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-0.5 font-mono text-sm font-extrabold uppercase text-slate-700">
                                  {s.role}
                                </span>
                              </div>
                              <div className="font-mono text-sm sm:text-base text-slate-600 break-all">
                                IP: {s.ipAddress} • {lang === 'th' ? formatThaiDateTime(s.createdAt) : new Date(s.createdAt).toLocaleString(lang === 'cn' ? 'zh-CN' : 'en-US')}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={async () => {
                                if (submitting) return;
                                setSubmitting(true);
                                try {
                                  await apiClient.forceLogoutUser(s.userId);
                                  flashBanner('success', 'เตะเซสชันออกจากระบบเรียบร้อย');
                                  await refreshAll();
                                } catch (err) {
                                  flashBanner(
                                    'error',
                                    err instanceof Error ? err.message : 'ไม่สามารถเตะเซสชันออกจากระบบได้',
                                  );
                                } finally {
                                  setSubmitting(false);
                                }
                              }}
                              className="whitespace-nowrap h-11 px-5 inline-flex items-center justify-center rounded-xl bg-rose-600 text-base font-extrabold text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              {lang === 'cn' ? '强制注销' : lang === 'en' ? 'Kick' : 'เตะออก'}
                            </button>
                          </div>
                        ))}
                        {activeSessions.length === 0 && (
                          <p className="text-center text-xl font-bold text-slate-400 py-12">ไม่มีเซสชันออนไลน์</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {securitySubTab === 'bans' && (
                  <div className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 space-y-4 flex-1 min-h-0 flex flex-col">
                    {!isAdmin ? (
                      <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-5 text-lg font-extrabold text-amber-800">
                        403: เฉพาะ Admin เท่านั้น
                      </div>
                    ) : (
                      <>
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!banValue.trim() || submitting) return;
                            setSubmitting(true);
                            try {
                              await apiClient.banTarget(banType, banValue.trim(), banReason.trim() || 'Security block');
                              setBanValue('');
                              setBanReason('');
                              flashBanner('success', 'เพิ่มรายการแบนเรียบร้อยแล้ว');
                              await refreshAll();
                            } catch (err) {
                              flashBanner(
                                'error',
                                err instanceof Error ? err.message : 'เพิ่มรายการแบนไม่สำเร็จ',
                              );
                            } finally {
                              setSubmitting(false);
                            }
                          }}
                          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-base sm:text-lg shrink-0"
                        >
                          <select
                            value={banType}
                            onChange={(e) => setBanType(e.target.value as 'ip' | 'device')}
                            className="h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 font-bold text-slate-900"
                          >
                            <option value="ip">IP Address</option>
                            <option value="device">Device ID</option>
                          </select>
                          <input
                            required
                            value={banValue}
                            onChange={(e) => setBanValue(e.target.value)}
                            placeholder="192.168.1.50"
                            className="h-13 sm:h-14 rounded-2xl border-2 border-slate-200 px-4 font-mono font-semibold"
                          />
                          <input
                            value={banReason}
                            onChange={(e) => setBanReason(e.target.value)}
                            placeholder={lang === 'cn' ? '原因...' : lang === 'en' ? 'Reason...' : 'สาเหตุ...'}
                            className="h-13 sm:h-14 rounded-2xl border-2 border-slate-200 px-4 font-semibold"
                          />
                          <button
                            type="submit"
                            disabled={submitting}
                            className="whitespace-nowrap h-13 sm:h-14 px-5 inline-flex items-center justify-center gap-2 rounded-2xl bg-rose-600 text-lg font-black text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
                          >
                            <Ban className="h-5 w-5 shrink-0" />
                            <span>{lang === 'cn' ? '封禁' : lang === 'en' ? 'Ban' : 'แบน'}</span>
                          </button>
                        </form>

                        <div className="space-y-2.5 flex-1 min-h-0 overflow-y-auto">
                          {bannedTargets.map((b) => (
                            <div
                              key={b.id}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-rose-200 bg-rose-50/50 px-5 py-4 text-base sm:text-lg"
                            >
                              <div className="min-w-0 break-words">
                                <span className="font-mono font-black text-rose-700 mr-2.5">
                                  [{b.targetType.toUpperCase()}] {b.value}
                                </span>
                                <span className="font-semibold text-slate-700">{b.reason}</span>
                              </div>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={async () => {
                                  if (submitting) return;
                                  setSubmitting(true);
                                  try {
                                    await apiClient.unbanTarget(b.id);
                                    flashBanner('success', `ปลดแบน ${b.value} แล้ว`);
                                    await refreshAll();
                                  } catch (err) {
                                    flashBanner(
                                      'error',
                                      err instanceof Error ? err.message : 'ปลดแบนไม่สำเร็จ',
                                    );
                                  } finally {
                                    setSubmitting(false);
                                  }
                                }}
                                className="whitespace-nowrap h-11 px-5 rounded-xl border-2 border-slate-200 bg-white text-base font-extrabold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                {lang === 'cn' ? '解封' : lang === 'en' ? 'Unban' : 'ปลดแบน'}
                              </button>
                            </div>
                          ))}
                          {bannedTargets.length === 0 && (
                            <p className="text-center text-xl font-bold text-slate-400 py-12">ไม่มีรายการที่ถูกแบน</p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {securitySubTab === 'kiosks' && (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
                    <div className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="text-xl sm:text-2xl font-black text-slate-900">{locale.security.kioskPanelTitle}</h3>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setNewKioskCode(`KIOSK-OPD-0${kiosks.length + 1}`);
                              setNewKioskLocation('OPD Rehab Zone B');
                              setRegisterKioskModalOpen(true);
                            }}
                            className="whitespace-nowrap h-11 px-5 inline-flex items-center justify-center shrink-0 rounded-xl bg-emerald-600 text-base font-extrabold text-white hover:bg-emerald-500 cursor-pointer"
                          >
                            {locale.security.registerKioskBtn}
                          </button>
                        )}
                      </div>
                      <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                        {kiosks.map((k) => (
                          <div
                            key={k.kioskId}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-slate-200 bg-slate-50/70 px-5 py-4 text-base sm:text-lg"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 font-black text-slate-900 text-lg sm:text-xl">
                                <span>{k.kioskId}</span>
                                {k.pairingToken && (
                                  <span className="rounded-lg bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 font-mono text-sm font-bold text-indigo-700">
                                    {k.pairingToken}
                                  </span>
                                )}
                              </div>
                              <div className="text-sm sm:text-base font-semibold text-slate-600">
                                {k.location} • {k.currentState}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span
                                className={`whitespace-nowrap rounded-full px-3.5 py-1 text-sm sm:text-base font-extrabold ${k.online ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-200 text-slate-600'
                                  }`}
                              >
                                {k.online ? 'Online' : 'Offline'}
                              </span>
                              {isAdmin && k.kioskId !== 'KIOSK-OPD-01' && (
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={async () => {
                                    if (submitting) return;
                                    setSubmitting(true);
                                    try {
                                      await apiClient.deleteKiosk(k.kioskId);
                                      flashBanner('success', `ลบ Kiosk ${k.kioskId} แล้ว`);
                                      await refreshAll();
                                    } catch (err) {
                                      flashBanner(
                                        'error',
                                        err instanceof Error ? err.message : 'ลบ Kiosk ไม่สำเร็จ',
                                      );
                                    } finally {
                                      setSubmitting(false);
                                    }
                                  }}
                                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 cursor-pointer"
                                >
                                  <Trash2 className="h-5 w-5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-[26px] border-2 border-slate-200 bg-white p-5 sm:p-6 space-y-4 text-base sm:text-lg">
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900">{locale.security.securitySettingsTitle}</h3>
                      <label className="flex items-center justify-between gap-4 rounded-2xl border-2 border-slate-200 px-5 py-4 cursor-pointer">
                        <span className="font-extrabold text-slate-800">
                          {lang === 'cn' ? 'AI 人脸识别 (1024D)' : lang === 'en' ? 'AI Face Scan (1024D)' : 'AI Face Scan (1024D)'}
                        </span>
                        <input
                          type="checkbox"
                          disabled={!isAdmin}
                          checked={systemSettings.aiFaceScanEnabled}
                          onChange={async (e) => {
                            try {
                              const updated = await apiClient.updateSystemSettings({
                                aiFaceScanEnabled: e.target.checked,
                              });
                              setSystemSettings(updated);
                            } catch (err) {
                              flashBanner('error', err instanceof Error ? err.message : 'อัปเดตการตั้งค่าไม่สำเร็จ');
                            }
                          }}
                          className="h-6 w-6 accent-emerald-600 cursor-pointer"
                        />
                      </label>
                      <div className="rounded-2xl border-2 border-slate-200 px-5 py-4 space-y-3">
                        <div className="flex justify-between font-extrabold text-slate-800">
                          <span>Face Threshold</span>
                          <span className="font-mono text-xl font-black text-emerald-700">{systemSettings.aiFaceThreshold.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          disabled={!isAdmin}
                          min={0.5}
                          max={0.95}
                          step={0.01}
                          value={systemSettings.aiFaceThreshold}
                          onChange={(e) => {
                            const nextVal = Number(e.target.value);
                            setSystemSettings((prev) => ({ ...prev, aiFaceThreshold: nextVal }));
                            if (thresholdTimerRef.current !== null) window.clearTimeout(thresholdTimerRef.current);
                            thresholdTimerRef.current = window.setTimeout(() => {
                              thresholdTimerRef.current = null;
                              void apiClient
                                .updateSystemSettings({ aiFaceThreshold: nextVal })
                                .then((updated) => setSystemSettings(updated))
                                .catch((err) => {
                                  flashBanner('error', err instanceof Error ? err.message : 'บันทึก Threshold ไม่สำเร็จ');
                                });
                            }, 250);
                          }}
                          className="w-full h-3 accent-emerald-600 cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 7: PERSONAL PROFILE & CASE DELEGATION */}
            {activeTab === 'profile' && (
              <div className="space-y-5 flex-1 min-h-0 flex flex-col pb-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center gap-1.5 rounded-2xl border-2 border-slate-200 bg-white p-1.5 text-base sm:text-lg font-extrabold shadow-xs">
                    <button
                      type="button"
                      onClick={() => setProfileSubTab('info')}
                      className={`relative whitespace-nowrap h-12 sm:h-13 px-5 sm:px-6 inline-flex items-center gap-2 rounded-xl transition-colors cursor-pointer ${profileSubTab === 'info' ? 'text-white font-black' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                    >
                      {profileSubTab === 'info' && (
                        <motion.span
                          layoutId="admin-profile-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                          className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#059669] to-[#10B981] shadow-xs"
                        />
                      )}
                      <User className="relative z-10 h-5 w-5 shrink-0" />
                      <span className="relative z-10">ข้อมูลส่วนตัว</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileSubTab('handover')}
                      className={`relative whitespace-nowrap h-12 sm:h-13 px-5 sm:px-6 inline-flex items-center gap-2 rounded-xl transition-colors cursor-pointer ${profileSubTab === 'handover' ? 'text-white font-black' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                    >
                      {profileSubTab === 'handover' && (
                        <motion.span
                          layoutId="admin-profile-subtab-pill"
                          transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                          className="pointer-events-none absolute inset-0 rounded-xl bg-gradient-to-r from-[#0F4C81] to-[#0284C7] shadow-xs"
                        />
                      )}
                      <HeartHandshake className="relative z-10 h-5 w-5 shrink-0" />
                      <span className="relative z-10">ฝากเคสคนไข้ ({delegatedCases.length})</span>
                    </button>
                  </div>
                </div>

                {profileSubTab === 'info' ? (
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
                    {/* Left / Top Card: Spacious Live Clinician Profile Card */}
                    <div className="xl:col-span-5 admin-bento-card rounded-[28px] border-2 border-emerald-100/90 bg-white p-6 sm:p-7 space-y-5 shadow-sm relative overflow-hidden">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#071E44] via-[#0EA5E9] to-[#10B981]"
                      />
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-lg sm:text-xl font-black text-emerald-700">
                          {locale.profile.previewTitle}
                        </span>
                        <span className="rounded-full bg-emerald-50 border-2 border-emerald-200 px-4 py-1 text-sm sm:text-base font-black text-emerald-700">
                          {isAdmin ? locale.sidebar.adminRole : locale.sidebar.ptRole}
                        </span>
                      </div>

                      <div className="flex items-center gap-5">
                        <img
                          src={profileAvatarUrl}
                          alt={profileFullName || activeUserRecord.fullName}
                          className="h-24 w-24 sm:h-28 sm:w-28 shrink-0 rounded-3xl object-cover border-2 border-emerald-200 shadow-sm bg-white"
                        />
                        <div className="min-w-0 flex-1 space-y-2">
                          <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight break-words">
                            {profileFullName || activeUserRecord.fullName}
                          </h3>
                          <p className="font-mono text-base sm:text-lg font-extrabold text-sky-600 truncate">
                            @{activeUserRecord.username}
                          </p>
                          <div className="inline-flex items-center gap-2 rounded-xl bg-amber-50 border-2 border-amber-200 px-3.5 py-1.5 text-base sm:text-lg font-black text-amber-900">
                            <Award className="h-5 w-5 text-amber-600 shrink-0" />
                            <span className="font-mono">{profileLicenseNo || 'PT-44012'}</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/80 p-4">
                          <div className="text-sm sm:text-base font-bold text-slate-500">{locale.profile.phoneLabel}</div>
                          <div className="mt-1 font-mono text-xl sm:text-2xl font-black text-slate-900 truncate">
                            {profilePhone || locale.profile.noPhone}
                          </div>
                        </div>
                        <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/80 p-4">
                          <div className="text-sm sm:text-base font-bold text-slate-500">{locale.profile.patientsCountLabel}</div>
                          <div className="mt-1 text-xl sm:text-2xl font-black text-sky-700">
                            {
                              patients.filter(
                                (p) => p.assignedPtId === activeUserRecord.id || p.delegatedToPtId === activeUserRecord.id,
                              ).length
                            }{' '}
                            {locale.pts.patientsUnit}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/80 p-4">
                        <div className="text-sm sm:text-base font-bold text-slate-500">{locale.profile.specialtyLabel}</div>
                        <div className="mt-1 text-lg sm:text-xl font-black text-slate-900 break-words">
                          {profileSpecialty || 'เวชศาสตร์ฟื้นฟูกายภาพบำบัด'}
                        </div>
                      </div>

                      <div className="rounded-2xl border-2 border-emerald-100 bg-emerald-50/50 p-4 sm:p-5">
                        <div className="text-sm sm:text-base font-extrabold text-emerald-900">{locale.profile.bioLabel}</div>
                        <p className="mt-1.5 text-base sm:text-lg leading-relaxed text-slate-700">
                          {profileBio || getDefaultBioForUser(activeUserRecord)}
                        </p>
                      </div>
                    </div>

                    {/* Right / Bottom Card: Spacious Edit Personal Profile Form */}
                    <form
                      onSubmit={handleSavePersonalProfile}
                      className="xl:col-span-7 rounded-[28px] border-2 border-slate-200 bg-white p-6 sm:p-7 shadow-sm space-y-5 text-base sm:text-lg"
                    >
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900 border-b-2 border-slate-100 pb-3.5">
                        {locale.profile.editFormTitle}
                      </h3>

                      {/* Avatar + Presets */}
                      <div className="flex flex-wrap items-center gap-4">
                        <img
                          src={profileAvatarUrl}
                          alt={profileFullName}
                          className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl object-cover border-2 border-slate-200 bg-white shrink-0 shadow-xs"
                        />
                        <div className="flex-1 min-w-[220px] space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <label className="inline-flex h-12 sm:h-13 items-center gap-2 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-5 text-base sm:text-lg font-extrabold text-emerald-800 hover:bg-emerald-100 cursor-pointer transition-colors">
                              <Upload className="h-5 w-5 shrink-0" />
                              <span>{locale.profile.uploadPhotoBtn}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={handleAvatarFileChange}
                                className="hidden"
                              />
                            </label>
                            {PT_PRESET_AVATARS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                title={preset.label}
                                onClick={() => {
                                  profileDirtyRef.current = true;
                                  setProfileAvatarUrl(preset.uri);
                                }}
                                className={`rounded-2xl border-2 p-1 transition cursor-pointer ${profileAvatarUrl === preset.uri
                                    ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-200'
                                    : 'border-slate-200 bg-white hover:bg-slate-50'
                                  }`}
                              >
                                <img
                                  src={preset.uri}
                                  alt={preset.label}
                                  className="h-12 w-12 sm:h-14 sm:w-14 rounded-xl object-cover bg-white"
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Name + Phone */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">
                            {locale.profile.fullNameLabel} *
                          </label>
                          <input
                            required
                            value={profileFullName}
                            onChange={(e) => {
                              profileDirtyRef.current = true;
                              setProfileFullName(e.target.value);
                            }}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">
                            {locale.profile.phoneLabel}
                          </label>
                          <input
                            type="tel"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={10}
                            value={profilePhone}
                            onChange={(e) => {
                              profileDirtyRef.current = true;
                              setProfilePhone(e.target.value.replace(/\D/g, '').slice(0, 10));
                            }}
                            placeholder="08XXXXXXXX"
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-mono font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      {activeUserRecord.role !== 'patient' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">
                              {locale.profile.specialtyLabel}
                            </label>
                            <input
                              value={profileSpecialty}
                              onChange={(e) => {
                                profileDirtyRef.current = true;
                                setProfileSpecialty(e.target.value);
                              }}
                              className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="flex items-center justify-between gap-2 text-base sm:text-lg font-extrabold text-slate-800 mb-2">
                              <span>{locale.profile.licenseLabel}</span>
                              {!isAdminUser && (
                                <span className="inline-flex items-center gap-1 text-sm font-bold text-slate-400">
                                  <Lock className="h-4 w-4 shrink-0" /> Admin
                                </span>
                              )}
                            </label>
                            <input
                              type="text"
                              value={!isAdminUser ? (activeUserRecord.licenseNo || myProfile.licenseNo) : profileLicenseNo}
                              readOnly={!isAdminUser}
                              disabled={!isAdminUser}
                              onChange={(e) => {
                                if (!isAdminUser) return;
                                profileDirtyRef.current = true;
                                setProfileLicenseNo(e.target.value);
                              }}
                              className={
                                !isAdminUser
                                  ? 'w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-slate-100 px-4 text-base sm:text-lg font-mono font-semibold text-slate-600 cursor-not-allowed'
                                  : 'w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-mono font-bold text-slate-900 focus:border-emerald-500 focus:outline-none'
                              }
                            />
                          </div>
                        </div>
                      )}

                      {/* Bio */}
                      <div>
                        <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">
                          {locale.profile.bioLabel}
                        </label>
                        <textarea
                          rows={4}
                          value={profileBio}
                          onChange={(e) => {
                            profileDirtyRef.current = true;
                            setProfileBio(e.target.value);
                          }}
                          placeholder={locale.profile.bioPlaceholder}
                          className="w-full rounded-2xl border-2 border-slate-200 bg-white px-4 py-3.5 text-base sm:text-lg leading-relaxed text-slate-900 focus:border-emerald-500 focus:outline-none"
                        />
                      </div>

                      <div className="flex justify-end pt-1">
                        <button
                          type="submit"
                          disabled={submitting}
                          className="btn-azure-primary inline-flex h-13 sm:h-14 items-center gap-2.5 rounded-2xl px-8 text-lg sm:text-xl font-black text-white disabled:opacity-50 cursor-pointer shadow-sm"
                        >
                          <Save className="h-5 w-5 shrink-0" />
                          <span>{submitting ? locale.profile.savingBtn : locale.profile.saveBtn}</span>
                        </button>
                      </div>
                    </form>
                  </div>
                ) : (
                  /* Patient Case Delegation / Handover Sub-view */
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
                    <form
                      onSubmit={handleSubmitCaseDelegation}
                      className="xl:col-span-5 rounded-[28px] border-2 border-slate-200 bg-white p-6 sm:p-7 shadow-sm space-y-4 text-base sm:text-lg"
                    >
                      <div className="font-black text-xl sm:text-2xl text-slate-900 border-b-2 border-slate-100 pb-3.5">
                        บันทึกฝากเคสคนไข้
                      </div>

                      <div>
                        <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">คนไข้ *</label>
                        <select
                          required
                          value={delegationPatientId}
                          onChange={(e) => setDelegationPatientId(e.target.value)}
                          className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                        >
                          {patients.length === 0 ? (
                            <option value="">-- ไม่มีรายชื่อคนไข้ --</option>
                          ) : (
                            patients.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.fullName} ({p.hn}){p.delegatedToPtId ? ' • ฝากเคส' : ''}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">วันที่ *</label>
                          <input
                            required
                            type="date"
                            value={delegationDate}
                            onChange={(e) => setDelegationDate(e.target.value)}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-mono font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">PT ผู้รับ *</label>
                          <select
                            required
                            value={delegationTargetPtId}
                            onChange={(e) => setDelegationTargetPtId(e.target.value)}
                            className="w-full h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                          >
                            {ptUsers.length === 0 ? (
                              <option value="">-- ไม่มี PT --</option>
                            ) : (
                              ptUsers.map((pt) => {
                                const ptProf = resolveUserProfile(pt, profileOverrides);
                                return (
                                  <option key={pt.id} value={pt.id}>
                                    {ptProf.fullName}
                                  </option>
                                );
                              })
                            )}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-base sm:text-lg font-extrabold text-slate-800 mb-2">หมายเหตุ</label>
                        <textarea
                          rows={3}
                          value={delegationNote}
                          onChange={(e) => setDelegationNote(e.target.value)}
                          placeholder="อาการที่ต้องติดตามหรือข้อควรระวัง..."
                          className="w-full rounded-2xl border-2 border-slate-200 bg-white px-4 py-3 text-base sm:text-lg text-slate-900 focus:border-sky-500 focus:outline-none"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={submitting || patients.length === 0 || ptUsers.length === 0}
                        className="w-full h-13 sm:h-14 inline-flex items-center justify-center gap-2 rounded-2xl bg-sky-600 px-5 text-lg sm:text-xl font-black text-white shadow-sm hover:bg-sky-500 disabled:opacity-50 cursor-pointer transition-colors"
                      >
                        <CheckCircle2 className="h-5 w-5 shrink-0" />
                        <span>{submitting ? 'กำลังบันทึก...' : 'ยืนยันฝากเคส'}</span>
                      </button>
                    </form>

                    <div className="xl:col-span-7 rounded-[28px] border-2 border-slate-200 bg-white p-6 sm:p-7 shadow-sm space-y-4">
                      <h4 className="text-xl sm:text-2xl font-black text-slate-900 border-b-2 border-slate-100 pb-3.5">
                        เคสที่ฝากดูแลอยู่ ({delegatedCases.length})
                      </h4>

                      {delegatedCases.length === 0 ? (
                        <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 p-12 text-center text-lg sm:text-xl font-bold text-slate-400">
                          ยังไม่มีรายการฝากเคส
                        </div>
                      ) : (
                        <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                          {delegatedCases.map((p) => {
                            const targetPtUser = ptUsers.find((pt) => pt.id === p.delegatedToPtId);
                            const targetPtProf = targetPtUser
                              ? resolveUserProfile(targetPtUser, profileOverrides)
                              : null;
                            const targetPtDisplayName =
                              targetPtProf?.fullName ||
                              ptNameMap.get(p.delegatedToPtId || '') ||
                              'กภ. ผู้รับฝากเคส';
                            return (
                              <div
                                key={p.id}
                                className="rounded-2xl border-2 border-slate-200 bg-slate-50/70 p-5 space-y-3 text-base sm:text-lg"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                                    <span className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-1 font-mono text-sm sm:text-base font-extrabold text-sky-700 shrink-0">
                                      {p.hn}
                                    </span>
                                    <span className="text-lg sm:text-xl font-black text-slate-900 break-words">{p.fullName}</span>
                                  </div>
                                  <span className="rounded-full bg-amber-50 border border-amber-200 px-3.5 py-1 text-sm sm:text-base font-extrabold text-amber-900 shrink-0">
                                    {p.delegationDate || '-'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-base">
                                  <span className="text-emerald-800 font-extrabold">PT: {targetPtDisplayName}</span>
                                  {p.delegationNote && <span className="text-slate-600">{p.delegationNote}</span>}
                                </div>
                                <div className="flex items-center justify-end gap-2.5 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDelegationPatientId(p.id);
                                      setDelegationDate(p.delegationDate || formatLocalIsoDate());
                                      setDelegationTargetPtId(p.delegatedToPtId || '');
                                      setDelegationNote(p.delegationNote || '');
                                    }}
                                    className="h-11 rounded-xl border-2 border-sky-200 bg-sky-50 px-4 text-base font-extrabold text-sky-700 hover:bg-sky-100 cursor-pointer"
                                  >
                                    แก้ไข
                                  </button>
                                  <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => void handleCancelCaseDelegation(p)}
                                    className="inline-flex h-11 items-center gap-1.5 rounded-xl border-2 border-rose-200 bg-rose-50 px-4 text-base font-extrabold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                                  >
                                    <X className="h-4 w-4 shrink-0" />
                                    <span>รับเคสคืน</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </main>
      </div>

      {/* Staff-Assisted Enrollment / Existing Patient Face Scan Modal */}
      {enrollModalOpen && (
        <React.Suspense fallback={null}>
          <StaffAssistedEnrollmentModal
            open={enrollModalOpen}
            apiClient={apiClient}
            currentUser={currentUser}
            ptList={ptUsers}
            exercises={exercises}
            modpacks={modpacks}
            targetPatient={enrollTargetPatient}
            onClose={() => {
              setEnrollModalOpen(false);
              setEnrollTargetPatient(null);
            }}
            onEnrolled={(p) => {
              const hydratedEnrolled = normalizePatientRecord(p, {
                requireRealVectorsForVerified: false,
              });
              setRawPatients((prev) => [
                hydratedEnrolled,
                ...prev.filter(
                  (item) =>
                    item.id !== hydratedEnrolled.id &&
                    normalizeHnKey(item.hn) !== normalizeHnKey(hydratedEnrolled.hn),
                ),
              ]);
              setUsers((prev) => upsertPatientIntoStaffUsersState(prev, hydratedEnrolled));
              void upsertPatientStaffUserInSupabase(apiClient.getSupabaseClient(), hydratedEnrolled);
              setPatientSyncError(null);
              const rxCount = hydratedEnrolled.rehabSchedules?.length ?? 0;
              flashBanner(
                'success',
                rxCount > 0
                  ? `ลงทะเบียนคนไข้ ${hydratedEnrolled.fullName} (${hydratedEnrolled.hn}) พร้อมกำหนดท่ากายภาพ ${rxCount} รายการสำเร็จ!`
                  : `ลงทะเบียนคนไข้และบันทึก Face ID 120 เฟรมสำเร็จ! (${hydratedEnrolled.fullName} - ${hydratedEnrolled.hn})`,
              );
              void syncPatientsFromSupabase({ silent: true });
              void refreshAll();
            }}
          />
        </React.Suspense>
      )}

      {/* Welcome & Face Verification Modal */}
      <WelcomeFaceScanModal
        open={welcomeFaceModalOpen}
        apiClient={apiClient}
        onClose={() => setWelcomeFaceModalOpen(false)}
        onOpenNewEnrollment={() => {
          setEnrollTargetPatient(null);
          setEnrollModalOpen(true);
        }}
        onCheckInSuccess={(pid, pname) => {
          setSelectedSchedulePatientId(pid);
          setActiveTab('schedules');
          flashBanner('success', `ยืนยันใบหน้าและเช็คอิน ${pname} เข้าฝึกเรียบร้อยแล้ว`);
          void refreshAll();
        }}
      />

      {/* Reset Password Modal */}
      <ResetPasswordModal
        user={resetPassUser}
        apiClient={apiClient}
        onClose={() => setResetPassUser(null)}
        onSuccess={(msg) => {
          flashBanner('success', msg);
          void refreshAll();
        }}
      />

      {/* Patient Profile, Medical Notes & Rehab History Modal */}
      <PatientProfileAndHistoryModal
        patient={activeModalPatient}
        initialTab={patientModalState.tab}
        apiClient={apiClient}
        currentUser={currentUser}
        ptUsers={ptUsers}
        sessions={sessions}
        onClose={() => setPatientModalState({ patientId: null, tab: 'profile' })}
        onRefresh={refreshAll}
        onOpenFaceScan={(p) => {
          setEnrollTargetPatient(p);
          setEnrollModalOpen(true);
        }}
        onOpenLinkEhr={(p) => {
          setPatientModalState({ patientId: null, tab: 'profile' });
          setEhrLinkPatient(p);
        }}
        onFlash={flashBanner}
      />

      <UniversalEhrLinkModal
        patient={activeEhrLinkPatient}
        apiClient={apiClient}
        onClose={() => setEhrLinkPatient(null)}
        onLinked={refreshAll}
        onFlash={flashBanner}
      />

      {/* Schedule Creator & Day Detail Modal */}
      <ScheduleCreatorAndDayModal
        mode={scheduleModalMode}
        selectedDateIso={selectedCalendarDateIso}
        patient={selectedSchedulePatient}
        patients={patients}
        ptUsers={ptUsers}
        exercises={exercises}
        modpacks={modpacks}
        apiClient={apiClient}
        onClose={() => setScheduleModalMode(null)}
        onSaved={async (msg) => {
          flashBanner('success', msg);
          await refreshAll();
        }}
      />

      {/* Add Staff Modal */}
      {addStaffModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddStaffModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#061835]/55 p-3 sm:p-6 backdrop-blur-md animate-backdrop-fade"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="เพิ่มเจ้าหน้าที่ใหม่"
            className="w-[95vw] max-w-3xl max-h-[92dvh] overflow-y-auto rounded-[32px] bg-white p-6 sm:p-8 shadow-[0_36px_100px_-18px_rgba(6,24,53,0.52)] border-2 border-sky-200/90 space-y-6 animate-popup-spring"
          >
            <div className="flex items-center justify-between gap-4 border-b-2 border-slate-100 pb-5">
              <h3 className="text-2xl sm:text-3xl font-black text-slate-900">+ เพิ่มเจ้าหน้าที่ใหม่</h3>
              <button
                type="button"
                onClick={() => setAddStaffModalOpen(false)}
                aria-label="ปิดหน้าต่าง"
                className="inline-flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer transition-colors"
              >
                <X className="h-6 w-6 stroke-[2.5]" />
              </button>
            </div>
            <form onSubmit={handleCreateStaff} className="space-y-5 text-base sm:text-lg">
              <div>
                <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">ชื่อ-นามสกุล *</label>
                <input
                  required
                  value={newStaffName}
                  onChange={(e) => setNewStaffName(e.target.value)}
                  placeholder="เช่น กภ. วิภาวี สุขใจ"
                  className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div>
                  <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">Username *</label>
                  <input
                    required
                    value={newStaffUsername}
                    onChange={(e) => setNewStaffUsername(e.target.value)}
                    placeholder="pt_wipawee"
                    className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">รหัสผ่าน *</label>
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={newStaffPassword}
                    onChange={(e) => setNewStaffPassword(e.target.value)}
                    placeholder="อย่างน้อย 6 ตัว"
                    className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div>
                  <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">บทบาท</label>
                  <select
                    value={newStaffRole}
                    onChange={(e) => setNewStaffRole(e.target.value as 'pt' | 'super_admin')}
                    className="w-full h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-lg sm:text-xl font-extrabold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                  >
                    <option value="pt">นักกายภาพบำบัด (PT)</option>
                    <option value="super_admin">ผู้อำนวยการ (Admin)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">เบอร์โทรศัพท์</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={10}
                    value={newStaffPhone}
                    onChange={(e) => setNewStaffPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="08XXXXXXXX"
                    className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 font-mono text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                  />
                </div>
              </div>
              {newStaffRole === 'pt' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                  <div>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">ความเชี่ยวชาญ</label>
                    <input
                      value={newStaffSpecialty}
                      onChange={(e) => setNewStaffSpecialty(e.target.value)}
                      className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">เลขที่ใบประกอบวิชาชีพ *</label>
                    <input
                      required
                      value={newStaffLicense}
                      onChange={(e) => setNewStaffLicense(e.target.value)}
                      placeholder="PT-44100"
                      className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 font-mono text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                    />
                  </div>
                </div>
              )}
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setAddStaffModalOpen(false)}
                  className="h-14 px-7 rounded-2xl border-2 border-slate-200 bg-white hover:bg-slate-50 text-lg font-extrabold text-slate-600 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-azure-primary h-14 px-8 rounded-2xl text-lg sm:text-xl font-black text-white disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'กำลังบันทึก...' : 'สร้างบัญชีเจ้าหน้าที่'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PT Detail & Assign Patient Modal */}
      {selectedPtDetailModal && (() => {
        const modalPtProfile = resolveUserProfile(selectedPtDetailModal, profileOverrides);
        const modalPtPatients = patients.filter(
          (p) => p.assignedPtId === selectedPtDetailModal.id || p.delegatedToPtId === selectedPtDetailModal.id,
        );
        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedPtDetailModal(null);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#061835]/55 p-3 sm:p-6 backdrop-blur-md animate-backdrop-fade"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={modalPtProfile.fullName}
              className="w-[95vw] max-w-3xl max-h-[92dvh] overflow-y-auto rounded-[32px] bg-white p-6 sm:p-8 shadow-[0_36px_100px_-18px_rgba(6,24,53,0.52)] border-2 border-emerald-200/90 space-y-6 text-base sm:text-lg animate-popup-spring"
            >
              <div className="flex items-start justify-between gap-4 border-b-2 border-slate-100 pb-5">
                <div className="flex items-start gap-4 min-w-0">
                  <img
                    src={modalPtProfile.avatarUrl}
                    alt={modalPtProfile.fullName}
                    className="h-20 w-20 sm:h-24 sm:w-24 shrink-0 rounded-2xl object-cover border-2 border-emerald-200 bg-white shadow-sm"
                  />
                  <div className="min-w-0 space-y-2">
                    <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-snug break-words">
                      {modalPtProfile.fullName}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-sm sm:text-base text-slate-600">
                      <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-0.5 font-mono font-extrabold text-sky-700">
                        @{selectedPtDetailModal.username}
                      </span>
                      <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono font-extrabold text-amber-900">
                        {modalPtProfile.licenseNo}
                      </span>
                      <span className="font-bold text-slate-700">{modalPtProfile.specialty}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="flex items-center gap-1.5 font-mono text-base font-bold text-emerald-700">
                        <Phone className="h-4 w-4 shrink-0" />
                        <span>{modalPtProfile.phone || locale.profile.noPhone}</span>
                      </p>
                      {isAdminUser && (
                        <button
                          type="button"
                          onClick={() => openEditStaffModal(selectedPtDetailModal)}
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl border-2 border-amber-300 bg-amber-50 px-3.5 text-sm sm:text-base font-extrabold text-amber-800 hover:bg-amber-100 cursor-pointer transition-colors"
                        >
                          <Pencil className="h-4 w-4 shrink-0" />
                          <span>แก้ไขใบอนุญาต / ข้อมูล</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPtDetailModal(null)}
                  aria-label="ปิดหน้าต่างรายละเอียดนักกายภาพ"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer transition-colors"
                >
                  <X className="h-6 w-6" />
                </button>
              </div>

              <p className="rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4 text-base sm:text-lg leading-relaxed text-slate-700">
                {modalPtProfile.bio}
              </p>

              {isAdmin && patients.length > 0 && (
                <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/60 p-5 space-y-3">
                  <div className="text-lg sm:text-xl font-black text-emerald-950">
                    มอบหมายคนไข้ให้ PT ท่านนี้ดูแล
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <select
                      value={assignPatientIdForPt}
                      onChange={(e) => setAssignPatientIdForPt(e.target.value)}
                      className="flex-1 h-13 sm:h-14 rounded-2xl border-2 border-slate-200 bg-white px-4 text-base sm:text-lg font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                    >
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} ({p.hn})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!assignPatientIdForPt || submitting}
                      onClick={async () => {
                        setSubmitting(true);
                        try {
                          await apiClient.updatePatient(assignPatientIdForPt, {
                            assignedPtId: selectedPtDetailModal.id,
                          });
                          flashBanner('success', `มอบหมายคนไข้ให้ ${selectedPtDetailModal.fullName} เรียบร้อย`);
                          await refreshAll();
                        } catch (err) {
                          flashBanner(
                            'error',
                            err instanceof Error ? err.message : 'มอบหมายคนไข้ไม่สำเร็จ',
                          );
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                      className="btn-azure-sky h-13 sm:h-14 rounded-2xl px-6 text-base sm:text-lg font-black text-white cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      มอบหมาย
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-lg sm:text-xl font-black text-slate-900">
                    รายชื่อคนไข้ที่อยู่ภายใต้การดูแล
                  </div>
                  <span className="rounded-full border border-sky-200 bg-sky-50 px-3.5 py-1 text-sm sm:text-base font-extrabold text-sky-700">
                    {modalPtPatients.length} {locale.pts.patientsUnit}
                  </span>
                </div>
                <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                  {modalPtPatients.length === 0 ? (
                    <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 px-5 py-6 text-center text-base font-bold text-slate-400">
                      ยังไม่มีคนไข้ในความดูแลของนักกายภาพท่านนี้
                    </div>
                  ) : (
                    modalPtPatients.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-slate-200 bg-white px-5 py-3.5"
                      >
                        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                          <span className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-1 font-mono text-sm sm:text-base font-extrabold text-sky-700">
                            {p.hn}
                          </span>
                          <span className="text-lg sm:text-xl font-black text-slate-900 break-words">
                            {p.fullName}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPtDetailModal(null);
                            setSelectedSchedulePatientId(p.id);
                            setActiveTab('schedules');
                          }}
                          className="h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 text-base font-extrabold text-white cursor-pointer transition-colors shrink-0"
                        >
                          ดูตารางนัด
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Admin Staff Profile & License Edit Modal */}
      {editingStaffUser && isAdminUser && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingStaffUser(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#061835]/55 p-3 sm:p-6 backdrop-blur-md animate-backdrop-fade"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="แก้ไขข้อมูลบุคลากรและใบประกอบวิชาชีพ"
            className="w-[95vw] max-w-3xl max-h-[92dvh] overflow-y-auto rounded-[32px] bg-white p-6 sm:p-8 shadow-[0_36px_100px_-18px_rgba(6,24,53,0.52)] border-2 border-sky-200/90 space-y-6 text-base sm:text-lg animate-popup-spring"
          >
            <div className="flex items-center justify-between gap-4 border-b-2 border-slate-100 pb-5">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 border-2 border-amber-200 text-amber-600">
                  <Pencil className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-2xl sm:text-3xl font-black text-slate-900 leading-snug">
                    แก้ไขข้อมูลบุคลากรและใบประกอบวิชาชีพ
                  </h3>
                  <p className="text-base font-bold text-slate-500 font-mono">@{editingStaffUser.username}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaffUser(null)}
                aria-label="ปิดหน้าต่าง"
                className="inline-flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer transition-colors"
              >
                <X className="h-6 w-6 stroke-[2.5]" />
              </button>
            </div>
            <form onSubmit={handleSaveEditedStaff} className="space-y-5">
              <div>
                <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">ชื่อ - นามสกุล *</label>
                <input
                  required
                  value={editStaffFullName}
                  onChange={(e) => setEditStaffFullName(e.target.value)}
                  className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">เบอร์โทรศัพท์ติดต่อ</label>
                <input
                  type="tel"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={10}
                  value={editStaffPhone}
                  onChange={(e) => setEditStaffPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="08XXXXXXXX"
                  className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 font-mono text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                />
              </div>
              {editingStaffUser.role !== 'patient' && (
                <>
                  <div>
                    <label className="block text-base sm:text-lg font-extrabold text-slate-700 mb-2">ความเชี่ยวชาญเฉพาะทาง</label>
                    <input
                      value={editStaffSpecialty}
                      onChange={(e) => setEditStaffSpecialty(e.target.value)}
                      className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg sm:text-xl font-bold text-slate-900 focus:border-[#0284C7] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="flex flex-wrap items-center justify-between gap-2 text-base sm:text-lg font-extrabold text-slate-700 mb-2">
                      <span>เลขที่ใบประกอบวิชาชีพ</span>
                      <span className={isAdminUser ? 'text-sm font-bold text-emerald-700' : 'inline-flex items-center gap-1 text-sm font-bold text-slate-500'}>
                        {!isAdminUser && <Lock className="h-4 w-4 shrink-0" />}
                        {isAdminUser ? 'Admin แก้ไขได้' : 'ดูได้อย่างเดียว (แก้ไขได้เฉพาะผู้ดูแลระบบ Admin)'}
                      </span>
                    </label>
                    <input
                      value={editStaffLicenseNo}
                      readOnly={!isAdminUser}
                      disabled={!isAdminUser}
                      onChange={(e) => {
                        if (!isAdminUser) return;
                        setEditStaffLicenseNo(e.target.value);
                      }}
                      placeholder="เช่น PT-44012"
                      className={
                        !isAdminUser
                          ? 'w-full h-14 rounded-2xl border-2 border-slate-200 bg-slate-100 px-4 font-mono text-lg sm:text-xl font-semibold text-slate-600 cursor-not-allowed select-text focus:outline-none'
                          : 'w-full h-14 rounded-2xl border-2 border-emerald-300 bg-white px-4 font-mono text-lg sm:text-xl font-bold text-slate-900 focus:border-emerald-500 focus:outline-none'
                      }
                    />
                  </div>
                </>
              )}
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingStaffUser(null)}
                  className="h-14 px-7 rounded-2xl border-2 border-slate-200 bg-white hover:bg-slate-50 text-lg font-extrabold text-slate-600 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-azure-primary h-14 px-8 rounded-2xl text-lg sm:text-xl font-black text-white disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Check-in Modal */}
      {quickCheckinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F4C81]/35 p-4 backdrop-blur-sm animate-backdrop-fade">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4 text-xs animate-popup-spring">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Zap className="h-5 w-5 text-amber-500" />
                <h3 className="text-base font-black text-slate-900">เช็คอินเร่งด่วน (Quick Check-in)</h3>
              </div>
              <button type="button" onClick={() => setQuickCheckinModalOpen(false)} className="text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              value={quickCheckinSearch}
              onChange={(e) => setQuickCheckinSearch(e.target.value)}
              placeholder="พิมพ์ HN, ชื่อ-นามสกุล, หรือเบอร์โทรคนไข้..."
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
            />
            <div className="max-h-60 overflow-y-auto space-y-2">
              {patients
                .filter(
                  (p) =>
                    !quickCheckinSearch.trim() ||
                    p.hn.toLowerCase().includes(quickCheckinSearch.toLowerCase()) ||
                    p.fullName.toLowerCase().includes(quickCheckinSearch.toLowerCase()) ||
                    (p.phone || '').toLowerCase().includes(quickCheckinSearch.toLowerCase()),
                )
                .slice(0, 6)
                .map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3">
                    <div>
                      <div className="font-bold text-slate-900">{p.fullName}</div>
                      <div className="font-mono text-[11px] text-sky-700">
                        {p.hn} • {p.phone || '-'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={async () => {
                        setSubmitting(true);
                        try {
                          await apiClient.quickCheckInPatient(p.id, 'เช็คอินเร่งด่วนหน้าเคาน์เตอร์');
                          setQuickCheckinModalOpen(false);
                          setSelectedSchedulePatientId(p.id);
                          setActiveTab('schedules');
                          flashBanner('success', `เช็คอินคนไข้ ${p.fullName} (${p.hn}) และบันทึก Audit Log สำเร็จ`);
                          await refreshAll();
                        } catch (err) {
                          flashBanner('error', err instanceof Error ? err.message : 'เช็คอินไม่สำเร็จ');
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                      className="btn-azure-sky rounded-xl px-3 py-1.5 font-bold text-white cursor-pointer"
                    >
                      เช็คอินวันนี้
                    </button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Register Kiosk Modal */}
      {registerKioskModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setRegisterKioskModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#061835]/55 p-4 backdrop-blur-md animate-backdrop-fade"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="ลงทะเบียนตู้ Kiosk ใหม่"
            className="w-[95vw] max-w-2xl rounded-[32px] bg-white p-6 sm:p-8 shadow-[0_36px_100px_-18px_rgba(6,24,53,0.52)] border-2 border-emerald-200/90 space-y-6 text-base sm:text-lg animate-popup-spring"
          >
            <div className="flex items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border-2 border-emerald-200 text-emerald-700">
                  <Monitor className="h-6 w-6" />
                </div>
                <h3 className="text-2xl sm:text-3xl font-black text-slate-900">+ ลงทะเบียนตู้ Kiosk ใหม่</h3>
              </div>
              <button
                type="button"
                onClick={() => setRegisterKioskModalOpen(false)}
                aria-label="ปิดหน้าต่างลงทะเบียนตู้ Kiosk"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const created = await apiClient.registerKiosk({
                    kioskId: newKioskCode,
                    location: newKioskLocation,
                  });
                  setRegisterKioskModalOpen(false);
                  flashBanner('success', `ลงทะเบียน ${created.kioskId} สำเร็จ (Token: ${created.pairingToken})`);
                  await refreshAll();
                } catch (err) {
                  flashBanner('error', err instanceof Error ? err.message : 'ลงทะเบียนตู้ Kiosk ไม่สำเร็จ');
                }
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label className="block text-base sm:text-lg font-extrabold text-slate-700">รหัสตู้ Kiosk</label>
                <input
                  required
                  value={newKioskCode}
                  onChange={(e) => setNewKioskCode(e.target.value)}
                  placeholder="รหัสตู้ (เช่น KIOSK-OPD-02)"
                  className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg font-mono font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-base sm:text-lg font-extrabold text-slate-700">ตำแหน่งติดตั้ง</label>
                <input
                  required
                  value={newKioskLocation}
                  onChange={(e) => setNewKioskLocation(e.target.value)}
                  placeholder="ตำแหน่งติดตั้ง (เช่น ชั้น 2 แผนกฟื้นฟู)"
                  className="w-full h-14 rounded-2xl border-2 border-slate-200 px-4 text-lg font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRegisterKioskModalOpen(false)}
                  className="h-13 rounded-2xl border-2 border-slate-200 bg-white px-6 text-lg font-extrabold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button type="submit" className="btn-azure-primary h-13 rounded-2xl px-7 text-lg font-black text-white cursor-pointer">
                  สร้าง Pairing Token
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Physical Card Game Modal — Ultra-Compact Header + Full-Size Kiosk View */}
      {cardGameModalOpen && (
        <div className="fixed inset-0 z-50 flex flex-col w-screen h-screen bg-slate-100 overflow-y-auto overflow-x-hidden animate-backdrop-fade">
          <div className="flex items-center justify-between gap-2 bg-white border-b border-slate-200 px-4 py-2 shrink-0 shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Gamepad2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <h3 className="text-sm md:text-base font-bold text-slate-900 truncate">
                {activeCardGameModpack
                  ? `${activeCardGameModpack.name} • หมวด: ${(activeCardGameModpack.categories ?? []).join(', ') || 'รวมทุกหมวด'} (${activeCardGameModpack.questionCount} ข้อ)`
                  : 'เกมการ์ดกายภาพบำบัด 10 ข้อ (ทดสอบระบบมือ/กล้อง หรือคลิกปุ่มตอบ)'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setCardGameModalOpen(false);
                setActiveCardGameModpack(null);
              }}
              aria-label="ปิดหน้าต่าง"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-sm text-slate-600 hover:bg-rose-100 hover:text-rose-700 cursor-pointer shrink-0 transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 flex flex-col w-full min-h-0 p-2 sm:p-3">
            <React.Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center text-sm font-bold text-slate-600">
                  กำลังเปิดมินิเกมการ์ดกายภาพ...
                </div>
              }
            >
              <PhysicalCardGame
                key={activeCardGameModpack ? `${activeCardGameModpack.id}-${(activeCardGameModpack.categories ?? []).join('|')}-${activeCardGameModpack.questionCount}` : 'default-card-game'}
                patientName={selectedSchedulePatient?.fullName ?? currentUser.fullName}
                patientId={selectedSchedulePatient?.id}
                previousMinigameSessions={sessions}
                questionCount={activeCardGameModpack?.questionCount ?? 10}
                categories={activeCardGameModpack?.categories}
                modpackName={activeCardGameModpack?.name}
                allowReplay={false}
                onSessionFinished={(summary) => {
                  // Staff sandbox test mode: NEVER write synthetic test rows into a real patient's clinical record
                  flashBanner(
                    'success',
                    `ทดสอบการ์ดกายภาพเสร็จสิ้น (${summary.correct}/${summary.total} คะแนน • ${summary.accuracyPct}% • ${summary.durationSec} วินาที)`,
                  );
                }}
                onComplete={(summary) => {
                  setCardGameModalOpen(false);
                  const targetPat = selectedSchedulePatient;
                  const targetPatId = targetPat?.id ?? currentUser.id;
                  const targetPatName = targetPat?.fullName ?? currentUser.fullName;
                  const targetPatHn = targetPat?.hn ?? 'TEST';
                  const sandboxSession: RehabSessionRecord = {
                    id: `sandbox-mg-${Date.now()}`,
                    patientId: targetPatId,
                    activityType: 'minigame',
                    exerciseId: 'cognitive-card-game',
                    exerciseName: 'มินิเกมฝึกสมอง (การ์ดกายภาพ)',
                    completedSets: 1,
                    completedReps: summary.total,
                    accuracyPercent: summary.accuracyPct,
                    maxRomDeg: 0,
                    painStopTriggered: false,
                    aiFeedback: `Cognitive Accuracy ${summary.accuracyPct}% (${summary.correct}/${summary.total})`,
                    kinematicsReplay: [],
                    minigameScore: summary,
                    createdAt: new Date().toISOString(),
                  };
                  const combinedSessions = [sandboxSession, ...sessions];
                  const derivedAssessments: PatientClinicalAssessmentRecord[] = [];
                  if (targetPat) {
                    for (const s of sessions) {
                      if (s.patientId !== targetPat.id) continue;
                      const converted = convertRehabSessionToAssessment(s, targetPat);
                      if (converted) derivedAssessments.push(converted);
                    }
                  }
                  const longitudinalSummary = computeLongitudinalProgressSummary(
                    derivedAssessments,
                    'ALL',
                  );
                  const unified = buildUnifiedRehabMinigameSummary({
                    patientId: targetPatId,
                    longitudinalSummary,
                    sessions: combinedSessions,
                  });
                  const report = buildPatientProgressSummaryReport({
                    patientName: targetPatName,
                    patientHn: targetPatHn,
                    unifiedSummary: unified,
                    assessments: derivedAssessments,
                  });
                  setCardGameSummaryReport(report);
                }}
              />
            </React.Suspense>
          </div>
        </div>
      )}

      {/* Direct Progress Graph Modal shown immediately after finishing Staff Sandbox Card Game */}
      {cardGameSummaryReport && (
        <React.Suspense fallback={null}>
          <PatientProgressSummaryModal
            open
            report={cardGameSummaryReport}
            onClose={() => setCardGameSummaryReport(null)}
            lang={lang}
          />
        </React.Suspense>
      )}

      {/* Standalone Pose Test Sandbox Modal (when ClinicalStaffPortalShell is rendered outside App.tsx router) */}
      {poseTestOverlayExerciseCode !== undefined && (
        <div
          data-testid="standalone-pose-test-modal"
          className="fixed inset-0 z-50 w-screen h-[100dvh] max-h-[100dvh] bg-slate-100 overflow-hidden flex flex-col animate-backdrop-fade"
        >
          <React.Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-sm font-bold text-slate-600">
                กำลังเปิดห้องทดลองท่ากายภาพ (Rust Pose WASM)...
              </div>
            }
          >
            <SmartRehabKioskUI
              isPoseTestMode
              initialExerciseCode={poseTestOverlayExerciseCode}
              patient={POSE_TEST_PATIENT}
              ownerBiometrics={null}
              prescribedExercises={buildAll15ClinicalExercisePrescriptions(exercises)}
              isStaffAuthorized
              onBackToAdminPortal={() => setPoseTestOverlayExerciseCode(undefined)}
            />
          </React.Suspense>
        </div>
      )}
      <AdminDynamicToast message={bannerMessage} onDismiss={() => setBannerMessage(null)} />

      <AdminSpotlightPalette
        open={spotlightOpen}
        onClose={() => setSpotlightOpen(false)}
        lang={lang}
        tabs={navItems.map((n) => ({ id: n.id, label: n.label, badge: n.badge }))}
        quickActions={[
          {
            id: 'pose-test',
            label: 'ทดลองท่าทางกายภาพ (15 ท่า)',
            hint: 'Rust Pose WASM Camera Test',
            onRun: () => handleLaunchPoseTest(),
          },
          {
            id: 'welcome-scan',
            label: locale.actions.welcomeScan,
            hint: '3D Face Verification',
            onRun: () => setWelcomeFaceModalOpen(true),
          },
          {
            id: 'quick-checkin',
            label: locale.actions.quickCheckin,
            hint: 'Kiosk Check-in',
            onRun: () => setQuickCheckinModalOpen(true),
          },
          ...(isAdmin
            ? [
                {
                  id: 'add-staff',
                  label: locale.staff.addBtn.replace(/^\+\s*/, ''),
                  hint: 'Create Admin / PT account',
                  onRun: () => setAddStaffModalOpen(true),
                },
              ]
            : []),
        ]}
        visibleStaff={filteredStaff}
        visiblePatients={filteredPatients}
        onSelectTab={(tabId) => selectPortalTab(tabId as PortalTab)}
        onInspectUser={(u) => setInspectedStaffUser(u)}
        onOpenPatientEmr={(patientId) => setPatientModalState({ patientId, tab: 'profile' })}
      />

      <AdminQuickInspectorDrawer
        user={inspectedStaffUser}
        onClose={() => setInspectedStaffUser(null)}
        isAdmin={isAdmin}
        currentUserId={currentUser.id}
        submitting={submitting}
        lang={lang}
        licenseNo={
          inspectedStaffUser
            ? inspectedStaffUser.licenseNo || profileOverrides[inspectedStaffUser.id]?.licenseNo
            : undefined
        }
        canDelete={
          Boolean(inspectedStaffUser) &&
          (inspectedStaffUser?.role !== 'super_admin' || superAdminCount > 1)
        }
        onEdit={(u) => openEditStaffModal(u)}
        onToggleActive={(u) => void handleToggleStaffActive(u)}
        onResetPassword={(u) => setResetPassUser(u)}
        onDelete={(u) => void handleDeleteStaffAccount(u)}
      />
    </div>
    </MotionConfig>
  );
}
