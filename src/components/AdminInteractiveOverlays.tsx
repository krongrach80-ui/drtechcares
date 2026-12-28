import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { PatientRecord, UserAccount } from '@drtechcares/api-client';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  Activity,
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  ChevronRight,
  Command,
  Copy,
  FileText,
  KeyRound,
  Layers,
  Pencil,
  Phone,
  Plus,
  ScanFace,
  Search,
  Shield,
  Trash2,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';

interface SpotlightItem {
  id: string;
  category: 'tab' | 'action' | 'staff' | 'patient';
  title: string;
  subtitle: string;
  badge?: string;
  onSelect: () => void;
}

export interface AdminSpotlightPaletteProps {
  open: boolean;
  onClose: () => void;
  lang: ClinicalLang;
  tabs: Array<{ id: string; label: string; badge?: number }>;
  quickActions: Array<{ id: string; label: string; hint: string; onRun: () => void }>;
  visibleStaff: UserAccount[];
  visiblePatients: PatientRecord[];
  onSelectTab: (tabId: string) => void;
  onInspectUser: (u: UserAccount) => void;
  onOpenPatientEmr: (patientId: string) => void;
}

const OVERLAY_COPY = {
  th: {
    spotlightPlaceholder: 'ค้นหาเมนู, บุคลากร, คนไข้ หรือคำสั่งด่วน... (Ctrl+K)',
    noMatches: 'ไม่พบรายการที่ตรงกับคำค้นหา',
    escHint: 'ESC ปิด',
    navHint: 'Enter เปิด',
    catTab: 'หน้าหลัก',
    catAction: 'คำสั่งด่วน',
    catStaff: 'บุคลากร',
    catPatient: 'คนไข้',
    inspectorTitle: 'ข้อมูลบัญชี & จัดการด่วน',
    copyHandle: 'คัดลอก',
    copiedHandle: 'คัดลอกแล้ว',
    usernameLabel: 'ชื่อผู้ใช้ (Username)',
    phoneLabel: 'เบอร์โทรศัพท์',
    roleLabel: 'บทบาทในคลินิก',
    licenseLabel: 'เลขที่ใบอนุญาต',
    statusLabel: 'สถานะการใช้งาน',
    activeText: 'ใช้งานปกติ',
    suspendedText: 'ถูกระงับสิทธิ์',
    editBtn: 'แก้ไขข้อมูล',
    resetPwdBtn: 'เปลี่ยนรหัสผ่าน',
    suspendBtn: 'ระงับสิทธิ์ชั่วคราว',
    activateBtn: 'เปิดใช้งานบัญชี',
    deleteBtn: 'ลบบัญชีนี้',
  },
  en: {
    spotlightPlaceholder: 'Jump to tabs, staff, patients, or quick actions... (Ctrl+K)',
    noMatches: 'No matching results found',
    escHint: 'ESC Close',
    navHint: 'Enter Open',
    catTab: 'Navigation',
    catAction: 'Action',
    catStaff: 'Staff',
    catPatient: 'Patient',
    inspectorTitle: 'Quick Account Inspector',
    copyHandle: 'Copy',
    copiedHandle: 'Copied',
    usernameLabel: 'Username',
    phoneLabel: 'Phone',
    roleLabel: 'Clinic Role',
    licenseLabel: 'License Number',
    statusLabel: 'Account Status',
    activeText: 'Active',
    suspendedText: 'Suspended',
    editBtn: 'Edit Details',
    resetPwdBtn: 'Reset Password',
    suspendBtn: 'Suspend Account',
    activateBtn: 'Activate Account',
    deleteBtn: 'Delete Account',
  },
  cn: {
    spotlightPlaceholder: '搜索导航、医护人员、患者或快捷指令... (Ctrl+K)',
    noMatches: '未找到匹配项',
    escHint: 'ESC 关闭',
    navHint: 'Enter 打开',
    catTab: '导航页面',
    catAction: '快捷操作',
    catStaff: '员工',
    catPatient: '患者',
    inspectorTitle: '账号详情与快捷管理',
    copyHandle: '复制',
    copiedHandle: '已复制',
    usernameLabel: '用户名',
    phoneLabel: '联系电话',
    roleLabel: '角色权限',
    licenseLabel: '执业证号',
    statusLabel: '账号状态',
    activeText: '正常启用',
    suspendedText: '已停用',
    editBtn: '编辑资料',
    resetPwdBtn: '重置密码',
    suspendBtn: '暂停权限',
    activateBtn: '恢复启用',
    deleteBtn: '删除账号',
  },
} as const;

export function AdminSpotlightPalette({
  open,
  onClose,
  lang,
  tabs,
  quickActions,
  visibleStaff,
  visiblePatients,
  onSelectTab,
  onInspectUser,
  onOpenPatientEmr,
}: AdminSpotlightPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const copy = OVERLAY_COPY[lang];

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const results = useMemo<SpotlightItem[]>(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    const list: SpotlightItem[] = [];

    for (const act of quickActions) {
      if (!q || act.label.toLowerCase().includes(q) || act.hint.toLowerCase().includes(q)) {
        list.push({
          id: `act-${act.id}`,
          category: 'action',
          title: act.label,
          subtitle: act.hint,
          onSelect: () => {
            onClose();
            act.onRun();
          },
        });
      }
    }

    for (const tab of tabs) {
      if (!q || tab.label.toLowerCase().includes(q) || tab.id.toLowerCase().includes(q)) {
        list.push({
          id: `tab-${tab.id}`,
          category: 'tab',
          title: tab.label,
          subtitle: copy.catTab,
          badge: tab.badge ? String(tab.badge) : undefined,
          onSelect: () => {
            onSelectTab(tab.id);
            onClose();
          },
        });
      }
    }

    for (const u of visibleStaff.slice(0, 40)) {
      const hay = `${u.fullName} ${u.username} ${u.phone ?? ''} ${u.role}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      if (!q && list.length >= 10) break;
      list.push({
        id: `staff-${u.id}`,
        category: 'staff',
        title: u.fullName,
        subtitle: `@${u.username.replace(/^@+/, '')} • ${u.role}`,
        onSelect: () => {
          onSelectTab('staff');
          onInspectUser(u);
          onClose();
        },
      });
    }

    for (const p of visiblePatients.slice(0, 40)) {
      const hay = `${p.fullName} ${p.hn} ${p.phone ?? ''} ${p.diagnosis ?? ''}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      if (!q && list.length >= 13) break;
      list.push({
        id: `pat-${p.id}`,
        category: 'patient',
        title: `${p.fullName} (${p.hn})`,
        subtitle: p.diagnosis || copy.catPatient,
        onSelect: () => {
          onSelectTab('patients');
          onOpenPatientEmr(p.id);
          onClose();
        },
      });
    }

    return list.slice(0, 14);
  }, [open, query, quickActions, tabs, visibleStaff, visiblePatients, copy.catTab, copy.catPatient, onSelectTab, onInspectUser, onOpenPatientEmr, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((prev) => (results.length > 0 ? (prev - 1 + results.length) % results.length : 0));
      } else if (e.key === 'Enter' && results[activeIdx]) {
        e.preventDefault();
        results[activeIdx].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, activeIdx, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-testid="admin-spotlight-palette"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 bg-[#061835]/45 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: -18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="w-full max-w-xl rounded-[26px] border border-sky-200 bg-white shadow-2xl overflow-hidden"
          >
            {/* Command Input Header */}
            <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 bg-[#F8FBFF]">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0B2B5B] text-white">
                <Command className="h-4 w-4" />
              </div>
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                placeholder={copy.spotlightPlaceholder}
                className="flex-1 bg-transparent text-sm font-semibold text-[#071E44] placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-extrabold text-slate-500 hover:bg-slate-50 cursor-pointer"
              >
                {copy.escHint}
              </button>
            </div>

            {/* Results List */}
            <div className="max-h-[54vh] overflow-y-auto p-2 space-y-1">
              {results.length === 0 ? (
                <div className="py-10 text-center text-xs font-semibold text-slate-400">
                  <Search className="h-5 w-5 mx-auto mb-2 text-slate-300" />
                  {copy.noMatches}
                </div>
              ) : (
                results.map((item, idx) => {
                  const isHighlighted = idx === activeIdx;
                  const CategoryIcon =
                    item.category === 'action'
                      ? Activity
                      : item.category === 'tab'
                        ? Layers
                        : item.category === 'staff'
                          ? Users
                          : FileText;
                  const catBadge =
                    item.category === 'action'
                      ? copy.catAction
                      : item.category === 'tab'
                        ? copy.catTab
                        : item.category === 'staff'
                          ? copy.catStaff
                          : copy.catPatient;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={item.onSelect}
                      className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        isHighlighted
                          ? 'bg-[#EEF6FF] ring-1 ring-sky-300/80 text-[#071E44]'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                            item.category === 'patient'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : item.category === 'action'
                                ? 'bg-sky-50 border-sky-200 text-[#0284C7]'
                                : 'bg-white border-slate-200 text-[#0F4C81]'
                          }`}
                        >
                          <CategoryIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold truncate">{item.title}</div>
                          <div className="text-[10.5px] text-slate-500 truncate">{item.subtitle}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500">
                          {catBadge}
                        </span>
                        {item.badge && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-800">
                            {item.badge}
                          </span>
                        )}
                        <ChevronRight className={`h-3.5 w-3.5 ${isHighlighted ? 'text-[#0284C7]' : 'text-slate-300'}`} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[10.5px] font-semibold text-slate-400">
              <span>{copy.navHint}</span>
              <span>Dr.Tech.Care Quick Command</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface AdminQuickInspectorDrawerProps {
  user: UserAccount | null;
  onClose: () => void;
  isAdmin: boolean;
  currentUserId: string;
  submitting: boolean;
  lang: ClinicalLang;
  licenseNo?: string;
  canDelete: boolean;
  onEdit: (u: UserAccount) => void;
  onToggleActive: (u: UserAccount) => void;
  onResetPassword: (u: UserAccount) => void;
  onDelete: (u: UserAccount) => void;
}

export function AdminQuickInspectorDrawer({
  user,
  onClose,
  isAdmin,
  currentUserId,
  submitting,
  lang,
  licenseNo,
  canDelete,
  onEdit,
  onToggleActive,
  onResetPassword,
  onDelete,
}: AdminQuickInspectorDrawerProps) {
  const [copiedHandle, setCopiedHandle] = useState(false);
  const copy = OVERLAY_COPY[lang];

  useEffect(() => {
    setCopiedHandle(false);
  }, [user?.id]);

  useEffect(() => {
    if (!user) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, onClose]);

  const handleCopyUsername = () => {
    if (!user) return;
    const text = `@${user.username.replace(/^@+/, '')}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedHandle(true);
    window.setTimeout(() => setCopiedHandle(false), 1600);
  };

  const formatRoleDisplay = (role: string): string => {
    if (lang === 'en') {
      if (role === 'super_admin') return 'System Admin';
      if (role === 'pt') return 'Physical Therapist (PT)';
      if (role === 'patient') return 'Patient';
      return role;
    }
    if (lang === 'cn') {
      if (role === 'super_admin') return '系统管理员 (Admin)';
      if (role === 'pt') return '物理治疗师 (PT)';
      if (role === 'patient') return '患者 (Patient)';
      return role;
    }
    if (role === 'super_admin') return 'ผู้ดูแลระบบ (Admin)';
    if (role === 'pt') return 'นักกายภาพบำบัด (PT)';
    if (role === 'patient') return 'คนไข้ (Patient)';
    return role;
  };

  return (
    <AnimatePresence>
      {user && (
        <motion.div
          data-testid="admin-quick-inspector-drawer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 sm:p-6 md:p-8 bg-[#061835]/55 backdrop-blur-md"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={user.fullName}
            initial={{ opacity: 0, scale: 0.9, y: 26 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.93, y: 16 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className="w-full max-w-2xl sm:max-w-3xl max-h-[90dvh] rounded-[34px] bg-white border-2 border-sky-200/90 shadow-[0_36px_100px_-18px_rgba(6,24,53,0.58)] flex flex-col overflow-hidden"
          >
            {/* Deep Navy Sculpted Header */}
            <div className="admin-command-hero px-6 py-6 sm:px-8 sm:py-7 text-white shrink-0 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm sm:text-base font-extrabold tracking-wider text-sky-200 uppercase">
                  {copy.inspectorTitle}
                </span>
                <button
                  type="button"
                  data-testid="admin-inspector-close-btn"
                  onClick={onClose}
                  aria-label="ปิดหน้าต่าง"
                  className="inline-flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-white/25 bg-white/12 text-white hover:bg-rose-500/85 hover:border-rose-300/70 active:scale-95 transition-all cursor-pointer"
                >
                  <X className="h-6 w-6 stroke-[2.5]" />
                </button>
              </div>

              <div className="flex items-center gap-5 sm:gap-6 min-w-0">
                <div className="relative flex h-20 w-20 sm:h-24 sm:w-24 shrink-0 items-center justify-center rounded-3xl bg-gradient-to-br from-[#0E396D] to-[#0284C7] border-2 border-sky-300/50 text-3xl sm:text-4xl font-black text-white shadow-xl">
                  <svg
                    viewBox="0 0 60 60"
                    className="admin-orb-spin pointer-events-none absolute -inset-1.5 h-[calc(100%+12px)] w-[calc(100%+12px)]"
                    aria-hidden="true"
                  >
                    <circle
                      cx="30"
                      cy="30"
                      r="27"
                      fill="none"
                      stroke="rgba(52, 211, 153, 0.65)"
                      strokeWidth="1.8"
                      strokeDasharray="8 6"
                    />
                  </svg>
                  <span className="relative z-10">{user.fullName.trim().slice(0, 1) || 'U'}</span>
                  <span
                    className={`absolute -bottom-1 -right-1 h-5 w-5 rounded-full border-[3px] border-[#061937] ${
                      user.active ? 'bg-emerald-400' : 'bg-rose-400'
                    }`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-2xl sm:text-3xl md:text-4xl font-black text-white leading-tight break-words">
                    {user.fullName}
                  </h3>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleCopyUsername}
                      className="inline-flex items-center gap-2 rounded-xl bg-white/14 hover:bg-white/24 border border-sky-200/35 px-3.5 py-1.5 font-mono text-base sm:text-lg font-extrabold text-sky-50 cursor-pointer transition-colors"
                    >
                      <span>@{user.username.replace(/^@+/, '')}</span>
                      {copiedHandle ? (
                        <Check className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-300" />
                      ) : (
                        <Copy className="h-4 w-4 sm:h-5 sm:w-5 text-sky-200" />
                      )}
                      <span className="text-sm sm:text-base font-sans font-bold">
                        {copiedHandle ? copy.copiedHandle : copy.copyHandle}
                      </span>
                    </button>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 px-4 py-1.5 text-sm sm:text-base font-black text-emerald-100">
                      {formatRoleDisplay(user.role)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Large Readable Account Details */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-3.5 bg-[#F4F9FF]">
              <div className="rounded-3xl border-2 border-sky-100 bg-white px-5 sm:px-7 py-4 sm:py-5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="text-lg sm:text-xl font-extrabold text-slate-500">
                  {copy.usernameLabel}
                </span>
                <span className="font-mono text-xl sm:text-2xl md:text-[26px] font-black text-[#0284C7] break-all">
                  @{user.username.replace(/^@+/, '')}
                </span>
              </div>

              <div className="rounded-3xl border-2 border-sky-100 bg-white px-5 sm:px-7 py-4 sm:py-5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="inline-flex items-center gap-2.5 text-lg sm:text-xl font-extrabold text-slate-500">
                  <Phone className="h-5 w-5 sm:h-6 sm:w-6 text-[#0284C7] shrink-0" />
                  {copy.phoneLabel}
                </span>
                <span className="font-mono text-xl sm:text-2xl md:text-[26px] font-black text-[#071E44]">
                  {user.phone || '08X-XXX-XXXX'}
                </span>
              </div>

              <div className="rounded-3xl border-2 border-sky-100 bg-white px-5 sm:px-7 py-4 sm:py-5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="inline-flex items-center gap-2.5 text-lg sm:text-xl font-extrabold text-slate-500">
                  <Shield className="h-5 w-5 sm:h-6 sm:w-6 text-[#0284C7] shrink-0" />
                  {copy.roleLabel}
                </span>
                <span className="text-xl sm:text-2xl font-black text-[#0F4C81]">
                  {formatRoleDisplay(user.role)}
                </span>
              </div>

              {licenseNo && (
                <div className="rounded-3xl border-2 border-amber-200/80 bg-white px-5 sm:px-7 py-4 sm:py-5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <span className="inline-flex items-center gap-2.5 text-lg sm:text-xl font-extrabold text-slate-500">
                    <Award className="h-5 w-5 sm:h-6 sm:w-6 text-amber-600 shrink-0" />
                    {copy.licenseLabel}
                  </span>
                  <span className="inline-flex items-center self-start sm:self-auto rounded-xl border-2 border-amber-200 bg-amber-50 px-4 py-1.5 font-mono text-lg sm:text-xl font-black text-amber-900">
                    {licenseNo}
                  </span>
                </div>
              )}

              <div className="rounded-3xl border-2 border-sky-100 bg-white px-5 sm:px-7 py-4 sm:py-5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="inline-flex items-center gap-2.5 text-lg sm:text-xl font-extrabold text-slate-500">
                  <UserCheck className="h-5 w-5 sm:h-6 sm:w-6 text-[#10B981] shrink-0" />
                  {copy.statusLabel}
                </span>
                <span
                  className={`inline-flex items-center self-start sm:self-auto gap-2.5 rounded-full border-2 px-5 py-1.5 text-lg sm:text-xl font-black ${
                    user.active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  <span className={`h-3 w-3 rounded-full ${user.active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  {user.active ? copy.activeText : copy.suspendedText}
                </span>
              </div>
            </div>

            {/* Bottom Large Tactile Action Dock */}
            {isAdmin && (
              <div className="px-5 py-5 sm:px-7 sm:py-6 border-t-2 border-sky-100 bg-white space-y-3 shrink-0">
                <div
                  className={`grid gap-3 ${
                    user.role !== 'patient' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {user.role !== 'patient' && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEdit(user);
                      }}
                      className="btn-azure-soft h-14 sm:h-15 rounded-2xl px-5 text-lg sm:text-xl font-black inline-flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      <Pencil className="h-5 w-5 sm:h-6 sm:w-6" />
                      <span>{copy.editBtn}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onResetPassword(user);
                    }}
                    className="btn-azure-white h-14 sm:h-15 rounded-2xl px-5 text-lg sm:text-xl font-black inline-flex items-center justify-center gap-2.5 cursor-pointer border-2 border-sky-200"
                  >
                    <KeyRound className="h-5 w-5 sm:h-6 sm:w-6 text-[#0284C7]" />
                    <span>{copy.resetPwdBtn}</span>
                  </button>
                </div>

                {(user.id !== currentUserId || canDelete) && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    {user.id !== currentUserId && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          onToggleActive(user);
                        }}
                        className="flex-1 h-14 sm:h-15 rounded-2xl border-2 border-slate-200 bg-slate-50 hover:bg-slate-100 px-5 text-lg sm:text-xl font-black text-slate-700 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {user.active ? copy.suspendBtn : copy.activateBtn}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          onClose();
                          onDelete(user);
                        }}
                        className="h-14 sm:h-15 rounded-2xl border-2 border-rose-200 bg-rose-50 hover:bg-rose-100 px-6 text-lg sm:text-xl font-black text-rose-700 inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <Trash2 className="h-5 w-5 sm:h-6 sm:w-6" />
                        <span>{copy.deleteBtn}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface AdminDynamicToastProps {
  message: { kind: 'success' | 'error'; text: string } | null;
  onDismiss: () => void;
}

export function AdminDynamicToast({ message, onDismiss }: AdminDynamicToastProps) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key={message.text}
          data-testid="admin-dynamic-toast"
          initial={{ opacity: 0, y: -26, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -18, scale: 0.94 }}
          transition={{ type: 'spring', stiffness: 440, damping: 28 }}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[85] max-w-md w-[calc(100vw-32px)] pointer-events-auto"
        >
          <div
            className={`relative overflow-hidden rounded-2xl border px-4 py-2.5 shadow-2xl flex items-center justify-between gap-3 text-xs font-extrabold ${
              message.kind === 'success'
                ? 'bg-[#071E44] border-emerald-400/45 text-white'
                : 'bg-rose-950 border-rose-400/50 text-rose-50'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {message.kind === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 text-rose-300 shrink-0" />
              )}
              <span className="truncate">{message.text}</span>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg p-1 text-white/70 hover:bg-white/15 hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              className={`admin-toast-bar absolute inset-x-0 bottom-0 h-[2.5px] ${
                message.kind === 'success'
                  ? 'bg-gradient-to-r from-[#38BDF8] to-[#34D399]'
                  : 'bg-gradient-to-r from-rose-400 to-amber-400'
              }`}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface AdminFloatingCommandOrbProps {
  lang: ClinicalLang;
  isAdmin: boolean;
  onOpenSpotlight: () => void;
  onWelcomeScan: () => void;
  onQuickCheckin: () => void;
  onLaunchPoseTest: () => void;
  onAddStaff?: () => void;
}

export function AdminFloatingCommandOrb({
  lang,
  isAdmin,
  onOpenSpotlight,
  onWelcomeScan,
  onQuickCheckin,
  onLaunchPoseTest,
  onAddStaff,
}: AdminFloatingCommandOrbProps) {
  const [open, setOpen] = useState(false);

  const fanItems = useMemo(
    () => [
      {
        id: 'orb-spotlight',
        label: lang === 'en' ? 'Spotlight (Ctrl+K)' : lang === 'cn' ? '快捷命令 (Ctrl+K)' : 'ค้นหาด่วน (Ctrl+K)',
        Icon: Command,
        accent: 'from-[#071E44] to-[#0F4C81]',
        onClick: onOpenSpotlight,
      },
      {
        id: 'orb-pose',
        label: lang === 'en' ? '15-Pose AI Sandbox' : lang === 'cn' ? '15 动作 AI 测试' : 'ทดลองท่ากายภาพ 15 ท่า',
        Icon: Activity,
        accent: 'from-[#0284C7] to-[#10B981]',
        onClick: onLaunchPoseTest,
      },
      {
        id: 'orb-scan',
        label: lang === 'en' ? '3D Face Welcome' : lang === 'cn' ? '3D 人脸迎宾' : 'สแกนใบหน้า 3D',
        Icon: ScanFace,
        accent: 'from-[#0EA5E9] to-[#2DD4BF]',
        onClick: onWelcomeScan,
      },
      {
        id: 'orb-checkin',
        label: lang === 'en' ? 'Quick Check-in' : lang === 'cn' ? '快捷签到' : 'เช็คอินด่วน',
        Icon: Zap,
        accent: 'from-[#059669] to-[#34D399]',
        onClick: onQuickCheckin,
      },
      ...(isAdmin && onAddStaff
        ? [
            {
              id: 'orb-add-staff',
              label: lang === 'en' ? 'Add Staff' : lang === 'cn' ? '新增员工' : 'เพิ่มบุคลากรใหม่',
              Icon: Users,
              accent: 'from-[#0B2B5B] to-[#0284C7]',
              onClick: onAddStaff,
            },
          ]
        : []),
    ],
    [lang, isAdmin, onOpenSpotlight, onLaunchPoseTest, onWelcomeScan, onQuickCheckin, onAddStaff],
  );

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 pointer-events-none">
      <AnimatePresence>
        {open && (
          <div className="flex flex-col items-end gap-1.5 pb-1 pointer-events-auto">
            {fanItems.map((item, idx) => (
              <motion.button
                key={item.id}
                type="button"
                initial={{ opacity: 0, y: 16, scale: 0.82 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.85 }}
                transition={{
                  type: 'spring',
                  stiffness: 440,
                  damping: 26,
                  delay: (fanItems.length - 1 - idx) * 0.035,
                }}
                whileHover={{ x: -4, scale: 1.04 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                className="flex items-center gap-2 rounded-2xl border border-sky-200 bg-white/98 pl-3 pr-2 py-1.5 shadow-xl text-xs font-extrabold text-[#071E44] cursor-pointer"
              >
                <span className="whitespace-nowrap">{item.label}</span>
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-xl bg-gradient-to-br ${item.accent} text-white shadow-xs shrink-0`}
                >
                  <item.Icon className="h-3.5 w-3.5" />
                </span>
              </motion.button>
            ))}
          </div>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        data-testid="admin-fab-command-orb"
        aria-label={lang === 'en' ? 'Quick Command Menu' : 'เมนูลัดคำสั่งแอดมิน'}
        aria-expanded={open}
        whileHover={{ scale: 1.09 }}
        whileTap={{ scale: 0.92 }}
        transition={{ type: 'spring', stiffness: 460, damping: 24 }}
        onClick={() => setOpen((v) => !v)}
        className="pointer-events-auto relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#071E44] via-[#0F4C81] to-[#10B981] text-white shadow-[0_14px_30px_-8px_rgba(7,30,68,0.65)] border border-sky-200/45 cursor-pointer"
      >
        <svg
          viewBox="0 0 48 48"
          className="admin-orb-spin pointer-events-none absolute -inset-1 h-[calc(100%+8px)] w-[calc(100%+8px)]"
          aria-hidden="true"
        >
          <circle
            cx="24"
            cy="24"
            r="22"
            fill="none"
            stroke="rgba(56, 189, 248, 0.5)"
            strokeWidth="1.4"
            strokeDasharray="7 7"
          />
        </svg>
        <motion.span
          initial={false}
          animate={{ rotate: open ? 45 : 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="relative z-10 flex items-center justify-center"
        >
          <Plus className="h-5 w-5" />
        </motion.span>
      </motion.button>
    </div>
  );
}

