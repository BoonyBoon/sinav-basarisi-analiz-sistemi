import React, { useState, useEffect } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { roleLabel } from '../utils/roles';
import { Header } from '../components/Header';
import { 
  ArrowLeft, KeyRound, Users, FileSpreadsheet, Settings,
  Check, X, Plus, AlertCircle, CheckCircle2, ShieldCheck,
  Lock, Bell, Trash2, Building2, BookOpen, RefreshCw, UserCheck, Award,
  PenLine, ClipboardCheck, CalendarClock, Search, ChevronRight, ExternalLink
} from 'lucide-react';
import { apiClient } from '../api/client';
import { triggerContextualTour } from '../components/GuidedTour';
import { buildAuditFeed, matchesAuditQuery, AUDIT_KIND_LABEL, AUDIT_KIND_ORDER, type AuditKind } from '../utils/auditFeed';
import { toast, sdsConfirm } from '../components/SdsToast';
import {
  DEFAULT_SELCUK_GRADE_SCALES,
  getActiveGradeScales,
  setActiveGradingRegulation,
  type GradeScaleItem
} from '../utils/grade';

interface ResetRequest {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  department: string;
  title?: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt?: string;
  requestedAt?: string;
  decisionDate?: string;
  hasNewPassword?: boolean;
  generatedPassword?: string;
}

export interface UserDto {
  id: number;
  username: string;
  email: string;
  fullName: string;
  title?: string;
  department: string;
  role: string;
  isActive: boolean;
  isProtected?: boolean;
  mustChangePassword?: boolean;
}

type AdminUser = UserDto;

interface DepartmentItem {
  id: number;
  code: string;
  name: string;
  faculty: string;
  isActive: boolean;
  instructorCount?: number;
  courseCount?: number;
  departmentChair?: string;
}

interface BolognaOutcomeItem {
  id?: number;
  code: string;
  description: string;
}

interface BolognaCourseItem {
  id: number;
  code: string;
  name: string;
  department: string;
  academicYear: string;
  semester: string;
  instructorId: number;
  instructorName: string;
  assistantInstructorId?: number | null;
  assistantInstructorName?: string | null;
  learningOutcomes: BolognaOutcomeItem[];
}

// Selçuk Üniversitesi Teknoloji Fakültesi'nin geçerli bölümleri (backend: Services/TechnologyFaculty.cs ile aynı)
const TECHNOLOGY_FACULTY_DEPARTMENTS = [
  { code: 'BLM', name: 'Bilgisayar Mühendisliği' },
  { code: 'EEM', name: 'Elektrik-Elektronik Mühendisliği' },
  { code: 'MAK', name: 'Makine Mühendisliği' },
  { code: 'MEK', name: 'Mekatronik Mühendisliği' },
  { code: 'MMM', name: 'Metalurji ve Malzeme Mühendisliği' }
];

interface BolognaDepartmentSummary {
  department: string;
  success: boolean;
  message: string;
  foundCoursesCount: number;
  newCoursesCount?: number;
  modifiedCoursesCount?: number;
  unchangedCoursesCount?: number;
  outcomesCount?: number;
  addedCoursesCount?: number;
  updatedCoursesCount?: number;
  syncedOutcomesCount?: number;
  failedCount?: number;
  errors?: string[];
}

interface BolognaDiffItem {
  department?: string;
  code: string;
  status: 'New' | 'Modified' | 'Unchanged' | 'Locked';
  /** Dersin aktarılacağı akademik yıl (aktif dönemin yılı). */
  academicYear?: string;
  /** Status 'Locked': ders kapalı/arşivlenmiş döneme düştüğü için aktarılmaz. */
  lockReason?: string | null;
  oldName?: string | null;
  newName: string;
  oldSemester?: string | null;
  newSemester: string;
  oldEcts?: number | null;
  newEcts: number;
  courseType: string;
  oldOutcomes: BolognaOutcomeItem[];
  newOutcomes: BolognaOutcomeItem[];
}

interface BolognaDiffPreview {
  department: string;
  sourceUrl?: string;
  sourceInfo?: string;
  usedFallbackJson?: boolean;
  usedFallback?: boolean;
  totalFound: number;
  newCount: number;
  modifiedCount: number;
  unchangedCount: number;
  lockedCount: number;
  targetYear?: string;
  message: string;
  items: BolognaDiffItem[];
  courses?: any[];
  departmentSummaries?: BolognaDepartmentSummary[];
}

const TERM_STATUS_LABEL: Record<string, string> = {
  Active: 'Aktif',
  Closed: 'Kapalı',
  Archived: 'Arşivlendi'
};

const EXAM_TYPE_LABEL: Record<string, string> = {
  Midterm: 'Vize', Final: 'Final', Resit: 'Bütünleme', MakeUp: 'Mazeret',
  Quiz: 'Kısa sınav', Project: 'Proje', Homework: 'Ödev', Practice: 'Uygulama'
};

interface AcademicTermItem {
  id: number;
  academicYear: string;
  semester: string;
  status: 'Active' | 'Closed' | 'Archived';
  effectiveDate: string;
  closedAt?: string | null;
  archivedAt?: string | null;
  versionTag?: string;
}

export const AdminPanel: React.FC = () => {
  const navigate = useNavigate();
  // Rol Bazlı Erişim Kontrolü: Instructor rolü Admin Paneline erişemez, ana sayfaya yönlendirilir
  const storedUser = localStorage.getItem('sds_user');
  let currentRole = '';
  let currentUserId = 0;
  let currentDepartment = 'Bilgisayar Mühendisliği';
  if (storedUser) {
    try {
      const parsed = JSON.parse(storedUser);
      currentRole = parsed.role || '';
      currentUserId = Number(parsed.id) || 0;
      currentDepartment = parsed.department || 'Bilgisayar Mühendisliği';
    } catch {}
  }

  if (currentRole === 'Instructor' || currentRole === 'AssistantInstructor') {
    return <Navigate to="/" replace />;
  }

  const [activeTab, setActiveTab] = useState<'password' | 'users' | 'departments' | 'bologna' | 'grading' | 'optical' | 'governance'>('password');

  // --- 1. SEKME: ŞİFRE SIFIRLAMA TALEPLERİ ---
  const [resetSubTab, setResetSubTab] = useState<'Pending' | 'Approved' | 'Rejected'>('Pending');
  const [resetRequests, setResetRequests] = useState<ResetRequest[]>([]);
  const [lastApprovedInfo, setLastApprovedInfo] = useState<{ name: string; pass: string; tempPassword?: string } | null>(null);

  // --- 2. SEKME: KULLANICI İŞLEMLERİ (Doğrudan SQL Server GET /api/admin/users Verisi) ---
  const [users, setUsers] = useState<UserDto[]>([]);
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserTitle, setNewUserTitle] = useState('Dr. Öğr. Üyesi');
  const [newUserDepartment, setNewUserDepartment] = useState(currentDepartment || 'Bilgisayar Mühendisliği');
  const [newUserRole, setNewUserRole] = useState('Instructor');
  const [userCreatedMessage, setUserCreatedMessage] = useState<string | null>(null);
  const [toggleLoadingId, setToggleLoadingId] = useState<number | null>(null);
  const [createdUserModal, setCreatedUserModal] = useState<{
    fullName: string;
    email: string;
    tempPassword: string;
    role: string;
  } | null>(null);

  // Dekanlık Yetkisini Devret (Transfer Admin Role) State
  const [transferTargetUserId, setTransferTargetUserId] = useState<string>('');
  const [transferReason, setTransferReason] = useState<string>('');
  const [transferLoading, setTransferLoading] = useState<boolean>(false);

  // Bölüm Başkanlığı Yetkisini Ata / Devret (Transfer Department Head Role) State
  const [deptHeadTargetUserId, setDeptHeadTargetUserId] = useState<string>('');
  const [deptHeadTargetDept, setDeptHeadTargetDept] = useState<string>(currentDepartment || 'Bilgisayar Mühendisliği');
  const [deptHeadReason, setDeptHeadReason] = useState<string>('');
  const [deptHeadLoading, setDeptHeadLoading] = useState<boolean>(false);

  // --- 3. SEKME: BÖLÜM YÖNETİMİ (YALNIZCA DEKANLIK - ADMIN) ---
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [newDeptCode, setNewDeptCode] = useState('');
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptFaculty, setNewDeptFaculty] = useState('Teknoloji / Mühendislik Fakültesi');
  const [deptMessage, setDeptMessage] = useState<string | null>(null);
  const [deptLoading, setDeptLoading] = useState(false);

  // --- 4. SEKME: BOLOGNA & DERS/KAZANIM SENKRONİZASYONU (BÖLÜM BAŞKANI & DEKANLIK) ---
  const [bolognaCourses, setBolognaCourses] = useState<BolognaCourseItem[]>([]);
  const [bolognaSyncLoading, setBolognaSyncLoading] = useState(false);
  const [bolognaProgress, setBolognaProgress] = useState<string | null>(null);
  const [bolognaMessage, setBolognaMessage] = useState<string | null>(null);
  const [bolognaMessageIsError, setBolognaMessageIsError] = useState(false);
  // Son Bologna önizleme / uygulama işleminin bölüm bazlı özeti ("Tüm Bölümler" için her bölüm ayrı satır)
  const [bolognaRunSummary, setBolognaRunSummary] = useState<{ mode: 'preview' | 'apply'; rows: BolognaDepartmentSummary[] } | null>(null);
  const [selectedInstructorMap, setSelectedInstructorMap] = useState<Record<number, number>>({});
  const [selectedAssistantMap, setSelectedAssistantMap] = useState<Record<number, number | ''>>({});
  const [bolognaDiffPreview, setBolognaDiffPreview] = useState<BolognaDiffPreview | null>(null);
  const [bolognaApplyLoading, setBolognaApplyLoading] = useState(false);

  // --- 7. SEKME: AKADEMİK DÖNEM, ARŞİV VE DEĞERLENDİRME TAMAMLANMA RAPORLARI ---
  const [academicTerms, setAcademicTerms] = useState<AcademicTermItem[]>([]);
  const [newTermYear, setNewTermYear] = useState('2026-2027');
  const [newTermSemester, setNewTermSemester] = useState('Bahar');
  const [newTermEffectiveDate, setNewTermEffectiveDate] = useState('2027-02-15');
  const [governanceCourses, setGovernanceCourses] = useState<any[]>([]);
  const [governanceAuditLogs, setGovernanceAuditLogs] = useState<any[]>([]);
  const [governanceSnapshots, setGovernanceSnapshots] = useState<any[]>([]);
  const [governanceSystemLogs, setGovernanceSystemLogs] = useState<any[]>([]);
  const [governanceSelectedTerm, setGovernanceSelectedTerm] = useState<AcademicTermItem | null>(null);
  const [governanceSummary, setGovernanceSummary] = useState({ total: 0, completed: 0, pending: 0, unassigned: 0 });
  const [showUnassignedCourses, setShowUnassignedCourses] = useState(false);
  const [expandedGovernanceCourseId, setExpandedGovernanceCourseId] = useState<number | null>(null);
  // İşlem kayıtları: tek zaman akışı + tür filtresi + arama
  const [auditFilter, setAuditFilter] = useState<AuditKind | 'all'>('all');
  const [auditQuery, setAuditQuery] = useState('');
  const [expandedAuditKey, setExpandedAuditKey] = useState<string | null>(null);
  const auditFeed = React.useMemo(
    () => buildAuditFeed(governanceSystemLogs, governanceAuditLogs),
    [governanceSystemLogs, governanceAuditLogs]
  );
  // Dönem & Raporlar ekranı alt sekmeleri: tek dönem seçici hepsini yönetir
  const [governanceView, setGovernanceView] = useState<'completion' | 'archive' | 'audit' | 'terms'>('completion');
  const visibleGovernanceCourses = showUnassignedCourses ? governanceCourses : governanceCourses.filter((c: any) => c.isAssigned);

  // --- 5. SEKME: NOTLANDIRMA YÖNETMELİĞİ (DİNAMİK DEKANLIK HARF BAREMİ) ---
  const [vizeWeight, setVizeWeight] = useState<number>(40);
  // Bütünleme kuralı: 'Replace' = bütünleme finalin yerine geçer (final saklanır); 'Max' = yüksek olan geçerli
  const [resitPolicy, setResitPolicy] = useState<'Replace' | 'Max'>('Replace');
  const [finalWeight, setFinalWeight] = useState<number>(60);
  const [gradeScales, setGradeScales] = useState<GradeScaleItem[]>(getActiveGradeScales());
  const [gradingSaved, setGradingSaved] = useState(false);
  const [gradingSavedMsg, setGradingSavedMsg] = useState('Notlandırma yönetmeliği başarıyla kaydedildi!');
  const [gradingSaveLoading, setGradingSaveLoading] = useState(false);

  // --- 6. SEKME: OPTİK FORM AYARLARI (No: 0-9, Kitapçık: 20-21, AdSoyad: 21-42, Cevaplar: 42-67) ---
  // Düzenlenen optik şablonun kimliği (sunucu en güncel sürümü ilk sırada döndürür)
  const [opticalSettingId, setOpticalSettingId] = useState<number>(1);
  const [opticalSettings, setOpticalSettings] = useState({
    studentNoStart: 0,
    studentNoEnd: 9,
    bookletTypeStart: 20,
    bookletTypeEnd: 21,
    studentNameStart: 21,
    studentNameEnd: 42,
    answersStart: 42,
    answersEnd: 67
  });
  const [opticalSaved, setOpticalSaved] = useState(false);

  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('sds_token') || localStorage.getItem('token') || '';
      const response = await apiClient.get<UserDto[]>('/api/admin/users', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      });
      if (response.data && Array.isArray(response.data)) {
        setUsers(response.data);
      } else {
        setUsers([]);
      }
    } catch (err) {
      console.error('Kullanıcı listesi alınamadı:', err);
      setUsers([]);
    }
  };

  const fetchDepartments = async () => {
    try {
      const res = await apiClient.get<DepartmentItem[]>('/api/admin/departments');
      if (res.data && Array.isArray(res.data)) {
        setDepartments(res.data);
      }
    } catch {
      setDepartments([]);
    }
  };

  // Yönerge 2: Bologna dersleri yalnızca Bölüm Başkanlığı tarafından, kendi bölümü için yönetilir.
  const fetchBolognaCourses = async () => {
    if (currentRole !== 'AdminInstructor') return;
    try {
      const target = currentDepartment;
      const param = target ? `?department=${encodeURIComponent(target)}` : '';
      const res = await apiClient.get<BolognaCourseItem[]>(`/api/admin/bologna/courses${param}`);
      if (res.data && Array.isArray(res.data)) {
        setBolognaCourses(res.data);
        const map: Record<number, number> = {};
        const assistantMap: Record<number, number | ''> = {};
        res.data.forEach(c => {
          map[c.id] = c.instructorId;
          assistantMap[c.id] = c.assistantInstructorId ?? '';
        });
        setSelectedInstructorMap(map);
        setSelectedAssistantMap(assistantMap);
      }
    } catch {
      setBolognaCourses([]);
    }
  };

  // Dönem seçimi korunur: işlem sonrası yenilemede kullanıcının baktığı dönem değişmez.
  const governanceTermIdRef = React.useRef<number | undefined>(undefined);
  const fetchGovernanceOverview = async (termId?: number) => {
    const requested = termId ?? governanceTermIdRef.current;
    try {
      const res = await apiClient.get('/api/admin/governance-overview', {
        params: requested ? { termId: requested } : undefined
      });
      const d = res.data;
      if (!d) return;
      if (Array.isArray(d.academicTerms)) setAcademicTerms(d.academicTerms);
      setGovernanceSelectedTerm(d.selectedTerm ?? null);
      governanceTermIdRef.current = d.selectedTerm?.id ?? undefined;
      setGovernanceCourses(Array.isArray(d.courseReports) ? d.courseReports : []);
      setGovernanceAuditLogs(Array.isArray(d.scoreChanges) ? d.scoreChanges : []);
      setGovernanceSnapshots(Array.isArray(d.snapshots) ? d.snapshots : []);
      setGovernanceSystemLogs(Array.isArray(d.systemAuditLogs) ? d.systemAuditLogs : []);
      setGovernanceSummary({
        total: Number(d.totalCourses ?? 0),
        completed: Number(d.completedCoursesCount ?? 0),
        pending: Number(d.pendingCoursesCount ?? 0),
        unassigned: Number(d.unassignedCoursesCount ?? 0)
      });
      setExpandedGovernanceCourseId(null);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Dönem raporu yüklenemedi.');
    }
  };

  const loadResetRequests = async () => {
    try {
      const res = await apiClient.get('/api/admin/reset-requests');
      if (res.data && Array.isArray(res.data)) {
        setResetRequests(res.data);
      }
    } catch {
      setResetRequests([]);
    }
  };

  // Rol Güvenliği: Eğer kullanıcı Dekanlık (Admin) değilse ve departments sekmesindeyse güvenli sekmeye çek (Bologna sekmesi Bölüm Başkanına da açıktır!)
  useEffect(() => {
    if (currentRole !== 'Admin' && activeTab === 'departments') {
      setActiveTab('password');
    }
  }, [currentRole, activeTab]);

  useEffect(() => {
    fetchUsers();
    loadResetRequests();
    if (currentRole === 'AdminInstructor') fetchBolognaCourses();
    fetchGovernanceOverview();
    if (currentRole === 'Admin') {
      fetchDepartments();
    }
    setTimeout(() => {
      triggerContextualTour('admin');
    }, 450);

    apiClient.get('/api/optical-settings').then(res => {
      if (res.data && res.data.length > 0) {
        const s = res.data[0];
        if (typeof s.id === 'number') setOpticalSettingId(s.id);
        const isLegacyDefaults =
          s.studentNoStart === 0 &&
          s.studentNoLength === 10 &&
          s.studentNameStart === 11 &&
          s.bookletTypeStart === 37 &&
          s.answersStart === 39;

        if (isLegacyDefaults) {
          setOpticalSettings({
            studentNoStart: 0,
            studentNoEnd: 9,
            bookletTypeStart: 20,
            bookletTypeEnd: 21,
            studentNameStart: 21,
            studentNameEnd: 42,
            answersStart: 42,
            answersEnd: 67
          });
        } else {
          setOpticalSettings({
            studentNoStart: s.studentNoStart,
            studentNoEnd: s.studentNoStart + s.studentNoLength,
            studentNameStart: s.studentNameStart,
            studentNameEnd: s.studentNameStart + s.studentNameLength,
            bookletTypeStart: s.bookletTypeStart,
            bookletTypeEnd: s.bookletTypeStart + s.bookletTypeLength,
            answersStart: s.answersStart,
            answersEnd: s.answersStart + s.answersLength
          });
        }
      }
    }).catch(() => {});

    apiClient.get('/api/admin/grading-regulation').then(res => {
      if (res.data) {
        const mw = typeof res.data.midtermWeight === 'number' ? res.data.midtermWeight : 40;
        const fw = typeof res.data.finalWeight === 'number' ? res.data.finalWeight : 60;
        setVizeWeight(mw);
        setFinalWeight(fw);
        setResitPolicy(String(res.data.resitPolicy ?? res.data.ResitPolicy ?? 'Replace') === 'Max' ? 'Max' : 'Replace');

        const rawScales = res.data.scales || res.data.Scales;
        if (Array.isArray(rawScales) && rawScales.length > 0) {
          const mapped: GradeScaleItem[] = rawScales.map((s: any) => ({
            grade: String(s.grade ?? s.Grade ?? '').trim().toUpperCase(),
            min: Number(s.min ?? s.Min ?? 0),
            max: Number(s.max ?? s.Max ?? 100),
            coefficient: Number(s.coefficient ?? s.Coefficient ?? 0),
            description: String(s.description ?? s.Description ?? '')
          }));
          setGradeScales(mapped);
          setActiveGradingRegulation(mapped, mw, fw);
        }
      }
    }).catch(() => {});
  }, []);

  // --- Şifre Onayla / Reddet Aksiyonları ---
  const handleApproveReset = async (req: ResetRequest) => {
    try {
      const res = await apiClient.post(`/api/admin/reset-requests/${req.id}/approve`);
      await loadResetRequests();
      setResetRequests(prev => prev.map(r => r.id === req.id ? { ...r, status: 'Approved' } : r));
      const tempPass = res.data?.temporaryPassword;
      const successMsg = tempPass
        ? `Şifremi unuttum talebi onaylandı. Geçici şifre (${tempPass}) üretildi ve hocaya iletildi.`
        : 'Şifre onaylandı ve hocanın kurumsal e-postasına aktivasyon bildirimi gönderildi.';
      setLastApprovedInfo({ 
        name: req.fullName, 
        pass: successMsg,
        tempPassword: tempPass
      });
      toast.success(`${req.fullName} için şifre talebi onaylandı.`);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Onaylama işlemi sırasında bir sorun oluştu.');
    }
  };

  const handleRejectReset = async (id: number) => {
    try {
      await apiClient.post(`/api/admin/reset-requests/${id}/reject`);
      await loadResetRequests();
      setResetRequests(prev => prev.map(r => r.id === id ? { ...r, status: 'Rejected' } : r));
      toast.success('Şifre sıfırlama talebi reddedildi.');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Reddetme işlemi sırasında bir sorun oluştu.');
    }
  };

  // --- Bölüm Açma & Silme (Yalnızca Dekanlık / Admin) ---
  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentRole !== 'Admin') {
      toast.error('Yeni bölüm açma yetkisi yalnızca Dekanlık Yönetimine aittir.');
      return;
    }
    if (!newDeptName.trim()) return;

    setDeptLoading(true);
    try {
      const res = await apiClient.post('/api/admin/departments', {
        code: newDeptCode.trim(),
        name: newDeptName.trim(),
        faculty: newDeptFaculty.trim()
      });
      const msg = res.data?.message || `"${newDeptName}" bölümü başarıyla açıldı.`;
      setDeptMessage(msg);
      toast.success(msg);
      setNewDeptCode('');
      setNewDeptName('');
      await fetchDepartments();
      setTimeout(() => setDeptMessage(null), 4000);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Bölüm açılırken bir hata oluştu.');
    } finally {
      setDeptLoading(false);
    }
  };

  const handleDeleteDepartment = async (dept: DepartmentItem) => {
    if (currentRole !== 'Admin') return;
    const confirmed = await sdsConfirm(
      `"${dept.name}" (${dept.code}) bölümünü sistemden kaldırmak istediğinize emin misiniz?`,
      {
        title: 'Bölümü Sil / Pasife Al',
        confirmLabel: 'Evet, Bölümü Kaldır',
        cancelLabel: 'Vazgeç',
        variant: 'danger'
      }
    );
    if (!confirmed) return;
    try {
      await apiClient.delete(`/api/admin/departments/${dept.id}`);
      toast.success(`"${dept.name}" bölümü kaldırıldı.`);
      await fetchDepartments();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Bölüm silinemedi.');
    }
  };

  // --- Bologna Senkronizasyonu ve Karşılaştırmalı Onaylı Güncelleme (Bölüm Başkanı & Dekanlık) ---
  const handleSyncBologna = async () => {
    setBolognaSyncLoading(true);
    setBolognaMessage(null);
    setBolognaMessageIsError(false);
    setBolognaRunSummary(null);
    try {
      // Bölüm Başkanı yalnızca kendi bölümünün derslerini Bologna'dan getirir (Yönerge 2).
      const syncDept = currentDepartment;
      const targets = [syncDept];

      const diffItems: BolognaDiffItem[] = [];
      const summaries: BolognaDepartmentSummary[] = [];
      const mergedCourses: any[] = [];
      const counts = { found: 0, added: 0, modified: 0, unchanged: 0 };
      let sourceInfo = '';
      let lastMessage = '';

      for (let i = 0; i < targets.length; i++) {
        const dept = targets[i];
        setBolognaProgress(targets.length > 1 ? `${i + 1}/${targets.length} · ${dept}` : dept);
        try {
          // Yönerge: önce veritabanına yazmadan Eski / Yeni karşılaştırmalı önizleme getirilir
          const res = await apiClient.post<any>('/api/admin/bologna/preview-sync', { department: dept });
          const r = res.data || {};
          const items: BolognaDiffItem[] = Array.isArray(r.diffItems) ? r.diffItems : [];
          diffItems.push(...items);
          if (Array.isArray(r.courses)) mergedCourses.push(...r.courses);
          if (Array.isArray(r.departmentSummaries)) summaries.push(...r.departmentSummaries);
          counts.found += Number(r.foundCount ?? items.length);
          counts.added += Number(r.newCoursesCount ?? items.filter(x => x.status === 'New').length);
          counts.modified += Number(r.modifiedCoursesCount ?? items.filter(x => x.status === 'Modified').length);
          counts.unchanged += Number(r.unchangedCoursesCount ?? items.filter(x => x.status === 'Unchanged').length);
          if (!sourceInfo && r.sourceInfo) sourceInfo = r.sourceInfo;
          lastMessage = r.message || lastMessage;
        } catch (err: any) {
          const detail = err.response?.data?.message || err.message || 'Bilinmeyen hata';
          summaries.push({
            department: dept, success: false, message: `${dept}: ${detail}`,
            foundCoursesCount: 0, newCoursesCount: 0, modifiedCoursesCount: 0, unchangedCoursesCount: 0, outcomesCount: 0
          } as BolognaDepartmentSummary);
        }
        // Ara sonuçları her bölümden sonra göster
        setBolognaRunSummary({ mode: 'preview', rows: [...summaries] });
      }

      const raw: any = {
        department: syncDept,
        sourceInfo,
        foundCount: counts.found,
        newCoursesCount: counts.added,
        modifiedCoursesCount: counts.modified,
        unchangedCoursesCount: counts.unchanged,
        courses: mergedCourses,
        message: targets.length === 1
          ? lastMessage
          : `${syncDept}: ${targets.length} bölümün ${summaries.filter(x => x.success).length} tanesinden ${counts.found} ders çekildi (${counts.added} yeni, ${counts.modified} güncellenecek, ${counts.unchanged} değişmeyen).`
      };
      setBolognaRunSummary(summaries.length > 0 ? { mode: 'preview', rows: summaries } : null);

      const failed = summaries.filter(x => !x.success);
      if (failed.length > 0) {
        toast.error(`${failed.length} bölümde Bologna verisi alınamadı: ${failed.map(x => x.department).join(', ')}. Ayrıntılar özet tablosunda.`);
      }

      if (raw && diffItems.length > 0) {
        const normalizedPreview: BolognaDiffPreview = {
          department: raw.department || syncDept,
          sourceUrl: raw.sourceInfo || '',
          sourceInfo: raw.sourceInfo || '',
          usedFallbackJson: false,
          usedFallback: false,
          totalFound: Number(raw.foundCount ?? diffItems.length),
          newCount: Number(raw.newCoursesCount ?? diffItems.filter(i => i.status === 'New').length),
          modifiedCount: Number(raw.modifiedCoursesCount ?? diffItems.filter(i => i.status === 'Modified').length),
          unchangedCount: Number(raw.unchangedCoursesCount ?? diffItems.filter(i => i.status === 'Unchanged').length),
          lockedCount: diffItems.filter(i => i.status === 'Locked').length,
          targetYear: raw.targetAcademicYear || diffItems.find(i => i.academicYear)?.academicYear,
          message: raw.message || `${syncDept} için ${diffItems.length} ders karşılaştırmaya hazır.`,
          items: diffItems,
          courses: Array.isArray(raw.courses) ? raw.courses : undefined,
          departmentSummaries: summaries
        };
        setBolognaDiffPreview(normalizedPreview);
        toast.info(`Karşılaştırma hazır: ${normalizedPreview.totalFound} ders (${normalizedPreview.newCount} yeni, ${normalizedPreview.modifiedCount} güncellenen).`);
      } else {
        // Hiç ders alınamadıysa onaysız senkronizasyon YAPILMAZ; sonuç ve hatalar bildirilir
        setBolognaMessage(raw?.message || 'Bologna\'dan karşılaştırılacak ders alınamadı.');
      }
    } catch (err: any) {
      const detail =
        err.response?.data?.message ||
        err.response?.data?.title ||
        (typeof err.response?.data === 'string' && err.response.data.trim() ? err.response.data : null) ||
        err.message ||
        'Bologna senkronizasyonu sırasında bir hata oluştu.';
      toast.error(`Bologna Hatası (${err.response?.status || 'Ağ'}): ${detail}`);
    } finally {
      setBolognaSyncLoading(false);
      setBolognaProgress(null);
    }
  };

  const handleApplyApprovedBolognaDiff = async () => {
    if (!bolognaDiffPreview) return;
    setBolognaApplyLoading(true);
    try {
      const res = await apiClient.post('/api/admin/bologna/apply-sync', {
        department: bolognaDiffPreview.department,
        courses: bolognaDiffPreview.courses,
        approvedCourses: bolognaDiffPreview.items
      });
      const msg = res.data?.message || `${bolognaDiffPreview.department} için onaylanan değişiklikler uygulandı.`;
      const applied: BolognaDepartmentSummary[] = Array.isArray(res.data?.departmentSummaries) ? res.data.departmentSummaries : [];
      setBolognaRunSummary(applied.length > 0 ? { mode: 'apply', rows: applied } : null);
      setBolognaMessage(msg);
      if (applied.some(x => !x.success)) {
        toast.error('Bazı bölümlerde uygulama hatası oluştu; ayrıntılar özet tablosunda.');
      } else {
        toast.success('Onaylanan Bologna değişiklikleri uygulandı.');
      }
      setBolognaDiffPreview(null);
      await fetchBolognaCourses();
      if (currentRole === 'Admin') {
        await fetchDepartments();
      }
    } catch (err: any) {
      const detail =
        err.response?.data?.message ||
        err.response?.data?.title ||
        err.message ||
        'Bologna güncellemesi onaylanırken bir hata oluştu.';
      toast.error(`Bologna Onay Hatası (${err.response?.status || 'Ağ'}): ${detail}`);
    } finally {
      setBolognaApplyLoading(false);
    }
  };

  const handleAssignInstructor = async (courseId: number) => {
    const instructorId = selectedInstructorMap[courseId];
    if (!instructorId) {
      toast.info('Lütfen önce bir sorumlu öğretim elemanı seçiniz.');
      return;
    }
    const rawAssist = selectedAssistantMap[courseId];
    const assistantInstructorId = rawAssist ? Number(rawAssist) : 0;
    try {
      const res = await apiClient.put(`/api/admin/bologna/courses/${courseId}/assign-instructor`, {
        instructorId,
        assistantInstructorId
      });
      const msg = res.data?.message || 'Ders ilgili öğretim elemanlarına başarıyla atandı.';
      setBolognaMessage(msg);
      toast.success(msg);
      window.dispatchEvent(new Event('sds-notifications-updated'));
      await fetchBolognaCourses();
      setTimeout(() => setBolognaMessage(null), 4000);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Öğretim üyesi ataması yapılamadı.');
    }
  };

  const handleCreateAcademicTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentRole !== 'Admin') return;
    try {
      const res = await apiClient.post('/api/admin/academic-terms', {
        academicYear: newTermYear.trim(),
        semester: newTermSemester,
        effectiveDate: newTermEffectiveDate
      });
      toast.success(res.data?.message || 'Yeni akademik dönem açıldı.');
      await fetchGovernanceOverview();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Akademik dönem açılamadı.');
    }
  };

  const handleUpdateAcademicTermStatus = async (termId: number, status: 'Active' | 'Closed' | 'Archived') => {
    if (currentRole !== 'Admin') return;
    const term = academicTerms.find(t => t.id === termId);
    const termLabel = term ? `${term.academicYear} ${term.semester}` : 'Bu dönem';
    if (status === 'Archived') {
      const ok = await sdsConfirm({
        title: `${termLabel} dönemi arşivlensin mi?`,
        message:
          `Arşivlenince:
` +
          `• Bu dönemin derslerine yeni sınav eklenemez, not girilemez ve değiştirilemez.
` +
          `• Her sınav, kesinleştiği andaki öğrenme çıktıları ve not kurallarıyla dondurulur; sonraki ayar değişikliklerinden etkilenmez.
` +
          `• Dönemin verileri silinmez; "Dönem & Raporlar" ekranında (Dönem & Raporlar) dönem seçilerek görüntülenir.

` +
          `Bu işlem geri alınamaz: arşivlenen dönem yeniden açılamaz.`,
        confirmText: 'Arşivle',
        cancelText: 'Vazgeç',
        variant: 'danger'
      });
      if (!ok) return;
    } else if (status === 'Closed') {
      const ok = await sdsConfirm({
        title: `${termLabel} dönemi kapatılsın mı?`,
        message:
          `Kapatılınca bu dönemin derslerine yeni sınav eklenemez ve notlar değiştirilemez.
` +
          `Gerekirse Dekanlık dönemi "Yeniden Aç" ile tekrar açabilir.`,
        confirmText: 'Dönemi Kapat'
      });
      if (!ok) return;
    }
    try {
      const res = await apiClient.put(`/api/admin/academic-terms/${termId}/status`, { status });
      toast.success(res.data?.message || 'Dönem durumu güncellendi.');
      await fetchGovernanceOverview();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Dönem durumu güncellenemedi.');
    }
  };

  // --- Dekanlık Yetkisini Devret (Transfer Admin Role) ---
  const handleTransferDeanRole = async () => {
    if (currentRole !== 'Admin' || !transferTargetUserId) return;
    const targetUser = users.find(u => u.id === Number(transferTargetUserId));
    if (!targetUser) return;

    const confirmed = await sdsConfirm(
      `DİKKAT: Dekanlık yetkinizi "${targetUser.title || ''} ${targetUser.fullName}" (${targetUser.email}) hocamıza devretmek üzeresiniz.\n\nBu işlem onaylandığı anda kendi hesabınız standart 'Öğretim Üyesi' (Instructor) rolüne düşecek ve Dekanlık Yönetim Paneline erişiminiz kesilecektir. Onaylıyor musunuz?`,
      {
        title: 'Dekanlık Yetkisi Devir Onayı',
        confirmLabel: 'Evet, Dekanlık Yetkisini Devret',
        cancelLabel: 'Vazgeç'
      }
    );
    if (!confirmed) {
      return;
    }

    setTransferLoading(true);
    try {
      const res = await apiClient.post('/api/users/transfer-dean-role', {
        targetUserId: Number(transferTargetUserId),
        reason: transferReason.trim() || undefined
      });

      if (res.data?.updatedToken) {
        localStorage.setItem('sds_token', res.data.updatedToken);
      }

      if (storedUser) {
        try {
          const parsed = JSON.parse(storedUser);
          parsed.role = 'Instructor';
          localStorage.setItem('sds_user', JSON.stringify(parsed));
        } catch {}
      }

      window.dispatchEvent(new Event('sds-auth-updated'));
      toast.success(res.data?.message || 'Dekanlık yetkisi başarıyla devredildi. Hesabınız Öğretim Elemanı rolüne güncellendi.');
      navigate('/', { replace: true });
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Dekanlık yetkisi devredilirken bir hata oluştu.');
    } finally {
      setTransferLoading(false);
    }
  };

  // --- Bölüm Başkanlığı Yetkisini Ata / Devret (Transfer Department Head Role - AdminInstructor) ---
  const handleTransferDepartmentHead = async () => {
    if (!deptHeadTargetUserId) return;
    const targetUser = users.find(u => u.id === Number(deptHeadTargetUserId));
    if (!targetUser) return;

    const targetDepartment = currentRole === 'AdminInstructor'
      ? currentDepartment
      : (deptHeadTargetDept || targetUser.department || 'Bilgisayar Mühendisliği');

    const confirmText = currentRole === 'AdminInstructor'
      ? `DİKKAT: "${targetDepartment}" Bölüm Başkanlığı yetkinizi "${targetUser.title || ''} ${targetUser.fullName}" hocamıza devretmek üzeresiniz.\n\nBu işlem onaylandığı anda hesabınız standart 'Öğretim Üyesi' (Instructor) rolüne düşecek ve üst bardaki 'Bölüm Yönetimi' butonu kaldırılacaktır. Onaylıyor musunuz?`
      : `"${targetDepartment}" Bölüm Başkanlığı görevine "${targetUser.title || ''} ${targetUser.fullName}" hocamızı atamak üzeresiniz. Bölümün önceki başkanı varsa rolü otomatik olarak standart 'Öğretim Üyesi' (Instructor) rolüne düşürülecektir. Onaylıyor musunuz?`;

    const confirmed = await sdsConfirm(confirmText, {
      title: 'Bölüm Başkanı Atama / Devir Onayı',
      confirmLabel: 'Evet, Bölüm Başkanı Ata',
      cancelLabel: 'Vazgeç'
    });
    if (!confirmed) return;

    setDeptHeadLoading(true);
    try {
      const res = await apiClient.post('/api/users/transfer-department-head', {
        targetUserId: Number(deptHeadTargetUserId),
        department: targetDepartment,
        reason: deptHeadReason.trim() || undefined
      });

      if (res.data?.callerDemoted) {
        if (res.data?.updatedToken) {
          localStorage.setItem('sds_token', res.data.updatedToken);
        }
        if (storedUser) {
          try {
            const parsed = JSON.parse(storedUser);
            parsed.role = 'Instructor';
            localStorage.setItem('sds_user', JSON.stringify(parsed));
          } catch {}
        }
        window.dispatchEvent(new Event('sds-auth-updated'));
        toast.success(res.data?.message || 'Bölüm Başkanlığı yetkisi devredildi. Hesabınız Öğretim Elemanı rolüne güncellendi.');
        navigate('/', { replace: true });
        return;
      }

      const msg = res.data?.message || `${targetDepartment} Bölüm Başkanlığı başarıyla güncellendi.`;
      setUserCreatedMessage(msg);
      toast.success(msg);
      setDeptHeadTargetUserId('');
      setDeptHeadReason('');
      await fetchUsers();
      await fetchDepartments();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Bölüm Başkanlığı devredilirken bir hata oluştu.');
    } finally {
      setDeptHeadLoading(false);
    }
  };

  // --- Kullanıcı Aktif / Pasif Durumunu Değiştirme ---
  const handleToggleUserStatus = async (user: UserDto) => {
    if (user.role === 'Admin' || user.isProtected === true) {
      return;
    }
    try {
      setToggleLoadingId(user.id);
      await apiClient.put(`/api/admin/users/${user.id}/toggle-status`);
      toast.success(`${user.fullName} kullanıcısının durumu güncellendi.`);
      await fetchUsers();
    } catch (err) {
      console.error('Kullanıcı durumu güncellenemedi:', err);
      toast.error('Kullanıcı durumu güncellenemedi.');
    } finally {
      setToggleLoadingId(null);
    }
  };

  // --- Kullanıcı Silme (Yalnızca Dekanlık / Admin Yetkisi) ---
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<AdminUser | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const handleDeleteUser = async (userToDelete: AdminUser) => {
    if (userToDelete.role === 'Admin' || userToDelete.isProtected) {
      toast.error('Dekanlık hesabı silinemez.');
      return;
    }

    setDeleteLoading(true);
    try {
      await apiClient.delete(`/api/admin/users/${userToDelete.id}`);
      const msg = `"${userToDelete.fullName}" kullanıcısı başarıyla silindi.`;
      setUserCreatedMessage(msg);
      toast.success(msg);
      setTimeout(() => setUserCreatedMessage(null), 4000);
      setDeleteConfirmUser(null);
      await fetchUsers();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Kullanıcı silinirken bir hata oluştu.');
    } finally {
      setDeleteLoading(false);
    }
  };

  // --- Yeni Öğretim Üyesi Ekleme ---
  // Yönerge: Dekanlık "bölüm başkanı atar"; öğretim elemanı/yardımcı hesaplarını Bölüm Başkanlığı yönetir.
  const effectiveNewUserRole = currentRole === 'Admin' ? 'AdminInstructor' : newUserRole;
  const canManageUser = (u: { role: string; isProtected?: boolean }) => {
    if (u.role === 'Admin' || u.isProtected === true) return false;
    if (currentRole === 'Admin') return u.role === 'AdminInstructor';
    if (currentRole === 'AdminInstructor') return u.role === 'Instructor' || u.role === 'AssistantInstructor';
    return false;
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const prefix = newUserEmail.split('@')[0];
    let tempPass = `${prefix}102*`;

    try {
      const targetDept = currentRole === 'AdminInstructor' ? currentDepartment : newUserDepartment;
      const numericRole = effectiveNewUserRole === 'AdminInstructor'
        ? 3
        : newUserRole === 'AssistantInstructor'
        ? 4
        : 2;

      const res = await apiClient.post('/api/admin/users', {
        email: newUserEmail.trim(),
        fullName: newUserFullName.trim(),
        title: newUserTitle,
        department: targetDept.trim(),
        role: numericRole
      });

      if (res.data?.temporaryPassword || res.data?.generatedPassword) {
        tempPass = res.data.temporaryPassword || res.data.generatedPassword;
      }

      if (res.data?.callerDemoted) {
        if (res.data?.updatedToken) {
          localStorage.setItem('sds_token', res.data.updatedToken);
        }
        if (storedUser) {
          try {
            const parsed = JSON.parse(storedUser);
            parsed.role = 'Instructor';
            localStorage.setItem('sds_user', JSON.stringify(parsed));
          } catch {}
        }
        window.dispatchEvent(new Event('sds-auth-updated'));
        toast.success(`${res.data?.message || 'Yeni Bölüm Başkanı tanımlandı.'} (Geçici Şifre: ${tempPass})`);
        navigate('/', { replace: true });
        return;
      }

      setCreatedUserModal({
        fullName: newUserFullName,
        email: newUserEmail,
        tempPassword: tempPass,
        role: effectiveNewUserRole
      });

      const msg = `Yeni akademisyen başarıyla tanımlandı! İlk giriş geçici şifresi: ${tempPass} (Kullanıcıya kurumsal e-posta bildirimi iletildi)`;
      setUserCreatedMessage(msg);
      toast.success(`${newUserFullName} sisteme başarıyla eklendi.`);

      await fetchUsers();
      await fetchDepartments();

      setNewUserFullName('');
      setNewUserEmail('');
      setNewUserDepartment(currentDepartment || 'Bilgisayar Mühendisliği');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Kullanıcı eklenirken bir hata oluştu.');
    }
  };

  // --- Optik Ayarları Kaydetme (Yalnızca Dekanlık / Admin) ---
  const handleSaveOpticalSettings = async () => {
    if (currentRole !== 'Admin') {
      toast.error('Notlandırma ve optik form ayarlarını yalnızca Dekanlık Yönetimi değiştirebilir.');
      return;
    }
    try {
      const res = await apiClient.put(`/api/optical-settings/${opticalSettingId}`, {
        id: opticalSettingId,
        name: 'Selçuk Standart Optik Form',
        studentNoStart: opticalSettings.studentNoStart,
        studentNoLength: opticalSettings.studentNoEnd - opticalSettings.studentNoStart,
        studentNameStart: opticalSettings.studentNameStart,
        studentNameLength: opticalSettings.studentNameEnd - opticalSettings.studentNameStart,
        bookletTypeStart: opticalSettings.bookletTypeStart,
        bookletTypeLength: opticalSettings.bookletTypeEnd - opticalSettings.bookletTypeStart,
        answersStart: opticalSettings.answersStart,
        answersLength: opticalSettings.answersEnd - opticalSettings.answersStart
      });
      if (res.data && typeof res.data.id === 'number') setOpticalSettingId(res.data.id);
    } catch (err: any) {
      // Kaydedilemeyen ayar "kaydedildi" olarak gösterilmez
      toast.error(err?.response?.data?.message || 'Optik form ayarları kaydedilemedi.');
      return;
    }
    setOpticalSaved(true);
    toast.success('Optik form okuma koordinatları kaydedildi. Sınavlarda kullanılmış bir şablon değiştirildiyse yeni sürüm olarak eklendi; geçmiş sınavlar etkilenmez.');
    setTimeout(() => setOpticalSaved(false), 3000);
  };

  // --- Notlandırma Yönetmeliğini Kaydetme & Sıfırlama (Yalnızca Dekanlık) ---
  const handleAddGradeScaleItem = () => {
    if (currentRole !== 'Admin') return;
    const existingCodes = gradeScales.map(s => s.grade.toUpperCase());
    const suggestedCode = !existingCodes.includes('DD')
      ? 'DD'
      : !existingCodes.includes('FD')
      ? 'FD'
      : `H${gradeScales.length + 1}`;
    const suggestedDesc = suggestedCode === 'DD'
      ? 'Koşullu Geçer'
      : suggestedCode === 'FD'
      ? 'Başarısız'
      : 'Yeni Harf Notu';
    const suggestedCoeff = suggestedCode === 'DD' ? 1.00 : suggestedCode === 'FD' ? 0.50 : 1.00;

    setGradeScales(prev => [
      ...prev,
      {
        grade: suggestedCode,
        min: 40,
        max: 49,
        coefficient: suggestedCoeff,
        description: suggestedDesc
      }
    ]);
  };

  const handleRemoveGradeScaleItem = (indexToRemove: number) => {
    if (currentRole !== 'Admin') return;
    if (gradeScales.length <= 2) {
      toast.error('Sistemde en az 2 harf notu baremi bulunmalıdır.');
      return;
    }
    setGradeScales(prev => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleUpdateGradeScaleField = (
    index: number,
    field: keyof GradeScaleItem,
    value: string | number
  ) => {
    if (currentRole !== 'Admin') return;
    setGradeScales(prev =>
      prev.map((item, idx) =>
        idx === index
          ? {
              ...item,
              [field]: field === 'grade'
                ? String(value).toUpperCase()
                : field === 'description'
                ? String(value)
                : Number(value)
            }
          : item
      )
    );
  };

  const handleResetGradingToDefault = async () => {
    if (currentRole !== 'Admin') return;
    setGradingSaveLoading(true);
    try {
      const res = await apiClient.post('/api/admin/grading-regulation/reset');
      const resetScales = res.data?.scales || DEFAULT_SELCUK_GRADE_SCALES;
      setResitPolicy('Replace');
      setVizeWeight(40);
      setFinalWeight(60);
      setGradeScales([...DEFAULT_SELCUK_GRADE_SCALES]);
      setActiveGradingRegulation(resetScales, 40, 60);
      setGradingSavedMsg('Varsayılan Selçuk Üniversitesi 7\'li harf baremine sıfırlandı!');
      setGradingSaved(true);
      toast.success('Varsayılan Selçuk Üniversitesi 7\'li harf baremine sıfırlandı!');
      setTimeout(() => setGradingSaved(false), 3500);
    } catch {
      setVizeWeight(40);
      setFinalWeight(60);
      setGradeScales([...DEFAULT_SELCUK_GRADE_SCALES]);
      setActiveGradingRegulation([...DEFAULT_SELCUK_GRADE_SCALES], 40, 60);
      setGradingSavedMsg('Varsayılan Selçuk Üniversitesi 7\'li harf baremine sıfırlandı!');
      setGradingSaved(true);
      toast.success('Varsayılan Selçuk Üniversitesi 7\'li harf baremine sıfırlandı!');
      setTimeout(() => setGradingSaved(false), 3500);
    } finally {
      setGradingSaveLoading(false);
    }
  };

  const handleSaveGrading = async () => {
    if (currentRole !== 'Admin') {
      toast.error('Yalnızca Dekanlık notlandırma yönetmeliğini değiştirebilir.');
      return;
    }

    if (!isTotalWeightValid) {
      toast.error('Vize ve Final ağırlıklarının toplamı %100 olmalıdır.');
      return;
    }

    setGradingSaveLoading(true);
    try {
      const rangesPayload: Record<string, number[]> = {};
      gradeScales.forEach((val) => {
        if (val.grade.trim()) {
          rangesPayload[val.grade.trim().toUpperCase()] = [val.min, val.max];
        }
      });

      await apiClient.put('/api/admin/grading-regulation', {
        midtermWeight: vizeWeight,
        finalWeight: finalWeight,
        resitPolicy,
        ranges: rangesPayload,
        scales: gradeScales
      });

      setActiveGradingRegulation(gradeScales, vizeWeight, finalWeight);
      setGradingSavedMsg('Notlandırma yönetmeliği ve harf baremleri tüm fakülte için kaydedildi!');
      setGradingSaved(true);
      toast.success('Notlandırma yönetmeliği ve harf baremleri kaydedildi!');
      setTimeout(() => setGradingSaved(false), 3500);
    } catch (err: any) {
      setActiveGradingRegulation(gradeScales, vizeWeight, finalWeight);
      toast.error(err.response?.data?.message || 'Notlandırma yönetmeliği kaydedilirken bir hata oluştu.');
    } finally {
      setGradingSaveLoading(false);
    }
  };

  const isTotalWeightValid = (vizeWeight + finalWeight) === 100;

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col font-sans transition-colors">
      <Header />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        
        {/* Üst Navigasyon & Başlık */}
        <div className="mb-6 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors no-underline"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ana Panele Dön</span>
          </Link>

          <span className="text-xs font-semibold bg-amber-50 dark:bg-brand-yellow/10 text-amber-800 dark:text-brand-yellow px-3 py-1.5 rounded-full ring-1 ring-amber-200 dark:ring-brand-yellow/25 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            <span>{currentRole === 'Admin' ? 'Dekanlık Yönetimi' : `Bölüm Başkanlığı · ${currentDepartment}`}</span>
          </span>
        </div>

        <div className="mb-8">
          <h1 className="text-[28px] font-bold tracking-tight text-gray-900 dark:text-white m-0">
            {currentRole === 'Admin' ? 'Dekanlık Yönetim Paneli' : `${currentDepartment} Bölüm Başkanlığı Paneli`}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1.5 max-w-3xl">
            {currentRole === 'Admin'
              ? 'Akademik dönemler, bölümler ve bölüm başkanı atamaları, notlandırma yönetmeliği, optik form şablonu ve fakülte geneli izleme.'
              : 'Bölüm öğretim üyeleri yönetimi ve şifre sıfırlama onayları.'}
          </p>
        </div>

        {/* İki Bölmeli Ana Düzen: Sol Dikey Menü, Sağ İçerik Alanı */}
        <div className="flex flex-col md:flex-row gap-6">
          
          {/* Sol Dikey Menü Sekmeleri */}
          <aside className="w-full md:w-64 flex-shrink-0">
            <div className="md:sticky md:top-24 bg-white dark:bg-gray-900 rounded-2xl p-2 shadow-sm ring-1 ring-gray-200 dark:ring-white/10 space-y-0.5">
              <p className="px-3 pt-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 m-0">Yönetim</p>
              <button
                id="admin-tour-step-password"
                onClick={() => {
                  setActiveTab('password');
                  setTimeout(() => triggerContextualTour('admin_password'), 350);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                  activeTab === 'password'
                    ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                    : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                }`}
              >
                <Bell className="w-4 h-4 flex-shrink-0" />
                <span className="flex-1">Şifre Sıfırlama Talepleri</span>
                {resetRequests.filter(r => r.status === 'Pending').length > 0 && (
                  <span className="min-w-[20px] text-center bg-brand-yellow text-brand-dark text-[11px] font-bold px-1.5 py-0.5 rounded-full">
                    {resetRequests.filter(r => r.status === 'Pending').length}
                  </span>
                )}
              </button>

              <button
                id="admin-tour-step-2"
                onClick={() => {
                  setActiveTab('users');
                  fetchUsers();
                  setTimeout(() => triggerContextualTour('admin_users'), 350);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                  activeTab === 'users'
                    ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                    : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                }`}
              >
                <Users className="w-4 h-4 flex-shrink-0" />
                <span>Kullanıcı İşlemleri</span>
              </button>

              {/* KURAL 1: Bölüm Yönetimi Sekmesi (Sadece Dekanlık - Admin) */}
              {currentRole === 'Admin' && (
                <button
                  id="admin-tour-step-3"
                  onClick={() => {
                    setActiveTab('departments');
                    setTimeout(() => triggerContextualTour('admin_departments'), 350);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                    activeTab === 'departments'
                      ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                      : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                  }`}
                >
                  <Building2 className="w-4 h-4 flex-shrink-0" />
                  <span>Bölüm Yönetimi</span>
                </button>
              )}

              {/* Bologna & Ders/Kazanım Senkronizasyonu (Bölüm Başkanlığı & Dekanlık) */}
              {currentRole === 'AdminInstructor' && (
                <button
                  id="admin-tour-step-4"
                  onClick={() => {
                    setActiveTab('bologna');
                    fetchBolognaCourses();
                    setTimeout(() => triggerContextualTour('admin_bologna'), 350);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                    activeTab === 'bologna'
                      ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                      : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                  }`}
                >
                  <BookOpen className="w-4 h-4 flex-shrink-0" />
                  <span>Bologna'dan Dersleri Getir</span>
                </button>
              )}

              {/* Akademik Dönem, Arşiv & Değerlendirme İzleme (Dekanlık ve Bölüm Başkanı) */}
              <button
                id="admin-tour-step-governance"
                onClick={() => {
                  setActiveTab('governance');
                  fetchGovernanceOverview();
                  setTimeout(() => triggerContextualTour('admin_governance'), 450);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                  activeTab === 'governance'
                    ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                    : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                }`}
              >
                <ShieldCheck className="w-4 h-4 flex-shrink-0" />
                <span>Dönem & Raporlar</span>
              </button>

              {/* Küresel Ayarlar: Notlandırma Yönetmeliği & Optik Form Ayarları (Bölüm Başkanında Salt Okunur / Dekanlıkta Düzenlenebilir) */}
              <button
                id="admin-tour-step-5"
                onClick={() => {
                  setActiveTab('grading');
                  setTimeout(() => triggerContextualTour('admin_grading'), 350);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                  activeTab === 'grading'
                    ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                    : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 flex-shrink-0" />
                <span className="flex-1">Notlandırma Yönetmeliği</span>
                {currentRole !== 'Admin' && <Lock className="w-3.5 h-3.5 text-gray-400" />}
              </button>

              <button
                id="admin-tour-step-6"
                onClick={() => {
                  setActiveTab('optical');
                  setTimeout(() => triggerContextualTour('admin_optical'), 350);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-colors text-left cursor-pointer ${
                  activeTab === 'optical'
                    ? 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200 dark:bg-brand-yellow/10 dark:text-brand-yellow dark:ring-brand-yellow/20'
                    : 'font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-white/5 dark:hover:text-gray-100'
                }`}
              >
                <Settings className="w-4 h-4 flex-shrink-0" />
                <span className="flex-1">Optik Form Ayarları</span>
                {currentRole !== 'Admin' && <Lock className="w-3.5 h-3.5 text-gray-400" />}
              </button>
            </div>
          </aside>

          {/* Sağ İçerik Alanı */}
          <div id="admin-tour-active-panel" data-tour-context={`admin_${activeTab}`} className="flex-1">
            
            {/* ======================================================== */}
            {/* 1. SEKME: ŞİFRE SIFIRLAMA TALEPLERİ                       */}
            {/* ======================================================== */}
            {activeTab === 'password' && (
              <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 mb-6 gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-brand-dark dark:text-white m-0">Öğretim Üyesi Şifre Sıfırlama Talepleri</h2>
                    <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">
                      Giriş ekranında "Şifremi Unuttum" talebi oluşturan eğitmenlerin onay bekleyen talepleri.
                    </p>
                  </div>

                  {/* Alt Sekmeler: Bekleyenler, Onaylananlar, Reddedilenler */}
                  <div id="admin-password-subtabs" className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-xl text-xs font-bold border border-transparent dark:border-gray-700">
                    {(['Pending', 'Approved', 'Rejected'] as const).map(tab => (
                      <button
                        key={tab}
                        onClick={() => setResetSubTab(tab)}
                        className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                          resetSubTab === tab 
                            ? 'bg-white dark:bg-gray-700 text-brand-dark dark:text-white shadow-sm' 
                            : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        {tab === 'Pending' ? 'Bekleyenler' : tab === 'Approved' ? 'Onaylananlar' : 'Reddedilenler'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Yetki Filtresi Bilgi Kutusu */}
                {currentRole === 'AdminInstructor' ? (
                  <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 flex items-start space-x-3">
                    <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Bölüm Başkanlığı Onay Yetkisi:</span>
                      <p className="mt-0.5 text-amber-900 dark:text-amber-300">
                        Güvenlik ve yetki izolasyonu gereği yalnızca kendi bölümünüzdeki ({currentDepartment}) öğretim elemanlarının "Şifremi Unuttum" talepleri listelenmektedir. Onayladığınızda hocaya geçici şifre verilir ve e-posta ile iletilir.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mb-6 p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 text-xs text-blue-950 dark:text-blue-200 flex items-start space-x-3">
                    <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Dekanlık Onay Yetkisi:</span>
                      <p className="mt-0.5 text-blue-900 dark:text-blue-300">
                        Fakülte genelindeki tüm bölümlerin öğretim elemanı şifre taleplerini inceleme ve onaylama yetkiniz bulunmaktadır. Onaylanan talepler için geçici şifre üretilir ve kurumsal bildirim e-postası gönderilir.
                      </p>
                    </div>
                  </div>
                )}

                {lastApprovedInfo && (
                  <div className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between">
                    <div className="flex items-center space-x-3 flex-wrap gap-2">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                      <span>
                        <strong>{lastApprovedInfo.name}</strong> için {lastApprovedInfo.pass}
                      </span>
                      {lastApprovedInfo.tempPassword && (
                        <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-gray-800 border border-emerald-300 dark:border-emerald-700 font-mono font-bold text-emerald-800 dark:text-emerald-300">
                          Geçici Şifre: {lastApprovedInfo.tempPassword}
                        </span>
                      )}
                    </div>
                    <button onClick={() => setLastApprovedInfo(null)} className="text-emerald-700 dark:text-emerald-400 hover:text-emerald-900 cursor-pointer">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Talep Listesi Tablosu */}
                <div id="admin-password-table-card" className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden bg-white dark:bg-gray-900">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 dark:bg-gray-800/70 border-b border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-200 font-bold">
                      <tr>
                        <th className="px-4 py-3">Adı Soyadı</th>
                        <th className="px-4 py-3">Kurumsal E-posta</th>
                        <th className="px-4 py-3">Bölüm</th>
                        <th className="px-4 py-3">Talep Tarihi</th>
                        <th className="px-4 py-3 text-center">Durum</th>
                        <th className="px-4 py-3 text-right">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {resetRequests.filter(r => r.status === resetSubTab).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center py-8 text-gray-500 dark:text-gray-400">
                            Bu kategoride herhangi bir talep bulunmamaktadır.
                          </td>
                        </tr>
                      ) : (
                        resetRequests.filter(r => r.status === resetSubTab).map(req => (
                          <tr key={req.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                            <td className="px-4 py-3 font-bold text-brand-dark dark:text-white">
                              <div>{req.fullName}</div>
                              {req.title && <div className="text-[11px] text-gray-500 font-normal">{req.title}</div>}
                            </td>
                            <td className="px-4 py-3 text-gray-600 dark:text-gray-300 font-mono text-xs">{req.email}</td>
                            <td className="px-4 py-3 text-gray-500 dark:text-gray-300">{req.department}</td>
                            <td className="px-4 py-3 text-gray-500 dark:text-gray-400 text-xs whitespace-nowrap">
                              {req.createdAt 
                                ? new Date(req.createdAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                                : (req.requestedAt 
                                    ? new Date(req.requestedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) 
                                    : '-')}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {req.status === 'Pending' && <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold text-[11px]">Onay Bekliyor</span>}
                              {req.status === 'Approved' && <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold text-[11px]">Onaylandı</span>}
                              {req.status === 'Rejected' && <span className="px-2 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-300 font-bold text-[11px]">Reddedildi</span>}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {req.status === 'Pending' ? (
                                <div className="flex items-center justify-end space-x-1.5">
                                  <button
                                    onClick={() => handleApproveReset(req)}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center space-x-1 shadow-sm transition-all cursor-pointer"
                                    title="Talebi onayla ve geçici şifre ata"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Onayla & Geçici Şifre Ver</span>
                                  </button>
                                  <button
                                    onClick={() => handleRejectReset(req.id)}
                                    className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-gray-700 dark:text-gray-300 hover:text-red-600 dark:hover:text-red-400 font-bold flex items-center space-x-1 transition-all cursor-pointer"
                                    title="Talebi reddet"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    <span>Reddet</span>
                                  </button>
                                </div>
                              ) : req.status === 'Approved' ? (
                                <span className="text-emerald-600 dark:text-emerald-400 font-medium text-xs flex items-center justify-end space-x-1">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Onaylandı (Aktif)</span>
                                </span>
                              ) : (
                                <span className="text-red-500 dark:text-red-400 font-medium text-xs flex items-center justify-end space-x-1">
                                  <X className="w-3.5 h-3.5" />
                                  <span>Reddedildi</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 2. SEKME: KULLANICI İŞLEMLERİ                             */}
            {/* ======================================================== */}
            {activeTab === 'users' && (
              <div className="space-y-6">
                {/* Dekanlık Yetkisini Devret (Transfer Admin Role - Yalnızca Dekan / Admin) */}
                {currentRole === 'Admin' && (
                  <div
                    id="dean-transfer-card"
                    className="bg-gradient-to-br from-amber-50 via-white to-amber-50/40 dark:from-amber-950/30 dark:via-gray-900 dark:to-amber-950/20 rounded-3xl p-6 sm:p-7 shadow-sm border-2 border-brand-yellow/70 dark:border-amber-700/70"
                  >
                    <div className="flex items-start space-x-3.5 mb-4">
                      <div className="p-3 rounded-2xl bg-brand-yellow text-brand-dark shadow-sm flex-shrink-0">
                        <ShieldCheck className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="flex items-center space-x-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-200/80 dark:bg-amber-900 text-amber-950 dark:text-amber-200 text-[11px] font-bold uppercase">
                            Dekanlık Görev Devri
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-brand-dark dark:text-white m-0 mt-1">
                          Dekanlık Yetkisini Başka Bir Öğretim Üyesine Devret
                        </h3>
                        <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 m-0 leading-relaxed">
                          Sistemde ayrı bir yönetici (admin) hesabı yoktur; dekanlık yetkisi görevdeki dekanın kendi akademik hesabındadır. Görev değişiminde yeni dekanı aşağıdan seçerek yetkiyi devredin. Devir anında hesabınız <strong>Öğretim Elemanı</strong> rolüne geçer ve bu panele erişiminiz sona erer.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                          Yeni dekan
                        </label>
                        <select
                          value={transferTargetUserId}
                          onChange={(e) => setTransferTargetUserId(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-gray-100 focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        >
                          <option value="">Öğretim elemanı seçin</option>
                          {users
                            .filter(u => u.isActive && u.role !== 'Admin' && u.id !== currentUserId)
                            .map(u => (
                              <option key={u.id} value={u.id}>
                                {u.title} {u.fullName} ({u.department} - {u.email})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                          Devir gerekçesi
                        </label>
                        <input
                          type="text"
                          value={transferReason}
                          onChange={(e) => setTransferReason(e.target.value)}
                          placeholder="Örn: Yeni dönem Teknoloji Fakültesi Dekanlığı görev devri"
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] text-brand-dark dark:text-gray-100 focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        />
                      </div>

                      <div>
                        <button
                          id="dean-transfer-btn"
                          type="button"
                          disabled={!transferTargetUserId || transferLoading}
                          onClick={handleTransferDeanRole}
                          className="w-full px-5 py-2.5 rounded-xl bg-brand-dark hover:bg-gray-800 dark:bg-brand-yellow dark:hover:bg-brand-yellowHover text-brand-yellow dark:text-brand-dark font-bold text-xs shadow-md disabled:opacity-50 cursor-pointer transition-all flex items-center justify-center space-x-2"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>{transferLoading ? 'Yetki Devrediliyor...' : 'Dekanlık Yetkisini Devret'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Bölüm Başkanlığı Yetkisini Ata / Değiştir (Yönerge Kuralı: Yalnızca Dekan - Admin) */}
                {currentRole === 'Admin' && (
                  <div id="dept-head-transfer-card" className="bg-gradient-to-br from-indigo-50/70 via-white to-indigo-50/30 dark:from-indigo-950/30 dark:via-gray-900 dark:to-indigo-950/20 rounded-3xl p-6 sm:p-7 shadow-sm border-2 border-indigo-300 dark:border-indigo-800/80">
                    <div className="flex items-start space-x-3.5 mb-4">
                      <div className="p-3 rounded-2xl bg-indigo-600 text-white shadow-sm flex-shrink-0">
                        <UserCheck className="w-6 h-6" />
                      </div>
                      <div>
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900 text-indigo-900 dark:text-indigo-200 text-[11px] font-bold uppercase">
                          Bölüm Başkanı Ataması
                        </span>
                        <h3 className="text-base font-bold text-brand-dark dark:text-white m-0 mt-1">
                          Bölüm Başkanı Ata veya Değiştir
                        </h3>
                        <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 m-0 leading-relaxed">
                          Her bölümün yalnızca <strong>bir</strong> bölüm başkanı olabilir. Yeni başkan atandığında önceki başkan otomatik olarak <strong>Öğretim Elemanı</strong> rolüne geçer ve Bölüm Yönetimi erişimi kaldırılır.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                          Bölüm
                        </label>
                        <select
                          value={deptHeadTargetDept}
                          onChange={(e) => {
                            setDeptHeadTargetDept(e.target.value);
                            setDeptHeadTargetUserId('');
                          }}
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-gray-100 focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        >
                          {departments.map(d => (
                            <option key={d.id} value={d.name}>{d.name}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                          Yeni bölüm başkanı
                        </label>
                        <select
                          value={deptHeadTargetUserId}
                          onChange={(e) => setDeptHeadTargetUserId(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-gray-100 focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        >
                          <option value="">Öğretim elemanı seçin</option>
                          {users
                            .filter(u =>
                              u.isActive &&
                              u.role !== 'Admin' &&
                              u.id !== currentUserId &&
                              (!deptHeadTargetDept || u.department === deptHeadTargetDept)
                            )
                            .map(u => (
                              <option key={u.id} value={u.id}>
                                {u.title} {u.fullName} ({u.role === 'AdminInstructor' ? 'Mevcut Bölüm Başkanı' : 'Öğretim Üyesi'} - {u.email})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <button
                          type="button"
                          disabled={!deptHeadTargetUserId || deptHeadLoading}
                          onClick={handleTransferDepartmentHead}
                          className="w-full px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md disabled:opacity-50 cursor-pointer transition-all flex items-center justify-center space-x-2"
                        >
                          <UserCheck className="w-4 h-4" />
                          <span>{deptHeadLoading ? 'İşleniyor...' : 'Bölüm Başkanı Olarak Ata'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div id="admin-create-user-card" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <h2 className="text-lg font-bold text-brand-dark dark:text-white mb-1">Yeni Öğretim Üyesi Tanımla</h2>
                  <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">
                    Sisteme erişebilecek yeni akademisyen veya bölüm başkanı kaydı oluşturunuz.
                  </p>

                  {createdUserModal && (
                    <div className="mb-6 p-5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border-2 border-brand-yellow dark:border-amber-600 text-brand-dark dark:text-gray-100 shadow-md">
                      <div className="flex items-start justify-between">
                        <div className="flex items-start space-x-3.5">
                          <div className="p-2.5 rounded-xl bg-brand-yellow text-brand-dark shadow-sm mt-0.5">
                            <KeyRound className="w-5 h-5" />
                          </div>
                          <div>
                            <h4 className="text-sm font-bold m-0 flex items-center space-x-2">
                              <span>Yeni Akademisyen Tanımlandı & Geçici Şifre Üretildi</span>
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                                E-posta Bildirimi Gönderildi
                              </span>
                            </h4>
                            <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 m-0">
                              <span className="font-bold">{createdUserModal.fullName}</span> ({createdUserModal.email})
                            </p>
                            <div className="mt-3 flex items-center space-x-3 bg-white dark:bg-gray-800 p-2.5 rounded-xl border border-amber-200 dark:border-amber-900 w-fit">
                              <span className="text-xs font-bold text-gray-600 dark:text-gray-300">İlk Giriş Geçici Şifresi:</span>
                              <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400 select-all tracking-wider px-2 py-0.5 bg-amber-50 dark:bg-gray-700 rounded-lg">
                                {createdUserModal.tempPassword}
                              </span>
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => setCreatedUserModal(null)}
                          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1"
                          title="Kapat"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {userCreatedMessage && !createdUserModal && (
                    <div className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-center justify-between">
                      <span>{userCreatedMessage}</span>
                      <button onClick={() => setUserCreatedMessage(null)} className="text-emerald-700 dark:text-emerald-400">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleCreateUser} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Adı Soyadı</label>
                        <input
                          type="text"
                          required
                          value={newUserFullName}
                          onChange={(e) => setNewUserFullName(e.target.value)}
                          placeholder="Örn: Ayşe Yılmaz"
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Kurumsal E-posta</label>
                        <input
                          type="email"
                          required
                          value={newUserEmail}
                          onChange={(e) => setNewUserEmail(e.target.value)}
                          placeholder="ayse.yilmaz@selcuk.edu.tr"
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Unvan</label>
                        <select
                          value={newUserTitle}
                          onChange={(e) => setNewUserTitle(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none font-medium focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        >
                          <option value="Prof. Dr.">Prof. Dr.</option>
                          <option value="Doç. Dr.">Doç. Dr.</option>
                          <option value="Dr. Öğr. Üyesi">Dr. Öğr. Üyesi</option>
                          <option value="Öğr. Gör.">Öğr. Gör.</option>
                          <option value="Arş. Gör.">Arş. Gör.</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">
                          Bölüm / Program {currentRole === 'AdminInstructor' ? (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-bold">(Bölüm Başkanı için Sabit)</span>
                          ) : (
                            <span className="text-[11px] text-gray-400 font-normal">(Dekanlık Bölüm Seçimi)</span>
                          )}
                        </label>
                        {currentRole === 'Admin' && departments.length > 0 ? (
                          <select
                            value={newUserDepartment}
                            onChange={(e) => setNewUserDepartment(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none font-medium focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                          >
                            {departments.map(d => (
                              <option key={d.id} value={d.name}>{d.name} ({d.code})</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={currentRole === 'AdminInstructor' ? currentDepartment : newUserDepartment}
                            onChange={(e) => setNewUserDepartment(e.target.value)}
                            disabled={currentRole === 'AdminInstructor'}
                            placeholder={currentDepartment || 'Örn: Bilgisayar Mühendisliği'}
                            className={`w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 text-xs focus:border-brand-yellow outline-none ${
                              currentRole === 'AdminInstructor'
                                ? 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 cursor-not-allowed select-none'
                                : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100'
                            }`}
                          />
                        )}
                      </div>

                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">
                          Sistem Rolü{' '}
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                            {currentRole === 'Admin'
                              ? '(Yönerge: Dekanlık bölüm başkanı atar; öğretim elemanlarını bölüm başkanı ekler)'
                              : '(Bölüm Başkanı yalnızca Öğretim Elemanı ve Yardımcı ekleyebilir)'}
                          </span>
                        </label>
                        <select
                          value={effectiveNewUserRole}
                          onChange={(e) => setNewUserRole(e.target.value)}
                          disabled={currentRole === 'Admin'}
                          className="disabled:opacity-80 disabled:cursor-not-allowed w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none font-medium focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                        >
                          {currentRole === 'Admin' ? (
                            <option value="AdminInstructor">Bölüm Başkanı (bölümün önceki başkanı öğretim elemanı olur)</option>
                          ) : (
                            <>
                              <option value="Instructor">Öğretim Elemanı</option>
                              <option value="AssistantInstructor">Yardımcı Öğretim Elemanı</option>
                            </>
                          )}
                        </select>
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="submit"
                        className="px-5 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Kullanıcıyı Kaydet</span>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Mevcut Kullanıcı Listesi */}
                <div id="admin-users-list-card" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <h3 className="text-base font-bold text-brand-dark dark:text-white mb-4">Mevcut Kullanıcılar ({users.length})</h3>

                  <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden bg-white dark:bg-gray-900">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 dark:bg-gray-800/70 border-b border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-200 font-bold">
                        <tr>
                          <th className="px-4 py-3">Adı Soyadı & Unvan</th>
                          <th className="px-4 py-3">E-posta</th>
                          <th className="px-4 py-3">Bölüm</th>
                          <th className="px-4 py-3">Rol</th>
                          <th className="px-4 py-3 text-center">Durum & İşlem</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {users.map(u => (
                          <tr key={u.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                            <td className="px-4 py-3 font-bold text-brand-dark dark:text-white">
                              {u.title} {u.fullName}
                            </td>
                            <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{u.email}</td>
                            <td className="px-4 py-3 text-gray-500 dark:text-gray-300">{u.department}</td>
                            <td className="px-4 py-3">
                              <span className="whitespace-nowrap px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 font-medium text-xs">
                                {roleLabel(u.role)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {(() => {
                                const isUserProtected = !canManageUser(u);
                                return (
                                  <div className="flex items-center justify-center space-x-2">
                                    <button
                                      type="button"
                                      onClick={() => !isUserProtected && handleToggleUserStatus(u)}
                                      disabled={isUserProtected || toggleLoadingId === u.id}
                                      className={`inline-flex items-center space-x-2 px-3 py-1 rounded-full border transition-all select-none ${
                                        isUserProtected
                                          ? 'opacity-60 cursor-not-allowed bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-700'
                                          : (u.isActive
                                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100 cursor-pointer'
                                              : 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 hover:bg-red-100 cursor-pointer')
                                      }`}
                                    >
                                      <span className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors duration-200 ease-in-out ${
                                        u.isActive ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-700'
                                      }`}>
                                        <span className={`bg-white w-3.5 h-3.5 rounded-full shadow-md transform transition-transform duration-200 ease-in-out ${
                                          u.isActive ? 'translate-x-3.5' : 'translate-x-0'
                                        }`} />
                                      </span>
                                      <span className={`text-xs font-bold ${
                                        isUserProtected
                                          ? 'text-gray-600 dark:text-gray-300'
                                          : (u.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400')
                                      }`}>
                                        {toggleLoadingId === u.id ? 'İşleniyor...' : (u.isActive ? 'Aktif' : 'Pasif')}
                                      </span>
                                    </button>

                                    {isUserProtected && (
                                      <span title={u.role === 'Admin' || u.isProtected ? 'Dekanlık hesabı durum değişikliğine ve silmeye kapalıdır' : (currentRole === 'Admin' ? 'Bu hesabı bölüm başkanı yönetir (yönerge)' : 'Bu hesap üzerinde yetkiniz yok')} className="inline-flex items-center text-amber-500">
                                        <Lock className="w-3.5 h-3.5" />
                                      </span>
                                    )}

                                    {(currentRole === 'Admin' || currentRole === 'AdminInstructor') && (
                                      <button
                                        type="button"
                                        onClick={() => !isUserProtected && setDeleteConfirmUser(u)}
                                        disabled={isUserProtected}
                                        className={`p-1.5 rounded-xl border transition-all ${
                                          isUserProtected
                                            ? 'opacity-30 cursor-not-allowed bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700'
                                            : 'hover:bg-red-50 dark:hover:bg-red-950/40 border-gray-200 dark:border-gray-700 hover:border-red-300 cursor-pointer shadow-sm text-red-500'
                                        }`}
                                      >
                                        <Trash2 className="w-4 h-4 text-red-500" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 3. SEKME: BÖLÜM YÖNETİMİ (YALNIZCA DEKANLIK - ADMIN)     */}
            {/* ======================================================== */}
            {activeTab === 'departments' && currentRole === 'Admin' && (
              <div className="space-y-6">
                <div id="admin-dept-create-card" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <h2 className="text-lg font-bold text-brand-dark dark:text-white m-0">Yeni Bölüm / Program Açılışı</h2>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">
                        Fakülte bünyesinde yeni bir bölüm veya akademik program tanımlayınız (Yalnızca Dekanlık Yetkisi).
                      </p>
                    </div>
                    <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold text-xs border border-emerald-300 dark:border-emerald-800">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Yalnızca Dekanlık</span>
                    </span>
                  </div>

                  {deptMessage && (
                    <div className="my-4 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-center justify-between">
                      <span className="flex items-center space-x-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>{deptMessage}</span>
                      </span>
                      <button onClick={() => setDeptMessage(null)} className="text-emerald-700">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Hızlı Bölüm Şablonları */}
                  <div className="my-4 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-gray-500 dark:text-gray-400">Hızlı Seçim:</span>
                    {TECHNOLOGY_FACULTY_DEPARTMENTS.map(preset => (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() => {
                          setNewDeptCode(preset.code);
                          setNewDeptName(preset.name);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-gray-700 dark:text-gray-300 font-semibold border border-gray-200 dark:border-gray-700 cursor-pointer transition-colors"
                      >
                        + {preset.name}
                      </button>
                    ))}
                  </div>

                  <form onSubmit={handleCreateDepartment} className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs mt-4">
                    <div>
                      <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Bölüm Kodu</label>
                      <input
                        type="text"
                        required
                        value={newDeptCode}
                        onChange={(e) => setNewDeptCode(e.target.value.toUpperCase())}
                        placeholder="Örn: EEM, END, BLM"
                        className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none font-medium focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Bölüm / Program Adı</label>
                      <input
                        type="text"
                        required
                        value={newDeptName}
                        onChange={(e) => setNewDeptName(e.target.value)}
                        placeholder="Örn: Elektrik-Elektronik Mühendisliği"
                        className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Bağlı Fakülte</label>
                      <input
                        type="text"
                        required
                        value={newDeptFaculty}
                        onChange={(e) => setNewDeptFaculty(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                      />
                    </div>

                    <div className="sm:col-span-3 flex justify-end pt-2">
                      <button
                        type="submit"
                        disabled={deptLoading}
                        className="px-5 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>{deptLoading ? 'Açılıyor...' : 'Yeni Bölümü Aç ve Kaydet'}</span>
                      </button>
                    </div>
                  </form>
                </div>

                {/* Mevcut Bölümler Listesi */}
                <div id="admin-dept-list-card" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <h3 className="text-base font-bold text-brand-dark dark:text-white mb-4">
                    Fakültedeki Mevcut Bölümler ({departments.length})
                  </h3>

                  <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 dark:bg-gray-800/70 border-b border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-200 font-bold">
                        <tr>
                          <th className="px-4 py-3">Kod</th>
                          <th className="px-4 py-3">Bölüm / Program Adı</th>
                          <th className="px-4 py-3">Fakülte</th>
                          <th className="px-4 py-3">Bölüm Başkanı</th>
                          <th className="px-4 py-3 text-center">Akademisyen / Ders</th>
                          <th className="px-4 py-3 text-right">İşlem</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {departments.map(dept => (
                          <tr key={dept.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                            <td className="px-4 py-3">
                              <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-bold text-xs">
                                {dept.code}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-bold text-brand-dark dark:text-white">{dept.name}</td>
                            <td className="px-4 py-3 text-gray-500 dark:text-gray-400">{dept.faculty}</td>
                            <td className="px-4 py-3 text-gray-700 dark:text-gray-300 font-semibold">{dept.departmentChair || 'Atanmadı'}</td>
                            <td className="px-4 py-3 text-center">
                              <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-bold text-xs">
                                {dept.instructorCount ?? 0} Hoca • {dept.courseCount ?? 0} Ders
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleDeleteDepartment(dept)}
                                className="p-1.5 rounded-xl border border-gray-200 dark:border-gray-700 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500 cursor-pointer"
                                title="Bölümü Kaldır"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 4. SEKME: BOLOGNA & DERS/KAZANIM SENKRONİZASYONU         */}
            {/* ======================================================== */}
            {activeTab === 'bologna' && currentRole === 'AdminInstructor' && (
              <div className="space-y-6">
                <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-gray-100 dark:border-gray-800">
                    <div>
                      <div className="flex items-center space-x-2 mb-1">
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 text-[11px] font-bold uppercase">
                          Bologna Bilgi Paketi · Bölüm Başkanlığı
                        </span>
                        <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                          • {currentDepartment}
                        </span>
                      </div>
                      <h2 className="text-lg font-bold text-brand-dark dark:text-white m-0">
                        Bologna'dan dersleri getir ve öğretim elemanı ata
                      </h2>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">
                        Dersler ve öğrenme çıktıları Bologna Bilgi Paketinden aktarılır; kod, ad, yarıyıl ve AKTS bilgilerini <strong>eski / yeni karşılaştırmasıyla</strong> kontrol edip onaylarsınız. Ardından derslere sorumlu ve yardımcı öğretim elemanı atarsınız (Yönerge 2).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        id="bologna-tour-dept-select"
                        className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 text-xs font-bold text-amber-900 dark:text-amber-300"
                      >
                        {currentDepartment}
                      </span>

                      <button
                        id="bologna-tour-sync-btn"
                        type="button"
                        disabled={bolognaSyncLoading}
                        onClick={handleSyncBologna}
                        className="px-5 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-2 cursor-pointer transition-all disabled:opacity-50"
                      >
                        <RefreshCw className={`w-4 h-4 ${bolognaSyncLoading ? 'animate-spin' : ''}`} />
                        <span>{bolognaSyncLoading ? `Çekiliyor${bolognaProgress ? ` (${bolognaProgress})` : '…'}` : "Bologna'dan Dersleri Getir"}</span>
                      </button>
                    </div>
                  </div>

                  {bolognaRunSummary && bolognaRunSummary.rows.length > 0 && (
                    <div id="bologna-tour-summary" className="mt-5 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto">
                      <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-800/70 text-xs font-bold text-brand-dark dark:text-white border-b border-gray-200 dark:border-gray-800">
                        {bolognaRunSummary.mode === 'preview' ? 'Bologna Çekme / Karşılaştırma Özeti (bölüm bazında)' : 'Uygulama Özeti (bölüm bazında)'}
                      </div>
                      <table className="w-full text-xs text-left">
                        <thead className="bg-gray-50/60 dark:bg-gray-800/40 font-bold text-gray-600 dark:text-gray-300">
                          <tr>
                            <th className="px-3 py-2">Bölüm</th>
                            <th className="px-3 py-2">Durum</th>
                            <th className="px-3 py-2 text-right">Çekilen Ders</th>
                            {bolognaRunSummary.mode === 'preview' ? (
                              <>
                                <th className="px-3 py-2 text-right">Yeni</th>
                                <th className="px-3 py-2 text-right">Güncellenecek</th>
                                <th className="px-3 py-2 text-right">Değişmeyen</th>
                                <th className="px-3 py-2 text-right">ÖÇ</th>
                              </>
                            ) : (
                              <>
                                <th className="px-3 py-2 text-right">Eklenen Ders</th>
                                <th className="px-3 py-2 text-right">Güncellenen Ders</th>
                                <th className="px-3 py-2 text-right">Eklenen/Güncellenen ÖÇ</th>
                                <th className="px-3 py-2 text-right">Hatalı</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                          {bolognaRunSummary.rows.map(row => (
                            <tr key={row.department} className={row.success ? '' : 'bg-red-50/60 dark:bg-red-950/20'}>
                              <td className="px-3 py-2 font-bold">{row.department}</td>
                              <td className="px-3 py-2">
                                {row.success
                                  ? <span className="text-emerald-700 dark:text-emerald-400 font-bold">Başarılı</span>
                                  : <span className="text-red-700 dark:text-red-400 font-bold" title={row.message}>Hata: {row.message}</span>}
                              </td>
                              <td className="px-3 py-2 text-right">{row.foundCoursesCount}</td>
                              {bolognaRunSummary.mode === 'preview' ? (
                                <>
                                  <td className="px-3 py-2 text-right">{row.newCoursesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.modifiedCoursesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.unchangedCoursesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.outcomesCount ?? 0}</td>
                                </>
                              ) : (
                                <>
                                  <td className="px-3 py-2 text-right">{row.addedCoursesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.updatedCoursesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.syncedOutcomesCount ?? 0}</td>
                                  <td className="px-3 py-2 text-right">{row.failedCount ?? 0}</td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {bolognaMessage && (
                    <div role={bolognaMessageIsError ? 'alert' : 'status'} className={`mt-5 p-4 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${bolognaMessageIsError ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200' : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'}`}>
                      <div className="flex items-center space-x-2">
                        {bolognaMessageIsError
                          ? <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
                          : <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />}
                        <span>{bolognaMessage}</span>
                      </div>
                      <button onClick={() => { setBolognaMessage(null); setBolognaMessageIsError(false); }} aria-label="Mesajı kapat" className={`${bolognaMessageIsError ? 'text-red-700' : 'text-emerald-700'} cursor-pointer`}>
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Gizlilik ve Yetki İzolasyonu Notu */}
                  <div className="mt-5 p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 text-xs text-blue-900 dark:text-blue-200 flex items-center space-x-2.5">
                    <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                    <span>
                      <strong>Yönerge Kuralı (Sürümleme & İzolasyon):</strong> Bologna'dan çekilen güncellemeler önce <em>Eski Bilgi vs. Yeni Bilgi</em> tablosunda onayınıza sunulur. Onaylanan değişiklikler yeni sürüm olarak uygulanır ve geçmiş dönemlerde arşivlenmiş sınavları kesinlikle bozmaz.
                    </span>
                  </div>

                  {/* Bölüm Dersleri ve Kazanım Listesi (Joyride Hedefi) */}
                  <div id="bologna-tour-course-list" className="mt-6 space-y-4">
                    {bolognaCourses.length === 0 ? (
                      <div className="text-center py-10 border border-dashed border-gray-300 dark:border-gray-800 rounded-2xl">
                        <BookOpen className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                        <p className="text-xs font-bold text-gray-600 dark:text-gray-300">
                          Henüz bölüm katalogunda senkronize edilmiş ders bulunmuyor.
                        </p>
                        <p className="text-xs text-gray-400 mt-1">
                          Yukarıdaki "Bologna'dan Dersleri Getir" butonuna tıklayarak 8 yarıyıllık bölüm derslerini ve ÖÇ kazanımlarını çekebilirsiniz.
                        </p>
                      </div>
                    ) : (
                      bolognaCourses.map(course => (
                        <div
                          key={course.id}
                          className="p-5 rounded-2xl bg-gray-50/70 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 space-y-4"
                        >
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-gray-200/70 dark:border-gray-700/70">
                            <div>
                              <div className="flex items-center flex-wrap gap-2">
                                <span className="px-2.5 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-bold text-xs border border-amber-200 dark:border-amber-800">
                                  {course.code}
                                </span>
                                <h3 className="text-sm font-bold text-brand-dark dark:text-white m-0">
                                  {course.name}
                                </h3>
                                <span className="text-xs text-gray-500 dark:text-gray-400 font-semibold">
                                  ({course.semester} • {course.department})
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 m-0">
                                Sorumlu Öğretim Elemanı: <strong className="text-brand-dark dark:text-gray-200">{course.instructorName}</strong>
                                {course.assistantInstructorName && (
                                  <span className="ml-2 text-indigo-600 dark:text-indigo-400 font-bold">
                                    • Yardımcı Hoca: {course.assistantInstructorName}
                                  </span>
                                )}
                              </p>
                            </div>

                            {/* Yönerge Bölüm 2: Derse sorumlu/yardımcı öğretim elemanı atama Bölüm Başkanlığı yetkisindedir.
                                Dekanlık bu sekmede yalnızca fakülte/bölüm bazlı senkronizasyon ve izleme yapar. */}
                            {currentRole === 'AdminInstructor' ? (
                            <div id={course.id === bolognaCourses[0]?.id ? 'bologna-tour-assign-box' : undefined} className="flex flex-wrap items-center gap-2">
                              <select
                                title="Sorumlu Öğretim Elemanı"
                                value={selectedInstructorMap[course.id] ?? (course.instructorId || '')}
                                onChange={(e) => setSelectedInstructorMap(prev => ({
                                  ...prev,
                                  [course.id]: Number(e.target.value)
                                }))}
                                className="px-3 py-1.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] font-semibold text-brand-dark dark:text-gray-100 outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                              >
                                <option value="">-- Sorumlu Hoca Seçiniz --</option>
                                {users
                                  .filter(u => u.role !== 'Admin' && u.role !== 'AssistantInstructor' && u.isActive !== false && u.department === currentDepartment)
                                  .map(u => (
                                    <option key={u.id} value={u.id}>
                                      Sorumlu: {u.title} {u.fullName}
                                    </option>
                                  ))}
                              </select>

                              <select
                                title="Yardımcı Öğretim Elemanı (İsteğe Bağlı)"
                                value={selectedAssistantMap[course.id] ?? (course.assistantInstructorId || '')}
                                onChange={(e) => setSelectedAssistantMap(prev => ({
                                  ...prev,
                                  [course.id]: e.target.value ? Number(e.target.value) : ''
                                }))}
                                className="px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-gray-800 text-xs font-semibold text-indigo-900 dark:text-indigo-200 outline-none focus:border-indigo-500"
                              >
                                <option value="">Yardımcı Hoca: Yok</option>
                                {users
                                  .filter(u => u.role !== 'Admin' && u.isActive !== false && u.department === currentDepartment)
                                  .map(u => (
                                    <option key={u.id} value={u.id}>
                                      Yardımcı: {u.title} {u.fullName}
                                    </option>
                                  ))}
                              </select>

                              <button
                                type="button"
                                onClick={() => handleAssignInstructor(course.id)}
                                className="px-3.5 py-1.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs flex items-center space-x-1 shadow-sm cursor-pointer transition-all"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Hocaya Ata</span>
                              </button>
                            </div>
                            ) : (
                              <span
                                id={course.id === bolognaCourses[0]?.id ? 'bologna-tour-assign-box' : undefined}
                                className="px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-600 dark:text-gray-300 flex items-center space-x-1.5"
                              >
                                <Lock className="w-3.5 h-3.5" />
                                <span>Öğretim elemanı ataması Bölüm Başkanlığı tarafından yapılır (izleme modu)</span>
                              </span>
                            )}
                          </div>

                          {/* Bologna Öğrenme Çıktıları (ÖÇ) Listesi */}
                          <div>
                            <div className="text-xs font-bold text-gray-600 dark:text-gray-300 mb-2 flex items-center space-x-1.5">
                              <Award className="w-3.5 h-3.5 text-brand-yellow" />
                              <span>Bologna Ders Öğrenme Çıktıları ({course.learningOutcomes.length} Adet ÖÇ)</span>
                            </div>
                            <div className="space-y-1.5 mb-3">
                              {course.learningOutcomes.map((oc, idx) => (
                                <div
                                  key={oc.id || idx}
                                  className="px-3 py-2 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-xs flex items-start space-x-2"
                                >
                                  <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-bold text-[11px] shrink-0">
                                    {oc.code}
                                  </span>
                                  <span className="text-gray-700 dark:text-gray-200">{oc.description}</span>
                                </div>
                              ))}
                            </div>

                            <p className="text-xs text-gray-500 dark:text-gray-400 m-0">
                              Öğrenme çıktıları yalnızca Bologna Bilgi Paketinden çekilir ve "Eski / Yeni" karşılaştırmasıyla onaylanarak güncellenir; elle ÖÇ eklenmez.
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 5. SEKME: NOTLANDIRMA YÖNETMELİĞİ (Selçuk Üniversitesi)  */}
            {/* ======================================================== */}
            {activeTab === 'grading' && (
              <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-2">
                  <div>
                    <h2 className="text-lg font-bold text-brand-dark dark:text-white mb-1">
                      Notlandırma Yönetmeliği ve Sınav Ağırlıkları
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-300">
                      Selçuk Üniversitesi resmi yönetmeliğinde geçerli vize/final ağırlık oranları ve harf notu baremleri.
                    </p>
                  </div>

                  {currentRole === 'Admin' ? (
                    <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 font-bold text-xs border border-emerald-300 dark:border-emerald-800 self-start sm:self-auto">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Dekanlık Yetkisi: Düzenlenebilir</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 font-bold text-xs border border-amber-300 dark:border-amber-800 self-start sm:self-auto">
                      <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span>Salt Okunur (Read-Only)</span>
                    </span>
                  )}
                </div>

                {currentRole !== 'Admin' && (
                  <div className="my-5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 flex items-center space-x-3 text-xs font-semibold shadow-sm">
                    <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Küresel ayarlar (Notlandırma Yönetmeliği ve Harf Baremleri) yalnızca Dekanlık Yönetimi tarafından değiştirilebilir; bölüm başkanları salt okunur görür.</span>
                  </div>
                )}

                <div id="admin-grading-weights-card" className="mt-5 p-5 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 mb-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                    <h3 className="text-xs font-bold text-gray-700 dark:text-gray-200 m-0 uppercase tracking-wider">
                      Dönem Sınav Ağırlık Oranları
                    </h3>

                    {isTotalWeightValid ? (
                      <span className="inline-flex items-center space-x-1 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold text-xs border border-emerald-300 dark:border-emerald-800">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>Toplam: %100 (Geçerli)</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center space-x-1 px-3 py-1 rounded-full bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-300 font-bold text-xs border border-red-300 dark:border-red-800">
                        <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
                        <span>Toplam: %{vizeWeight + finalWeight} (%100 Olmalıdır!)</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Vize Sınavı Ağırlığı (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        disabled={currentRole !== 'Admin'}
                        readOnly={currentRole !== 'Admin'}
                        value={vizeWeight}
                        onChange={(e) => currentRole === 'Admin' && setVizeWeight(Number(e.target.value))}
                        className={`w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-bold outline-none transition-colors ${
                          currentRole !== 'Admin'
                            ? 'bg-gray-100 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 cursor-not-allowed select-none'
                            : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100'
                        }`}
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-gray-700 dark:text-gray-200 mb-1">Final Sınavı Ağırlığı (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        disabled={currentRole !== 'Admin'}
                        readOnly={currentRole !== 'Admin'}
                        value={finalWeight}
                        onChange={(e) => currentRole === 'Admin' && setFinalWeight(Number(e.target.value))}
                        className={`w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-bold outline-none transition-colors ${
                          currentRole !== 'Admin'
                            ? 'bg-gray-100 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 cursor-not-allowed select-none'
                            : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Bütünleme kuralı (Yönerge 3: bütünlemenin finalin yerine geçmesi dâhil ağırlıklar ayarlanabilir olmalıdır) */}
                  <fieldset className="mt-5 text-xs" disabled={currentRole !== 'Admin'}>
                    <legend className="font-bold text-gray-700 dark:text-gray-200 mb-2">Bütünleme kuralı</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {([
                        ['Replace', 'Bütünleme finalin yerine geçer', `Bütünlemeye giren öğrencide dönem notu: Vize %${vizeWeight} + Bütünleme %${finalWeight}. Final notu silinmez, kayıtta saklanır.`],
                        ['Max', 'Final ve bütünlemeden yüksek olan', 'Bütünleme notu finalden düşükse final notu geçerli kalır.']
                      ] as const).map(([value, title, desc]) => (
                        <label
                          key={value}
                          className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                            resitPolicy === value
                              ? 'border-brand-yellow bg-amber-50 dark:bg-brand-yellow/10'
                              : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800'
                          } ${currentRole !== 'Admin' ? 'cursor-not-allowed opacity-80' : ''}`}
                        >
                          <span className="flex items-center gap-2 font-bold text-brand-dark dark:text-white">
                            <input
                              type="radio"
                              name="resit-policy"
                              value={value}
                              checked={resitPolicy === value}
                              onChange={() => setResitPolicy(value)}
                              className="accent-amber-500"
                            />
                            {title}
                            {value === 'Replace' && <span className="text-[10px] font-semibold text-gray-500">(Selçuk kuralı)</span>}
                          </span>
                          <span className="block mt-1 text-gray-500 dark:text-gray-400 leading-relaxed">{desc}</span>
                        </label>
                      ))}
                    </div>
                    <p className="mt-2 mb-0 text-[11px] text-gray-500 dark:text-gray-400">
                      Değişiklik yalnızca bundan sonra kesinleşecek bütünleme sınavlarına uygulanır; kesinleşmiş ve arşivlenmiş sonuçlar değişmez.
                    </p>
                  </fieldset>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-xs font-bold text-gray-700 dark:text-gray-200 uppercase tracking-wider m-0">
                      Fakülte Harf Notu Baremleri ({gradeScales.length} Harf Tanımlı)
                    </h3>
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Harf kodunu (AA, DD, FD vb.), açıklamasını, katsayısını ve alt/üst puan sınırlarını dinamik olarak düzenleyebilirsiniz.
                    </span>
                  </div>

                  {currentRole === 'Admin' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleResetGradingToDefault}
                        disabled={gradingSaveLoading}
                        className="px-3.5 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold text-xs flex items-center space-x-1.5 border border-gray-300 dark:border-gray-700 cursor-pointer transition-all"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Varsayılan Selçuk Baremine Sıfırla</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleAddGradeScaleItem}
                        className="px-3.5 py-2 rounded-xl bg-amber-100 dark:bg-amber-950 hover:bg-amber-200 text-amber-900 dark:text-amber-300 font-bold text-xs flex items-center space-x-1.5 border border-amber-300 dark:border-amber-800 cursor-pointer transition-all shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        <span>+ Yeni Harf Notu Ekle</span>
                      </button>
                    </div>
                  )}
                </div>

                <div id="admin-grading-scales-card" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                  {gradeScales.map((info, idx) => (
                    <div 
                      key={idx} 
                      className={`p-4 rounded-2xl border transition-all space-y-3 ${
                        currentRole !== 'Admin'
                          ? 'bg-gray-50/80 dark:bg-gray-800/40 border-gray-200 dark:border-gray-800'
                          : 'bg-gray-50 dark:bg-gray-800/60 border-gray-200 dark:border-gray-700 hover:border-brand-yellow/60'
                      }`}
                    >
                      {/* Üst Satır: Harf Kodu, Açıklama ve Sil (Çöp Kutusu) */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center space-x-2 flex-1">
                          <input
                            type="text"
                            maxLength={4}
                            disabled={currentRole !== 'Admin'}
                            readOnly={currentRole !== 'Admin'}
                            value={info.grade}
                            onChange={(e) => handleUpdateGradeScaleField(idx, 'grade', e.target.value)}
                            title="Harf Kodu (Örn: AA, DD, FD)"
                            className={`w-14 px-2 py-1 rounded-lg font-bold text-center text-xs border outline-none ${
                              info.grade === 'FF' || info.grade === 'FD'
                                ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800'
                                : 'bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                            }`}
                          />
                          <input
                            type="text"
                            disabled={currentRole !== 'Admin'}
                            readOnly={currentRole !== 'Admin'}
                            value={info.description}
                            onChange={(e) => handleUpdateGradeScaleField(idx, 'description', e.target.value)}
                            placeholder="Açıklama (Örn: Koşullu Geçer)"
                            className={`flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-700 font-bold text-xs outline-none ${
                              currentRole !== 'Admin'
                                ? 'bg-gray-100 dark:bg-gray-800 text-gray-500 cursor-not-allowed'
                                : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-white focus:border-brand-yellow'
                            }`}
                          />
                        </div>

                        {currentRole === 'Admin' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveGradeScaleItem(idx)}
                            title={`${info.grade} harf notunu sil`}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Orta Satır: Katsayı */}
                      <div className="flex items-center justify-between pt-2 border-t border-gray-200/60 dark:border-gray-700/60 text-xs">
                        <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">Katsayı (0.00 - 4.00):</span>
                        <input
                          type="number"
                          step="0.25"
                          min={0}
                          max={4}
                          disabled={currentRole !== 'Admin'}
                          readOnly={currentRole !== 'Admin'}
                          value={info.coefficient}
                          onChange={(e) => handleUpdateGradeScaleField(idx, 'coefficient', e.target.value)}
                          className={`w-20 px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-700 font-bold text-center text-xs outline-none ${
                            currentRole !== 'Admin'
                              ? 'bg-gray-100 dark:bg-gray-800/80 text-gray-500 cursor-not-allowed'
                              : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 focus:border-brand-yellow'
                          }`}
                        />
                      </div>

                      {/* Alt Satır: Alt Puan - Üst Puan */}
                      <div className="flex items-center justify-between pt-2 border-t border-gray-200/60 dark:border-gray-700/60 text-xs">
                        <span className="text-xs text-gray-500 dark:text-gray-400 font-medium">Alt / Üst Puan:</span>
                        <div className="flex items-center space-x-1.5">
                          <input
                            type="number"
                            disabled={currentRole !== 'Admin'}
                            readOnly={currentRole !== 'Admin'}
                            value={info.min}
                            onChange={(e) => handleUpdateGradeScaleField(idx, 'min', e.target.value)}
                            className={`w-14 px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-700 font-bold text-center text-xs outline-none ${
                              currentRole !== 'Admin'
                                ? 'bg-gray-100 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 cursor-not-allowed select-none'
                                : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 focus:border-brand-yellow'
                            }`}
                          />
                          <span className="text-gray-400 font-bold">-</span>
                          <input
                            type="number"
                            disabled={currentRole !== 'Admin'}
                            readOnly={currentRole !== 'Admin'}
                            value={info.max}
                            onChange={(e) => handleUpdateGradeScaleField(idx, 'max', e.target.value)}
                            className={`w-14 px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-700 font-bold text-center text-xs outline-none ${
                              currentRole !== 'Admin'
                                ? 'bg-gray-100 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 cursor-not-allowed select-none'
                                : 'bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 focus:border-brand-yellow'
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div id="admin-grading-actions-card" className="flex items-center justify-between pt-4 border-t border-gray-100 dark:border-gray-800">
                  {gradingSaved && (
                    <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold flex items-center space-x-1.5">
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>{gradingSavedMsg}</span>
                    </span>
                  )}

                  {currentRole === 'Admin' ? (
                    <button
                      type="button"
                      disabled={!isTotalWeightValid || gradingSaveLoading}
                      onClick={handleSaveGrading}
                      className="ml-auto px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md disabled:opacity-50 transition-all flex items-center space-x-1.5 cursor-pointer"
                    >
                      {gradingSaveLoading ? <span>Kaydediliyor...</span> : <span>Yönetmeliği Kaydet</span>}
                    </button>
                  ) : (
                    <div className="ml-auto flex items-center space-x-1.5 text-xs text-gray-500 dark:text-gray-400 font-semibold italic bg-gray-50 dark:bg-gray-800/80 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700">
                      <Lock className="w-3.5 h-3.5 text-gray-400" />
                      <span>Yönetmeliği güncelleme yetkisi yalnızca Dekanlığa aittir</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 6. SEKME: OPTİK FORM AYARLARI (Küresel Sistem Parametresi)*/}
            {/* ======================================================== */}
            {activeTab === 'optical' && (
              <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                  <div>
                    <h2 className="text-lg font-bold text-brand-dark dark:text-white mb-1">Optik Form Okuma İndis Ayarları</h2>
                    <p className="text-xs text-gray-500 dark:text-gray-300">
                      Yüklenen .txt veya .dat optik form dosyalarındaki 0 tabanlı küresel sütun koordinatları.
                    </p>
                  </div>
                  {currentRole !== 'Admin' && (
                    <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 font-bold text-xs border border-amber-300 dark:border-amber-800">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Salt Okunur (Sadece Dekanlık)</span>
                    </span>
                  )}
                </div>

                {currentRole !== 'Admin' && (
                  <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 flex items-center space-x-3 text-xs font-semibold">
                    <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Optik form şablonunu değiştirme yetkisi yalnızca Dekanlık Yönetimine aittir.</span>
                  </div>
                )}

                <div id="admin-optical-ranges-card" className="space-y-4 mb-8">
                  <div className="p-4 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <h4 className="font-bold text-brand-dark dark:text-white m-0">Öğrenci Numarası</h4>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">Optik formdaki okul numarası indis aralığı</p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-gray-600 dark:text-gray-300">Başlangıç:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.studentNoStart}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, studentNoStart: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                      <span className="text-gray-600 dark:text-gray-300">Bitiş:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.studentNoEnd}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, studentNoEnd: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="p-4 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <h4 className="font-bold text-brand-dark dark:text-white m-0">İsim Soyisim</h4>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">Öğrenci ad ve soyadının kodlandığı aralık</p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-gray-600 dark:text-gray-300">Başlangıç:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.studentNameStart}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, studentNameStart: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                      <span className="text-gray-600 dark:text-gray-300">Bitiş:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.studentNameEnd}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, studentNameEnd: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="p-4 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <h4 className="font-bold text-brand-dark dark:text-white m-0">Kitapçık Türü</h4>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">A, B vb. kitapçık karakterinin indisi</p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-gray-600 dark:text-gray-300">Başlangıç:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.bookletTypeStart}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, bookletTypeStart: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                      <span className="text-gray-600 dark:text-gray-300">Bitiş:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.bookletTypeEnd}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, bookletTypeEnd: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="p-4 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <h4 className="font-bold text-brand-dark dark:text-white m-0">Sınav Cevapları Dizisi</h4>
                      <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">Soru cevaplarının başladığı ve bittiği indis</p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <span className="text-gray-600 dark:text-gray-300">Başlangıç:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.answersStart}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, answersStart: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                      <span className="text-gray-600 dark:text-gray-300">Bitiş:</span>
                      <input
                        type="number"
                        disabled={currentRole !== 'Admin'}
                        value={opticalSettings.answersEnd}
                        onChange={(e) => currentRole === 'Admin' && setOpticalSettings({ ...opticalSettings, answersEnd: Number(e.target.value) })}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 font-bold bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-center disabled:opacity-60"
                      />
                    </div>
                  </div>
                </div>

                <div id="admin-optical-actions-card" className="flex items-center justify-between pt-4 border-t border-gray-100 dark:border-gray-800">
                  {opticalSaved && (
                    <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold flex items-center space-x-1">
                      <Check className="w-4 h-4" />
                      <span>Optik form koordinatları güncellendi!</span>
                    </span>
                  )}
                  {currentRole === 'Admin' ? (
                    <button
                      type="button"
                      onClick={handleSaveOpticalSettings}
                      className="ml-auto px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md cursor-pointer"
                    >
                      Ayarları Kaydet
                    </button>
                  ) : (
                    <div className="ml-auto flex items-center space-x-1.5 text-xs text-gray-500 dark:text-gray-400 font-semibold italic bg-gray-50 dark:bg-gray-800/80 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700">
                      <Lock className="w-3.5 h-3.5 text-gray-400" />
                      <span>Genel sistem parametreleri yalnızca Dekanlık tarafından güncellenebilir</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* 7. SEKME: AKADEMİK DÖNEM, ARŞİV, DENETİM İZİ & RAPORLAR   */}
            {/* ======================================================== */}
            {activeTab === 'governance' && (
              <div className="space-y-6">
                {/* Üst bant: tek dönem seçici + alt sekmeler */}
                <div id="governance-tour-tabs" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-bold text-brand-dark dark:text-white m-0">Dönem & Raporlar</h2>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 m-0 max-w-2xl">
                        Bir dönem seçin; aşağıdaki sekmeler o dönemi gösterir. {currentRole === 'Admin' ? 'Dönem açma, kapatma ve arşivleme "Dönemler" sekmesindedir.' : 'Dönem açma, kapatma ve arşivleme Dekanlık yetkisindedir.'}
                      </p>
                    </div>
                    <div className="flex-shrink-0">
                      <label htmlFor="governance-term-select" className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">Dönem</label>
                      <select
                        id="governance-term-select"
                        value={governanceSelectedTerm?.id ?? ''}
                        onChange={(e) => fetchGovernanceOverview(e.target.value ? Number(e.target.value) : undefined)}
                        className="h-10 min-w-[240px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-gray-100 focus:outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 cursor-pointer"
                      >
                        {academicTerms.length === 0 && <option value="">Dönem yok</option>}
                        {academicTerms.map(t => (
                          <option key={t.id} value={t.id}>
                            {t.academicYear} {t.semester} · {TERM_STATUS_LABEL[t.status] ?? t.status}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div role="tablist" aria-label="Dönem & Raporlar bölümleri" className="mt-5 flex flex-wrap gap-1 p-1 rounded-2xl bg-gray-100 dark:bg-gray-800 text-xs font-semibold">
                    {([
                      ['completion', 'Değerlendirme durumu', 'Hangi derste sınavlar kesinleşti?'],
                      ['archive', 'Arşiv kopyaları', 'Arşivlenen dönemin dondurulmuş sınavları'],
                      ['audit', 'İşlem kayıtları', 'Kim, ne zaman, neyi değiştirdi?'],
                      ['terms', 'Dönemler', currentRole === 'Admin' ? 'Dönem aç / kapat / arşivle' : 'Dönemlerin durumu']
                    ] as const).map(([key, label, hint]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={governanceView === key}
                        onClick={() => setGovernanceView(key)}
                        title={hint}
                        className={`flex-1 min-w-[140px] px-3 py-2 rounded-xl cursor-pointer transition-colors text-left ${governanceView === key ? 'bg-white dark:bg-gray-900 text-brand-dark dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}`}
                      >
                        <span className="block">{label}</span>
                        <span className="block text-[11px] font-normal text-gray-400 dark:text-gray-500">{hint}</span>
                      </button>
                    ))}
                  </div>

                  {governanceSelectedTerm?.status === 'Archived' && governanceView !== 'terms' && (
                    <div role="status" className="mt-4 p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 text-indigo-900 dark:text-indigo-200 text-xs flex items-start gap-2.5">
                      <Lock className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
                      <span>
                        <strong>Arşivlenmiş dönem{governanceSelectedTerm.archivedAt ? ` (${new Date(governanceSelectedTerm.archivedAt).toLocaleDateString('tr-TR')})` : ''} — salt okunur.</strong>{' '}
                        Sonuçlar kesinleştikleri andaki kurallarla saklanır; sonraki ayar değişikliklerinden etkilenmez. Öğretim elemanları bu derslere ana sayfadaki "Arşivlenmiş dönemler" bölümünden ulaşır.
                      </span>
                    </div>
                  )}
                  {governanceSelectedTerm?.status === 'Closed' && governanceView !== 'terms' && (
                    <div role="status" className="mt-4 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
                      <Lock className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
                      <span><strong>Kapalı dönem.</strong> Yeni sınav açılamaz ve notlar değiştirilemez; Dekanlık dönemi yeniden açabilir veya arşivleyebilir.</span>
                    </div>
                  )}
                </div>

                {governanceView === 'terms' && (
                <div id="governance-tour-terms" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <div className="pb-4 border-b border-gray-100 dark:border-gray-800 mb-5">
                    <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">Akademik dönemler</h3>
                    <ul className="text-xs text-gray-500 dark:text-gray-400 mt-2 mb-0 pl-4 list-disc space-y-0.5">
                      <li><strong>Aktif:</strong> sınavlar açılır, notlar girilir.</li>
                      <li><strong>Kapalı:</strong> yeni sınav ve not değişikliği yapılamaz; Dekanlık yeniden açabilir.</li>
                      <li><strong>Arşivlendi:</strong> kalıcı olarak salt okunurdur; sınavların o anki hali kopyalanarak saklanır.</li>
                    </ul>
                  </div>

                  {currentRole === 'Admin' && (
                    <form id="governance-tour-term-form" onSubmit={handleCreateAcademicTerm} className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-6 p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 items-end text-xs">
                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-300 mb-1">Akademik Yıl</label>
                        <input
                          type="text"
                          value={newTermYear}
                          onChange={(e) => setNewTermYear(e.target.value)}
                          placeholder="2026-2027"
                          className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-300 mb-1">Yarıyıl / Dönem</label>
                        <select
                          value={newTermSemester}
                          onChange={(e) => setNewTermSemester(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 font-bold"
                        >
                          <option value="Güz">Güz Yarıyılı</option>
                          <option value="Bahar">Bahar Yarıyılı</option>
                          <option value="Yaz">Yaz Okulu</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 dark:text-gray-300 mb-1">Yürürlük Tarihi</label>
                        <input
                          type="date"
                          value={newTermEffectiveDate}
                          onChange={(e) => setNewTermEffectiveDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 font-bold"
                        />
                      </div>
                      <div>
                        <button
                          type="submit"
                          className="w-full px-4 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-sm cursor-pointer flex items-center justify-center space-x-1.5"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Yeni Dönem Aç</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div id="governance-tour-term-list" className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {academicTerms.map(term => (
                      <div key={term.id} className="p-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-brand-dark dark:text-white">
                              {term.academicYear} {term.semester}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              term.status === 'Active'
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                                : term.status === 'Closed'
                                ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                                : 'bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300'
                            }`}>
                              {term.status === 'Active' ? 'Aktif Dönem' : term.status === 'Closed' ? 'Kapalı Dönem' : 'Arşivlendi (Donduruldu)'}
                            </span>
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            Yürürlük Tarihi: <strong>{term.effectiveDate}</strong>
                          </p>
                        </div>

                        {currentRole === 'Admin' && (
                          <div className="flex items-center gap-2 pt-2 border-t border-gray-200/70 dark:border-gray-700/70">
                            {term.status === 'Closed' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateAcademicTermStatus(term.id, 'Active')}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                              >
                                Yeniden Aç
                              </button>
                            )}
                            {term.status === 'Archived' && (
                              <span className="inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                Salt okunur; arşivlenen dönem yeniden açılamaz.
                              </span>
                            )}
                            {term.status === 'Active' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateAcademicTermStatus(term.id, 'Closed')}
                                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold cursor-pointer"
                              >
                                Dönemi Kapat
                              </button>
                            )}
                            {term.status !== 'Archived' && (
                              <button
                                type="button"
                                onClick={() => handleUpdateAcademicTermStatus(term.id, 'Archived')}
                                className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                              >
                                Arşivle & Dondur
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                )}

                {/* Değerlendirme tamamlanma (Yönerge: bölüm raporları ve değerlendirmelerin tamamlanması) */}
                {governanceView === 'completion' && (
                <div id="governance-tour-completion" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-4">
                    <div>
                      <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">
                        {currentRole === 'Admin' ? 'Fakülte değerlendirme tamamlanma raporu' : `${currentDepartment} değerlendirme tamamlanma raporu`}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 m-0 max-w-2xl">
                        Seçili dönemdeki her dersin hangi sınavlarının kesinleştiği. Veriler öğretim elemanlarının kesinleştirdiği sınavlardan gelir. Satıra tıklayınca dersin sınavları açılır.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
                    {[
                      { label: 'Ders', value: governanceSummary.total, tone: 'text-brand-dark dark:text-white' },
                      { label: 'Tamamlandı', value: governanceSummary.completed, tone: 'text-emerald-700 dark:text-emerald-300' },
                      { label: 'Devam ediyor / başlanmadı', value: governanceSummary.pending, tone: 'text-amber-700 dark:text-amber-300' },
                      { label: 'Öğretim elemanı atanmadı', value: governanceSummary.unassigned, tone: 'text-gray-600 dark:text-gray-300' }
                    ].map(tile => (
                      <div key={tile.label} className="p-3.5 rounded-2xl bg-gray-50 dark:bg-white/[0.03] ring-1 ring-gray-200 dark:ring-white/10">
                        <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">{tile.label}</div>
                        <div className={`text-xl font-bold mt-0.5 ${tile.tone}`}>{tile.value}</div>
                      </div>
                    ))}
                  </div>

                  {governanceSummary.unassigned > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 mb-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showUnassignedCourses}
                        onChange={(e) => setShowUnassignedCourses(e.target.checked)}
                        className="w-4 h-4 accent-amber-500"
                      />
                      Öğretim elemanı atanmamış katalog derslerini de göster ({governanceSummary.unassigned})
                    </label>
                  )}

                  {visibleGovernanceCourses.length === 0 ? (
                    <div className="py-10 text-center text-xs text-gray-500 dark:text-gray-400 border border-dashed border-gray-200 dark:border-gray-800 rounded-2xl">
                      {governanceSelectedTerm
                        ? `${governanceSelectedTerm.academicYear} ${governanceSelectedTerm.semester} döneminde ${governanceSummary.unassigned > 0 && !showUnassignedCourses ? 'öğretim elemanı atanmış ' : ''}ders bulunmuyor.`
                        : 'Henüz açılmış bir akademik dönem yok.'}
                    </div>
                  ) : (
                    <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-auto max-h-[560px]">
                      <table className="w-full text-xs text-left">
                        <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-800 font-bold">
                          <tr>
                            <th className="px-3 py-2.5">Ders</th>
                            {currentRole === 'Admin' && <th className="px-3 py-2.5">Bölüm</th>}
                            <th className="px-3 py-2.5">Sorumlu / yardımcı</th>
                            <th className="px-3 py-2.5 text-center">ÖÇ</th>
                            <th className="px-3 py-2.5">Kesinleşen sınavlar</th>
                            <th className="px-3 py-2.5 text-right">Ortalama</th>
                            <th className="px-3 py-2.5 text-right">Durum</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                          {visibleGovernanceCourses.map((c: any) => {
                            const expanded = expandedGovernanceCourseId === c.courseId;
                            const statusTone =
                              c.evaluationCompletionStatus === 'Tamamlandı'
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                                : c.evaluationCompletionStatus === 'Devam ediyor'
                                ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400';
                            const chip = (on: boolean, label: string) => (
                              <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${on ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'}`}>{label}</span>
                            );
                            return (
                              <React.Fragment key={c.courseId}>
                                <tr className="hover:bg-gray-50 dark:hover:bg-gray-800/40 align-top">
                                  <td className="px-3 py-2.5">
                                    <button
                                      type="button"
                                      onClick={() => setExpandedGovernanceCourseId(expanded ? null : c.courseId)}
                                      aria-expanded={expanded}
                                      disabled={!c.examsCount || c.resultsVisible === false}
                                      className="text-left font-bold text-brand-dark dark:text-white enabled:cursor-pointer enabled:hover:text-amber-700 dark:enabled:hover:text-brand-yellow disabled:cursor-default"
                                    >
                                      <span className="font-mono text-gray-500 dark:text-gray-400 mr-1.5">{c.code}</span>
                                      {c.name}
                                      {c.examsCount > 0 && c.resultsVisible !== false && <span className="ml-1.5 text-[11px] font-semibold text-gray-400">({c.examsCount} sınav {expanded ? '▴' : '▾'})</span>}
                                    </button>
                                    <div className="text-[11px] text-gray-400 mt-0.5">{c.semester}</div>
                                  </td>
                                  {currentRole === 'Admin' && <td className="px-3 py-2.5 text-gray-500">{c.department}</td>}
                                  <td className="px-3 py-2.5 text-gray-700 dark:text-gray-300">
                                    <div className={c.isAssigned ? '' : 'text-gray-400'}>{c.instructorName}</div>
                                    {c.assistantInstructorName && (
                                      <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">Yardımcı: {c.assistantInstructorName}</div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-center font-bold">{c.outcomesCount}</td>
                                  <td className="px-3 py-2.5">
                                    <div className="flex flex-wrap gap-1">
                                      {chip(c.hasMidterm, 'Vize')}
                                      {chip(c.hasFinal, 'Final')}
                                      {chip(c.hasResit, 'Büt')}
                                      {c.hasProject && chip(true, 'Proje')}
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                                    {c.resultsVisible === false && c.evaluatedExamsCount > 0 ? (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-400" title="Dersin öğretim elemanı dönem raporunu Bölüm Başkanlığına göndermedi.">
                                        <Lock className="w-3 h-3" /> Gönderilmedi
                                      </span>
                                    ) : (c.averageScore ?? '—')}
                                    {currentRole === 'Admin' && c.termReportSentToDeanAt && (
                                      <button
                                        type="button"
                                        onClick={() => navigate(`/term-analysis/${c.courseId}`)}
                                        title={`Gönderen: ${c.termReportSentByUserName ?? '—'} · ${new Date(c.termReportSentToDeanAt).toLocaleString('tr-TR')}`}
                                        className="mt-1 flex items-center justify-end gap-1 ml-auto text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                                      >
                                        Dönem raporu <ExternalLink className="w-3 h-3" />
                                      </button>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-right">
                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${statusTone}`}>
                                      {c.evaluationCompletionStatus}
                                    </span>
                                  </td>
                                </tr>
                                {expanded && (
                                  <tr className="bg-gray-50/70 dark:bg-white/[0.02]">
                                    <td colSpan={currentRole === 'Admin' ? 7 : 6} className="px-3 py-3">
                                      <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 m-0 p-0 list-none">
                                        {(c.exams || []).map((ex: any) => (
                                          <li key={ex.id}>
                                            {ex.canOpen ? (
                                              <button
                                                type="button"
                                                onClick={() => navigate(`/analysis/${ex.id}`)}
                                                title="Sınavın değerlendirme sayfasını aç"
                                                className="w-full text-left p-2.5 rounded-xl bg-white dark:bg-gray-900 ring-1 ring-gray-200 dark:ring-white/10 flex items-center justify-between gap-3 cursor-pointer transition-colors hover:ring-brand-yellow dark:hover:ring-amber-600"
                                              >
                                                <span className="font-semibold text-brand-dark dark:text-gray-100 inline-flex items-center gap-1.5">
                                                  {ex.title} <ExternalLink className="w-3 h-3 text-gray-400" />
                                                </span>
                                                <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                                  {ex.evaluatedStudents} öğrenci · ort. {ex.average ?? '—'}
                                                </span>
                                              </button>
                                            ) : (
                                              <div className="p-2.5 rounded-xl bg-white dark:bg-gray-900 ring-1 ring-gray-200 dark:ring-white/10 flex items-center justify-between gap-3">
                                                <span className="font-semibold text-brand-dark dark:text-gray-100">{ex.title}</span>
                                                <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                                  {ex.evaluatedStudents} öğrenci · ort. {ex.average ?? '—'}
                                                </span>
                                              </div>
                                            )}
                                          </li>
                                        ))}
                                      </ul>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-3 m-0">
                    "Tamamlandı": dönem sonu sınavı (final veya proje) kesinleşmiş ders.{currentRole === 'Admin' || currentRole === 'AdminInstructor' ? ' Dersin notları ve ortalamaları, öğretim elemanı dönem raporunu Bölüm Başkanlığına gönderdikten sonra görünür.' : ''}
                  </p>
                </div>
                )}

                {/* Dönemin dondurulmuş sınav kopyaları (arşiv) */}
                {governanceView === 'archive' && (
                <div id="governance-tour-snapshots" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">
                    Arşiv kopyaları {governanceSelectedTerm ? `· ${governanceSelectedTerm.academicYear} ${governanceSelectedTerm.semester}` : ''}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-4">
                    Dönem arşivlenince her sınav; o anki öğrenme çıktıları, not kuralları ve sınıf istatistiğiyle değiştirilemez bir kopya olarak saklanır. Arşivdeki dönemler yeni ayarlardan etkilenmez.
                    {' '}Kendi dersinizin sınavına tıklayarak değerlendirme sayfasını açabilirsiniz.
                  </p>
                  {governanceSnapshots.length === 0 ? (
                    <p className="text-xs text-gray-500 py-2 m-0">
                      {governanceSelectedTerm?.status === 'Archived' ? 'Bu dönemde dondurulacak sınav yoktu.' : 'Bu dönem henüz arşivlenmedi.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {governanceSnapshots.map((snap: any) => {
                        let stats: any = null;
                        try { stats = snap.frozenStatsJson ? JSON.parse(snap.frozenStatsJson) : null; } catch { stats = null; }
                        const canOpen = Boolean(snap.canOpen && snap.examId);
                        const body = (
                          <>
                            <div className="flex items-start justify-between gap-2 font-bold text-indigo-950 dark:text-indigo-200">
                              <span>{snap.courseCode} · {snap.courseName}</span>
                              <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900 text-[11px] whitespace-nowrap">{EXAM_TYPE_LABEL[snap.examType] ?? snap.examType}</span>
                            </div>
                            {snap.statsHidden && (
                              <div className="text-gray-500 dark:text-gray-400 mt-1 inline-flex items-center gap-1">
                                <Lock className="w-3 h-3" /> Sonuçlar, rapor Bölüm Başkanlığına gönderilince görünür.
                              </div>
                            )}
                            {stats && (
                              <div className="text-gray-600 dark:text-gray-300 mt-1">
                                {[
                                  stats.examTitle,
                                  stats.evaluatedStudents != null ? `${stats.evaluatedStudents} öğrenci` : null,
                                  stats.classAverage != null ? `ortalama ${stats.classAverage}` : null
                                ].filter(Boolean).join(' · ')}
                              </div>
                            )}
                            <div className="flex items-end justify-between gap-2 mt-1">
                              <span className="text-[11px] text-gray-500">
                                Arşivleyen: {snap.archivedByUserName} · {snap.archivedAt ? new Date(snap.archivedAt).toLocaleString('tr-TR') : ''}
                              </span>
                              {canOpen ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                                  Değerlendirmeyi aç <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] text-gray-400 whitespace-nowrap" title="Sınav sonuçlarını yalnızca dersin sorumlu ve yardımcı öğretim elemanı görebilir.">
                                  <Lock className="w-3 h-3" /> Yalnızca dersin hocası
                                </span>
                              )}
                            </div>
                          </>
                        );
                        return canOpen ? (
                          <button
                            key={snap.id}
                            type="button"
                            onClick={() => navigate(`/analysis/${snap.examId}`)}
                            className="text-left p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs cursor-pointer transition-colors hover:border-indigo-400 hover:bg-indigo-50 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                          >
                            {body}
                          </button>
                        ) : (
                          <div key={snap.id} className="p-3.5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-white/[0.02] text-xs">
                            {body}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                )}

                {/* İşlem ve hata kayıtları (Yönerge: işlem ve hata kayıtlarını izler; not değişikliklerinde eski/yeni değer ve gerekçe) */}
                {governanceView === 'audit' && (() => {
                  const kindCounts = auditFeed.reduce<Record<string, number>>((acc, it) => { acc[it.kind] = (acc[it.kind] ?? 0) + 1; return acc; }, {});
                  const kinds = AUDIT_KIND_ORDER.filter(k => kindCounts[k]);
                  const visible = auditFeed.filter(it => (auditFilter === 'all' || it.kind === auditFilter) && matchesAuditQuery(it, auditQuery));
                  const KIND_STYLE: Record<AuditKind, { icon: React.ElementType; tone: string }> = {
                    grade: { icon: PenLine, tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
                    exam: { icon: ClipboardCheck, tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
                    staff: { icon: UserCheck, tone: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
                    term: { icon: CalendarClock, tone: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300' },
                    role: { icon: ShieldCheck, tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300' },
                    rules: { icon: BookOpen, tone: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
                    error: { icon: AlertCircle, tone: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300' }
                  };
                  const dayLabel = (d: Date | null) => d
                    ? d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' })
                    : 'Tarihsiz';
                  let lastDay = '';
                  return (
                <div id="governance-tour-audit" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
                  <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">İşlem kayıtları</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-4">
                    {governanceSelectedTerm ? `${governanceSelectedTerm.academicYear} ${governanceSelectedTerm.semester} dönemindeki işlemler` : 'Son işlemler'}, en yenisi üstte. Ayrıntı için bir kayda tıklayın.
                  </p>

                  {auditFeed.length === 0 ? (
                    <p className="text-xs text-gray-500 py-4 m-0">Henüz kayıtlı işlem yok.</p>
                  ) : (
                    <>
                      <div className="flex flex-col md:flex-row md:items-center gap-3 mb-4">
                        <div className="flex flex-wrap gap-1.5 text-xs font-semibold" role="tablist" aria-label="İşlem türü">
                          {([['all', 'Tümü', auditFeed.length], ...kinds.map(k => [k, AUDIT_KIND_LABEL[k], kindCounts[k]])] as [AuditKind | 'all', string, number][]).map(([key, label, count]) => (
                            <button
                              key={key}
                              type="button"
                              role="tab"
                              aria-selected={auditFilter === key}
                              onClick={() => setAuditFilter(key)}
                              className={`px-3 py-1.5 rounded-full border cursor-pointer transition-colors ${auditFilter === key
                                ? 'bg-brand-dark text-white border-brand-dark dark:bg-white dark:text-gray-900 dark:border-white'
                                : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500'}`}
                            >
                              {label} <span className="opacity-60 tabular-nums">{count}</span>
                            </button>
                          ))}
                        </div>
                        <label className="md:ml-auto relative block md:w-64">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                          <input
                            type="search"
                            value={auditQuery}
                            onChange={e => setAuditQuery(e.target.value)}
                            placeholder="Ders, öğrenci veya kişi ara"
                            aria-label="İşlem kayıtlarında ara"
                            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-yellow"
                          />
                        </label>
                      </div>

                      {visible.length === 0 ? (
                        <p className="text-xs text-gray-500 py-4 m-0">Bu filtreye uyan kayıt yok.</p>
                      ) : (
                        <ol className="list-none m-0 p-0 max-h-[520px] overflow-y-auto pr-1">
                          {visible.map(item => {
                            const day = dayLabel(item.date);
                            const showDay = day !== lastDay;
                            lastDay = day;
                            const { icon: Icon, tone } = KIND_STYLE[item.kind];
                            // Not değişikliğinde eski → yeni not satırda görünür; diğerlerinde ayrıntı tıklayınca açılır.
                            const hasDetails = item.kind !== 'grade' && item.details.length > 0;
                            const open = expandedAuditKey === item.key;
                            return (
                              <li key={item.key}>
                                {showDay && (
                                  <div className="sticky top-0 z-10 bg-white/95 dark:bg-gray-900/95 backdrop-blur py-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                                    {day}
                                  </div>
                                )}
                                <button
                                  type="button"
                                  disabled={!hasDetails}
                                  aria-expanded={hasDetails ? open : undefined}
                                  onClick={() => setExpandedAuditKey(open ? null : item.key)}
                                  className={`w-full text-left flex gap-3 px-2 py-2.5 rounded-xl transition-colors ${hasDetails ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-white/[0.03]' : 'cursor-default'}`}
                                >
                                  <span className={`mt-0.5 flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${tone}`}>
                                    <Icon className="w-3.5 h-3.5" />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                      <span className="text-sm font-bold text-brand-dark dark:text-white">{item.title}</span>
                                      {item.courseCode && (
                                        <span className="text-xs text-gray-600 dark:text-gray-300">
                                          <span className="font-mono font-semibold">{item.courseCode}</span>
                                          {item.courseName ? ` · ${item.courseName}` : ''}
                                        </span>
                                      )}
                                    </span>
                                    {item.summary && (
                                      <span className="block text-xs text-gray-700 dark:text-gray-200 mt-0.5">{item.summary}</span>
                                    )}
                                    {item.kind === 'grade' && item.details[0] && (
                                      <span className="block text-xs font-mono font-bold text-amber-700 dark:text-amber-300 mt-0.5">{item.details[0].value}</span>
                                    )}
                                    {item.reason && (
                                      <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">Gerekçe: “{item.reason}”</span>
                                    )}
                                    <span className="block text-[11px] text-gray-400 dark:text-gray-500 mt-1">
                                      {item.actor} · {item.date ? item.date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </span>
                                    {open && hasDetails && item.kind !== 'grade' && (
                                      <span className="block mt-2 p-2.5 rounded-lg bg-gray-50 dark:bg-white/[0.04] text-xs space-y-1">
                                        {item.details.map((d, i) => (
                                          <span key={i} className="block">
                                            <span className="font-semibold text-gray-500 dark:text-gray-400">{d.label}: </span>
                                            <span className="text-gray-700 dark:text-gray-200">{d.value}</span>
                                          </span>
                                        ))}
                                      </span>
                                    )}
                                  </span>
                                  {hasDetails && item.kind !== 'grade' && (
                                    <ChevronRight className={`w-4 h-4 mt-1 flex-shrink-0 text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`} />
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </>
                  )}
                </div>
                  );
                })()}
              </div>
            )}

          </div>
        </div>

      </main>

      {/* Karşılaştırmalı Onaylı Bologna Güncelleme Modalı (Eski Bilgi vs. Yeni Bilgi - Yönerge Bölüm 3.3.1) */}
      {bolognaDiffPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div id="bologna-tour-diff-modal" className="bg-white dark:bg-gray-900 rounded-3xl max-w-5xl w-full max-h-[88vh] flex flex-col p-6 shadow-2xl border-2 border-brand-yellow dark:border-amber-700">
            <div className="flex items-start justify-between pb-4 border-b border-gray-200 dark:border-gray-800">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 text-[11px] font-bold uppercase">
                    Yönerge Bölüm 3.3.1 — Karşılaştırmalı Onaylı Güncelleme
                  </span>
                  <span className="text-xs font-bold text-gray-500">
                    • {bolognaDiffPreview.department}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-brand-dark dark:text-white m-0 mt-1">
                  Bologna Ders Katalogu & Öğrenme Çıktıları Karşılaştırma Tablosu (Eski Bilgi vs. Yeni Bilgi)
                </h3>
                <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 m-0">
                  {bolognaDiffPreview.message} Onayladığınızda değişiklikler yeni sürüm olarak veritabanına uygulanır ve geçmiş sınav arşivleri korunur.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBolognaDiffPreview(null)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {bolognaDiffPreview.targetYear && (
              <p className="mt-3 mb-0 text-xs text-gray-600 dark:text-gray-300">
                Dersler Dekanlığın açtığı <strong>{bolognaDiffPreview.targetYear}</strong> akademik yılına aktarılır. Önceki yılların dersleri ve sınavları değişmez.
              </p>
            )}

            <div className={`grid gap-3 my-4 text-xs ${bolognaDiffPreview.lockedCount > 0 ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-3'}`}>
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                <span className="text-xs text-emerald-700 dark:text-emerald-300 font-bold">Yeni Eklenecek Dersler</span>
                <div className="text-lg font-bold text-emerald-900 dark:text-emerald-200">{bolognaDiffPreview.newCount} Ders</div>
              </div>
              <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                <span className="text-xs text-amber-700 dark:text-amber-300 font-bold">Güncellenecek Ders / ÖÇ</span>
                <div className="text-lg font-bold text-amber-900 dark:text-amber-200">{bolognaDiffPreview.modifiedCount} Ders</div>
              </div>
              <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800">
                <span className="text-xs text-blue-700 dark:text-blue-300 font-bold">Değişmeyen / Güncel Dersler</span>
                <div className="text-lg font-bold text-blue-900 dark:text-blue-200">{bolognaDiffPreview.unchangedCount} Ders</div>
              </div>
              {bolognaDiffPreview.lockedCount > 0 && (
                <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800">
                  <span className="text-xs text-indigo-700 dark:text-indigo-300 font-bold">Kapalı / arşiv dönemi (aktarılmaz)</span>
                  <div className="text-lg font-bold text-indigo-900 dark:text-indigo-200">{bolognaDiffPreview.lockedCount} Ders</div>
                </div>
              )}
            </div>

            {bolognaDiffPreview.departmentSummaries && bolognaDiffPreview.departmentSummaries.length > 1 && (
              <div className="mb-3 flex flex-wrap gap-2 text-xs">
                {bolognaDiffPreview.departmentSummaries.map(ds => (
                  <span
                    key={ds.department}
                    title={ds.message}
                    className={`px-2.5 py-1 rounded-lg border font-bold ${ds.success
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'}`}
                  >
                    {ds.department}: {ds.success ? `${ds.foundCoursesCount} ders, ${ds.outcomesCount ?? 0} ÖÇ` : 'alınamadı'}
                  </span>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-y-auto border border-gray-200 dark:border-gray-800 rounded-2xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-100 dark:bg-gray-800 sticky top-0 text-gray-700 dark:text-gray-200 font-bold border-b border-gray-200 dark:border-gray-700">
                  <tr>
                    <th className="px-3 py-2.5">Durum</th>
                    <th className="px-3 py-2.5">Ders Kodu</th>
                    <th className="px-3 py-2.5">Mevcut (Eski) Bilgi</th>
                    <th className="px-3 py-2.5">Bologna (Yeni) Bilgi</th>
                    <th className="px-3 py-2.5">Öğrenme Çıktıları (Eski → Yeni ÖÇ)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {bolognaDiffPreview.items.map((item) => (
                    <tr key={`${item.department || ''}-${item.code}`} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {item.status === 'New' && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold text-[11px]">
                            YENİ DERS
                          </span>
                        )}
                        {item.status === 'Modified' && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold text-[11px]">
                            GÜNCELLENDİ
                          </span>
                        )}
                        {item.status === 'Unchanged' && (
                          <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 font-bold text-[11px]">
                            GÜNCEL
                          </span>
                        )}
                        {item.status === 'Locked' && (
                          <span title={item.lockReason || undefined} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 font-bold text-[11px] whitespace-nowrap">
                            <Lock className="w-3 h-3" aria-hidden="true" /> DÖNEM KİLİTLİ
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-bold text-brand-dark dark:text-white whitespace-nowrap">{item.code}</td>
                      <td className="px-3 py-2.5 text-gray-500 dark:text-gray-400">
                        {item.oldName ? (
                          <div>
                            <div className="font-semibold">{item.oldName}</div>
                            <div className="text-[11px]">{item.oldSemester} • {item.oldOutcomes.length} ÖÇ</div>
                          </div>
                        ) : (
                          <span className="italic text-gray-400">Sistemde kayıtlı değil</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-brand-dark dark:text-white">
                        <div className="font-bold">{item.newName}</div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                          {item.newSemester} • {item.newEcts} AKTS • {item.courseType}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          {item.oldOutcomes.length} ÖÇ → {item.newOutcomes.length} ÖÇ
                        </div>
                        {item.newOutcomes.slice(0, 2).map((oc, idx) => (
                          <div key={idx} className="text-[11px] text-gray-600 dark:text-gray-300 truncate max-w-xs">
                            <strong>{oc.code}:</strong> {oc.description}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-4 mt-4 border-t border-gray-200 dark:border-gray-800">
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Toplam <strong>{bolognaDiffPreview.totalFound}</strong> ders ve ilgili Bologna Öğrenme Çıktıları (ÖÇ) incelendi.
              </span>
              <div className="flex items-center space-x-2.5">
                <button
                  type="button"
                  onClick={() => setBolognaDiffPreview(null)}
                  className="px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-bold text-xs cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  disabled={bolognaApplyLoading}
                  onClick={handleApplyApprovedBolognaDiff}
                  className="px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md cursor-pointer flex items-center space-x-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{bolognaApplyLoading ? 'Yeni Sürüm Olarak Uygulanıyor...' : 'Değişiklikleri Onayla ve Yeni Sürüm Olarak Uygula'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Kullanıcı Silme Onay Modalı (Yalnızca Dekan / Admin) */}
      {deleteConfirmUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-gray-900 rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-gray-200 dark:border-gray-800 relative">
            <div className="flex items-center space-x-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-red-100 dark:bg-red-950/60 border border-red-200 dark:border-red-800 flex items-center justify-center text-red-600 dark:text-red-400 flex-shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-brand-dark dark:text-white m-0">
                  Kullanıcıyı Sil
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Dekanlık Yönetim İşlemi
                </p>
              </div>
            </div>

            <div className="mb-6 p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-900 dark:text-red-200 leading-relaxed">
              <p className="font-bold mb-1">Bu kullanıcıyı silmek istediğinize emin misiniz?</p>
              <p className="text-xs text-red-700 dark:text-red-300">
                <strong>{deleteConfirmUser.fullName}</strong> ({deleteConfirmUser.email}) hesabı ve bağlı verileri sistemden kalıcı olarak silinecektir.
              </p>
            </div>

            <div className="flex items-center justify-end space-x-2.5">
              <button
                type="button"
                onClick={() => setDeleteConfirmUser(null)}
                disabled={deleteLoading}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors cursor-pointer"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={() => handleDeleteUser(deleteConfirmUser)}
                disabled={deleteLoading}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-md hover:shadow-lg transition-all flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleteLoading ? 'Siliniyor...' : 'Evet, Kullanıcıyı Sil'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
