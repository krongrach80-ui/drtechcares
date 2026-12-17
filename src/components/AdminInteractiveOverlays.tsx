import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { PatientRecord, UserAccount } from '@drtechcares/api-client';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import {
  Activity,
  Award,
  Check,
  ChevronRight,
  Command,
  Copy,
  FileText,
  KeyRound,
  Layers,
  Pencil,
  Phone,
  Search,
  Shield,
  Trash2,
  UserCheck,
  Users,
  X,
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

  const handleCopyUsername = () => {
    if (!user) return;
    const text = `@${user.username.replace(/^@+/, '')}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedHandle(true);
    window.setTimeout(() => setCopiedHandle(false), 1600);
  };

  return (
    <AnimatePresence>
      {user && (
        <motion.div
          data-testid="admin-quick-inspector-drawer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[75] flex justify-end bg-[#061835]/35 backdrop-blur-xs"
        >
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="w-full max-w-md h-full bg-white border-l border-sky-200 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Deep Navy Sculpted Header */}
            <div className="admin-command-hero p-5 text-white shrink-0 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold tracking-wider text-sky-200 uppercase">
                  {copy.inspectorTitle}
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-3.5 min-w-0">
                <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#0F3C70] border border-sky-300/35 text-xl font-black text-white shadow-md">
                  {user.fullName.trim().slice(0, 1) || 'U'}
                  <span
                    className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-[#061937] ${
                      user.active ? 'bg-emerald-400' : 'bg-rose-400'
                    }`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-black text-white truncate">{user.fullName}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCopyUsername}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/12 hover:bg-white/20 border border-sky-200/25 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-100 cursor-pointer transition-colors"
                    >
                      <span>@{user.username.replace(/^@+/, '')}</span>
                      {copiedHandle ? (
                        <Check className="h-3 w-3 text-emerald-300" />
                      ) : (
                        <Copy className="h-3 w-3 text-sky-200" />
                      )}
                      <span className="text-[9.5px] font-sans">
                        {copiedHandle ? copy.copiedHandle : copy.copyHandle}
                      </span>
                    </button>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 border border-emerald-300/30 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200">
                      {user.role}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Info Details */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F8FBFF]">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-500">{copy.usernameLabel}</span>
                  <span className="font-mono font-extrabold text-[#0284C7]">
                    @{user.username.replace(/^@+/, '')}
                  </span>
                </div>
                <div className="h-px bg-slate-100" />
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-500">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {copy.phoneLabel}
                  </span>
                  <span className="font-mono font-bold text-[#071E44]">
                    {user.phone || '08X-XXX-XXXX'}
                  </span>
                </div>
                <div className="h-px bg-slate-100" />
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-500">
                    <Shield className="h-3.5 w-3.5 text-slate-400" />
                    {copy.roleLabel}
                  </span>
                  <span className="font-extrabold text-[#0F4C81]">{user.role}</span>
                </div>
                {licenseNo && (
                  <>
                    <div className="h-px bg-slate-100" />
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-slate-500">
                        <Award className="h-3.5 w-3.5 text-amber-600" />
                        {copy.licenseLabel}
                      </span>
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900">
                        {licenseNo}
                      </span>
                    </div>
                  </>
                )}
                <div className="h-px bg-slate-100" />
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-500">
                    <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                    {copy.statusLabel}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      user.active
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${user.active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    {user.active ? copy.activeText : copy.suspendedText}
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom Tactile Action Dock */}
            {isAdmin && (
              <div className="p-4 border-t border-slate-200 bg-white space-y-2 shrink-0">
                <div className="grid grid-cols-2 gap-2">
                  {user.role !== 'patient' && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEdit(user);
                      }}
                      className="btn-azure-soft h-9 rounded-xl px-3 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>{copy.editBtn}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onResetPassword(user);
                    }}
                    className="btn-azure-white h-9 rounded-xl px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#0284C7]" />
                    <span>{copy.resetPwdBtn}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {user.id !== currentUserId && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        onToggleActive(user);
                      }}
                      className="flex-1 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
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
                      className="h-9 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 text-xs font-bold text-rose-700 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{copy.deleteBtn}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

