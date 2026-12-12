import React, { useEffect, useState } from 'react';
import {
  Send, Undo2, CheckCircle2, AlertTriangle, FileEdit, Sparkles, Save, Loader2, Download,
  Users, FileUp, FileText, Trash2, Info, X, ClipboardCheck
} from 'lucide-react';
import { apiClient, getApiErrorMessage, downloadAuthenticatedFile } from '../api/client';
import { toast, sdsConfirm } from './SdsToast';
import type { EvaluatedQuestion } from '../types';

/* ------------------------------------------------------------------------------------------------
 * Ortak tipler
 * ---------------------------------------------------------------------------------------------- */

export type ReportStatus = 'Draft' | 'Submitted' | 'RevisionRequested' | 'Approved';

export interface ReportWorkflowInfo {
  examId: number;
  reportStatus?: ReportStatus;
  reportStatusLabel?: string;
  reportSubmittedAt?: string | null;
  reportSubmittedByUserName?: string | null;
  reportReviewedAt?: string | null;
  reportReviewedByUserName?: string | null;
  reportReviewNote?: string | null;
  canEditReport?: boolean;
  canReview?: boolean;
  isOwner?: boolean;
  generalEvaluationText?: string | null;
  generalEvaluationSource?: string | null;
  generalEvaluationAiModel?: string | null;
  generalEvaluationUpdatedAt?: string | null;
  generalEvaluationUpdatedByUserName?: string | null;
  sampleCounts?: { high: number; mid: number; low: number };
  answerKeySource?: string | null;
  answerKeyApprovedAt?: string | null;
  answerKeyApprovedByUserName?: string | null;
  bookletMappingsApprovedAt?: string | null;
  unmappedBooklets?: string[];
}

const card = 'bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8';
const btn = 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-semibold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('tr-TR') : '');

export const REPORT_STATUS_STYLE: Record<ReportStatus, string> = {
  Draft: 'bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700',
  Submitted: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800',
  RevisionRequested: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800',
  Approved: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800',
};

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  Draft: 'Taslak',
  Submitted: 'Bölüm Başkanlığına gönderildi',
  RevisionRequested: 'Revizyon istendi',
  Approved: 'Onaylandı',
};

export const ReportStatusBadge: React.FC<{ status?: ReportStatus | string | null }> = ({ status }) => {
  const s = (status as ReportStatus) || 'Draft';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${REPORT_STATUS_STYLE[s] || REPORT_STATUS_STYLE.Draft}`}>
      {REPORT_STATUS_LABEL[s] || s}
    </span>
  );
};

/* ------------------------------------------------------------------------------------------------
 * 1) Rapor durumu ve "Bölüm Başkanlığına Gönder" (Teslim Gereksinimleri 11)
 * ---------------------------------------------------------------------------------------------- */

export const ReportStatusBar: React.FC<{ info: ReportWorkflowInfo; onChanged: () => void }> = ({ info, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [reviewMode, setReviewMode] = useState<null | 'approve' | 'revision'>(null);
  const [note, setNote] = useState('');
  const status = (info.reportStatus || 'Draft') as ReportStatus;
  const hasEvaluation = !!info.generalEvaluationText?.trim();

  const run = async (url: string, body: unknown, successFallback: string) => {
    setBusy(true);
    try {
      const res = await apiClient.post(url, body ?? {});
      toast.success(res.data?.message || successFallback);
      setReviewMode(null);
      setNote('');
      onChanged();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'İşlem tamamlanamadı.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    const ok = await sdsConfirm({
      title: 'Rapor Bölüm Başkanlığına gönderilsin mi?',
      message: 'Gönderdikten sonra Bölüm Başkanlığı raporu görebilir. Rapor incelenene kadar geri çekebilirsiniz; bu sürede notlar ve genel değerlendirme değiştirilemez.',
      confirmText: 'Bölüm Başkanlığına Gönder'
    });
    if (ok) await run(`/api/exam-reports/${info.examId}/submit`, {}, 'Rapor gönderildi.');
  };

  return (
    <div id="analysis-report-status" className={`${card} print:hidden`}>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-brand-yellow" />
            <span>Rapor Durumu</span>
            <ReportStatusBadge status={status} />
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 m-0">
            {status === 'Draft' && 'Bu rapor taslaktır ve yalnızca dersin öğretim elemanları tarafından görülür. Kontrolleri tamamladıktan sonra Bölüm Başkanlığına gönderiniz.'}
            {status === 'Submitted' && `Rapor ${fmt(info.reportSubmittedAt)} tarihinde ${info.reportSubmittedByUserName || ''} tarafından Bölüm Başkanlığına gönderildi; inceleme bekleniyor.`}
            {status === 'RevisionRequested' && `Bölüm Başkanlığı ${fmt(info.reportReviewedAt)} tarihinde revizyon istedi. Düzeltmeleri yapıp raporu yeniden gönderiniz.`}
            {status === 'Approved' && `Rapor ${fmt(info.reportReviewedAt)} tarihinde ${info.reportReviewedByUserName || 'Bölüm Başkanlığı'} tarafından onaylandı.`}
          </p>
          {info.reportReviewNote && (
            <div className="mt-2 text-xs rounded-xl px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
              <strong>Bölüm Başkanlığı notu:</strong> {info.reportReviewNote}
            </div>
          )}
          {info.canEditReport && !hasEvaluation && status !== 'Approved' && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300 m-0 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Göndermeden önce aşağıdaki "Sınavın Genel Değerlendirmesi" bölümünü doldurup kaydediniz.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {info.isOwner && (status === 'Draft' || status === 'RevisionRequested') && (
            <button type="button" disabled={busy || !hasEvaluation} onClick={handleSubmit}
              className={`${btn} bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark`}
              title={hasEvaluation ? 'Raporu Bölüm Başkanlığının incelemesine gönder' : 'Önce genel değerlendirmeyi kaydedin'}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {status === 'RevisionRequested' ? 'Yeniden Gönder' : 'Bölüm Başkanlığına Gönder'}
            </button>
          )}
          {info.isOwner && status === 'Submitted' && (
            <button type="button" disabled={busy} onClick={() => run(`/api/exam-reports/${info.examId}/withdraw`, {}, 'Rapor geri çekildi.')}
              className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800`}>
              <Undo2 className="w-4 h-4" /> Geri Çek
            </button>
          )}
          {info.canReview && (
            <>
              <button type="button" disabled={busy} onClick={() => setReviewMode('approve')}
                className={`${btn} bg-emerald-600 hover:bg-emerald-700 text-white`}>
                <CheckCircle2 className="w-4 h-4" /> Onayla
              </button>
              <button type="button" disabled={busy} onClick={() => setReviewMode('revision')}
                className={`${btn} bg-amber-500 hover:bg-amber-600 text-white`}>
                <FileEdit className="w-4 h-4" /> Revizyon İste
              </button>
            </>
          )}
        </div>
      </div>

      {reviewMode && (
        <div className="mt-4 p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
          <label htmlFor="review-note" className="block text-xs font-bold text-gray-700 dark:text-gray-200 mb-1">
            {reviewMode === 'revision' ? 'Öğretim elemanına iletilecek revizyon açıklaması (zorunlu)' : 'Onay notu (isteğe bağlı)'}
          </label>
          <textarea id="review-note" rows={3} value={note} onChange={e => setNote(e.target.value)} maxLength={2000}
            className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-3 text-sm text-gray-800 dark:text-gray-100" />
          <div className="flex justify-end gap-2 mt-2">
            <button type="button" onClick={() => { setReviewMode(null); setNote(''); }}
              className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200`}>
              <X className="w-4 h-4" /> Vazgeç
            </button>
            <button type="button" disabled={busy || (reviewMode === 'revision' && note.trim().length < 3)}
              onClick={() => run(`/api/exam-reports/${info.examId}/${reviewMode === 'approve' ? 'approve' : 'request-revision'}`, { note }, 'Kaydedildi.')}
              className={`${btn} ${reviewMode === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-500 hover:bg-amber-600'} text-white`}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {reviewMode === 'approve' ? 'Raporu Onayla' : 'Revizyon İste'}
            </button>
          </div>
        </div>
      )}

      {(info.answerKeyApprovedAt || info.bookletMappingsApprovedAt) && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
          {info.answerKeyApprovedAt && (
            <span>
              Cevap anahtarı ({info.answerKeySource === 'AI' ? 'yapay zeka ile soru kitapçığından' : info.answerKeySource === 'Optical' ? 'optikteki anahtar satırından' : 'manuel'}) {info.answerKeyApprovedByUserName} tarafından {fmt(info.answerKeyApprovedAt)} tarihinde onaylandı.
            </span>
          )}
          {info.bookletMappingsApprovedAt && <span>Kitapçık soru/şık eşleştirmesi {fmt(info.bookletMappingsApprovedAt)} tarihinde onaylandı.</span>}
          {info.unmappedBooklets && info.unmappedBooklets.length > 0 && (
            <span className="text-amber-700 dark:text-amber-300 font-semibold">
              {info.unmappedBooklets.join(', ')} kitapçığının soru eşleştirmesi bilinmiyor: bu kitapçık kendi anahtarıyla puanlandı, soru analizlerinde A kitapçığındaki aynı numaralı soruyla birleştirildi.
            </span>
          )}
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------------------------------
 * 2) Sınavın genel değerlendirmesi (Teslim Gereksinimleri 10)
 * ---------------------------------------------------------------------------------------------- */

export const GeneralEvaluationPanel: React.FC<{ info: ReportWorkflowInfo; onSaved: () => void }> = ({ info, onSaved }) => {
  const [text, setText] = useState(info.generalEvaluationText || '');
  const [aiDraft, setAiDraft] = useState<{ text: string; model: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const editable = !!info.canEditReport;
  const dirty = text.trim() !== (info.generalEvaluationText || '').trim();

  useEffect(() => { setText(info.generalEvaluationText || ''); }, [info.generalEvaluationText]);

  const handleGenerate = async () => {
    if (text.trim() && !(await sdsConfirm({
      title: 'Yapay zeka taslağı oluşturulsun mu?',
      message: 'Düzenleyicideki mevcut metin yapay zeka taslağıyla değiştirilecek (kaydetmediğiniz sürece veritabanındaki metin değişmez).',
      confirmText: 'Taslak Oluştur'
    }))) return;
    setGenerating(true);
    setAiError(null);
    try {
      const res = await apiClient.post<{ text: string; aiModel: string }>(`/api/exam-reports/${info.examId}/general-evaluation/generate`, {}, { timeout: 280000 });
      setAiDraft({ text: res.data.text, model: res.data.aiModel });
      setText(res.data.text);
      toast.success('Taslak hazır. Metni inceleyip düzenledikten sonra kaydediniz.', 'Yapay zeka taslağı');
    } catch (err) {
      setAiError(getApiErrorMessage(err, 'Yapay zeka taslağı oluşturulamadı.'));
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiClient.put(`/api/exam-reports/${info.examId}/general-evaluation`, {
        text,
        aiDraftText: aiDraft?.text,
        aiModel: aiDraft?.model
      });
      toast.success('Genel değerlendirme kaydedildi.');
      setAiDraft(null);
      onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Genel değerlendirme kaydedilemedi.'));
    } finally {
      setSaving(false);
    }
  };

  const sourceLabel = info.generalEvaluationSource === 'AI'
    ? `Yapay zeka taslağı (${info.generalEvaluationAiModel}) — öğretim elemanınca onaylandı`
    : info.generalEvaluationSource === 'AI+Edited'
      ? `Yapay zeka taslağı (${info.generalEvaluationAiModel}) — öğretim elemanınca düzenlendi`
      : info.generalEvaluationSource === 'Manual' ? 'Öğretim elemanı tarafından yazıldı' : null;

  return (
    <div id="analysis-general-evaluation" className={card}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-gray-100 dark:border-gray-800 mb-4">
        <div>
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
            <FileEdit className="w-5 h-5 text-brand-yellow" />
            <span>Sınavın Genel Değerlendirmesi</span>
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 m-0 max-w-3xl">
            Genel başarı durumu, öğrencilerin zorlandığı konular, başarılı olunan öğrenme çıktıları, eksik kalan kazanımlar ve öğretim sürecine yönelik
            iyileştirme önerileri. Yapay zeka yalnızca taslak önerir; metni düzenleyebilir, ekleme/çıkarma yapabilir veya tamamen kendiniz yazabilirsiniz.
          </p>
        </div>
        {editable && (
          <button type="button" onClick={handleGenerate} disabled={generating || saving}
            className={`${btn} bg-indigo-600 hover:bg-indigo-700 text-white shrink-0 print:hidden`}>
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {generating ? 'Taslak hazırlanıyor…' : 'Yapay Zeka ile Taslak Oluştur'}
          </button>
        )}
      </div>

      {aiError && (
        <div className="mb-3 text-xs rounded-xl px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{aiError} Değerlendirmeyi aşağıya kendiniz yazabilirsiniz.</span>
        </div>
      )}
      {aiDraft && (
        <div className="mb-3 text-xs rounded-xl px-3 py-2 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 flex items-start gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Metin yapay zeka taslağıdır ({aiDraft.model}) ve henüz kaydedilmedi. Kontrol edip gerekirse düzenleyerek "Kaydet"e basınız.</span>
        </div>
      )}

      {editable ? (
        <>
          <label htmlFor="general-evaluation-text" className="sr-only">Genel değerlendirme metni</label>
          <textarea id="general-evaluation-text" rows={12} value={text} onChange={e => setText(e.target.value)} maxLength={20000}
            placeholder="Örn. Sınavın genel başarı durumu… Öğrencilerin zorlandığı konular… Başarılı olunan öğrenme çıktıları… Eksik kalan kazanımlar… İyileştirme önerileri…"
            className="w-full rounded-2xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 p-4 text-sm leading-relaxed text-gray-800 dark:text-gray-100 print:hidden" />
          <div className="hidden print:block whitespace-pre-wrap text-sm">{text}</div>
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:hidden">
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              {sourceLabel && <>{sourceLabel}. </>}
              {info.generalEvaluationUpdatedAt && <>Son kayıt: {info.generalEvaluationUpdatedByUserName}, {fmt(info.generalEvaluationUpdatedAt)}.</>}
              {' '}{text.length.toLocaleString('tr-TR')} / 20.000 karakter
            </span>
            <button type="button" onClick={handleSave} disabled={saving || generating || (!dirty && !aiDraft)}
              className={`${btn} bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark`}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Kaydet
            </button>
          </div>
        </>
      ) : (
        <>
          {info.generalEvaluationText
            ? <div className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800 dark:text-gray-100">{info.generalEvaluationText}</div>
            : <p className="text-sm text-gray-500 dark:text-gray-400 italic m-0">Genel değerlendirme henüz yazılmadı.</p>}
          {sourceLabel && <p className="mt-3 text-[11px] text-gray-500 dark:text-gray-400 m-0">{sourceLabel}. {info.generalEvaluationUpdatedAt && `Son kayıt: ${info.generalEvaluationUpdatedByUserName}, ${fmt(info.generalEvaluationUpdatedAt)}.`}</p>}
          {info.isOwner && !info.canEditReport && (
            <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300 m-0">Rapor Bölüm Başkanlığına gönderildiği için metin kilitli. Değiştirmek için raporu geri çekiniz.</p>
          )}
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------------------------------
 * 3) Yüksek / orta / düşük başarı düzeyinden örnek kağıtlar (Teslim Gereksinimleri 6)
 * ---------------------------------------------------------------------------------------------- */

interface SamplePaper {
  group: 'high' | 'mid' | 'low';
  groupLabel: string;
  rank: number;
  studentNo: string;
  studentFullName: string;
  bookletType: string;
  rawScore: number;
  finalScore: number;
  letterGrade?: string;
  correctCount: number;
  wrongCount: number;
  emptyCount: number;
  answers: EvaluatedQuestion[];
}

interface SampleGroups {
  counts: { high: number; mid: number; low: number };
  highGroupSize: number;
  midGroupSize: number;
  lowGroupSize: number;
  highThreshold: number;
  lowThreshold: number;
  papers: SamplePaper[];
}

const GROUP_STYLE: Record<string, string> = {
  high: 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30',
  mid: 'border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30',
  low: 'border-red-300 dark:border-red-800 bg-red-50/60 dark:bg-red-950/30',
};

export const SamplePapersPanel: React.FC<{ info: ReportWorkflowInfo; maskIds: boolean }> = ({ info, maskIds }) => {
  const [counts, setCounts] = useState(info.sampleCounts || { high: 3, mid: 3, low: 3 });
  const [data, setData] = useState<SampleGroups | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openPaper, setOpenPaper] = useState<string | null>(null);

  const load = async (c = counts) => {
    setLoading(true);
    try {
      const res = await apiClient.get<SampleGroups>(`/api/exam-reports/${info.examId}/samples`, { params: c });
      setData(res.data);
      setCounts(res.data.counts);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Örnek kağıtlar yüklenemedi.'));
    } finally {
      setLoading(false);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(info.sampleCounts || counts); }, [info.examId]);

  const saveCounts = async () => {
    setSaving(true);
    try {
      await apiClient.put(`/api/exam-reports/${info.examId}/sample-counts`, counts);
      toast.success('Seçilen örnek sayıları rapora kaydedildi (Word raporu ve Bölüm Başkanlığı görünümü bu seçimi kullanır).');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Kaydedilemedi.'));
    } finally {
      setSaving(false);
    }
  };

  const maxFor = (g: 'high' | 'mid' | 'low') => data ? (g === 'high' ? data.highGroupSize : g === 'mid' ? data.midGroupSize : data.lowGroupSize) : 50;
  const mask = (p: SamplePaper, i: number) => maskIds ? { no: `OGR-${String(i + 1).padStart(3, '0')}`, name: `Öğrenci ${i + 1}` } : { no: p.studentNo, name: p.studentFullName };

  return (
    <div id="analysis-sample-papers" className={card}>
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-gray-100 dark:border-gray-800 mb-4">
        <div>
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
            <Users className="w-5 h-5 text-brand-yellow" />
            <span>Yüksek, Orta ve Düşük Başarı Düzeyinden Örnek Kağıtlar</span>
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 m-0 max-w-3xl">
            Sınava katılan öğrenciler nihai puana göre üç eşit gruba ayrılır. Her gruptan rapora kaç öğrencinin ekleneceğini siz belirlersiniz:
            yüksek gruptan en yüksek puanlılar, orta gruptan medyana en yakınlar, düşük gruptan en düşük puanlılar seçilir.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2 print:hidden">
          {(['high', 'mid', 'low'] as const).map(g => (
            <label key={g} className="text-[11px] font-bold text-gray-600 dark:text-gray-300">
              {g === 'high' ? 'Yüksek' : g === 'mid' ? 'Orta' : 'Düşük'} ({maxFor(g)})
              <input type="number" min={0} max={maxFor(g)} value={counts[g]}
                onChange={e => setCounts(prev => ({ ...prev, [g]: Math.max(0, Math.min(maxFor(g), Number(e.target.value) || 0)) }))}
                className="mt-1 block w-20 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-1.5 text-sm text-gray-800 dark:text-gray-100" />
            </label>
          ))}
          <button type="button" onClick={() => load(counts)} disabled={loading}
            className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200`}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />} Uygula
          </button>
          {info.canEditReport && (
            <button type="button" onClick={saveCounts} disabled={saving}
              className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200`}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Rapora Kaydet
            </button>
          )}
          <button type="button"
            onClick={() => downloadAuthenticatedFile(`/api/exam-reports/${info.examId}/samples/export?high=${counts.high}&mid=${counts.mid}&low=${counts.low}`, `Sinav_${info.examId}_Ornek_Kagitlar.xlsx`)
              .catch(err => toast.error(getApiErrorMessage(err, 'İndirilemedi.')))}
            className={`${btn} bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark`}>
            <Download className="w-4 h-4" /> Excel İndir
          </button>
        </div>
      </div>

      {data && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">
          Yüksek grup: puanı ≥ {data.highThreshold.toFixed(1)} ({data.highGroupSize} öğrenci) · Orta grup: {data.midGroupSize} öğrenci · Düşük grup: puanı ≤ {data.lowThreshold.toFixed(1)} ({data.lowGroupSize} öğrenci)
        </p>
      )}

      {data && data.papers.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400 italic">Seçilecek öğrenci yok.</p>}

      <div className="space-y-3">
        {data?.papers.map((p, i) => {
          const key = `${p.group}-${p.studentNo}`;
          const id = mask(p, i);
          const open = openPaper === key;
          return (
            <div key={key} className={`rounded-2xl border ${GROUP_STYLE[p.group]} p-3`}>
              <button type="button" onClick={() => setOpenPaper(open ? null : key)} aria-expanded={open}
                className="w-full flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer bg-transparent border-0 p-0">
                <span className="text-sm font-bold text-gray-800 dark:text-gray-100">
                  {p.groupLabel} · #{p.rank} · {id.no} {id.name}
                </span>
                <span className="text-xs text-gray-600 dark:text-gray-300">
                  Puan <strong>{p.finalScore.toFixed(1)}</strong> ({p.letterGrade}) · Kitapçık {p.bookletType} · D/Y/B {p.correctCount}/{p.wrongCount}/{p.emptyCount} · {open ? 'Cevapları gizle' : 'Cevapları göster'}
                </span>
              </button>
              {(open) && (
                <div className="mt-3 grid grid-cols-5 sm:grid-cols-10 lg:grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5">
                  {p.answers.map(a => (
                    <div key={a.questionNumber}
                      title={`S${a.questionNumber}: verilen ${a.givenAnswer || '-'}, doğru ${a.correctAnswer || '-'}, puan ${a.earnedScore}`}
                      className={`rounded-lg px-1.5 py-1 text-center text-[11px] font-semibold border ${
                        a.isCorrect ? 'bg-emerald-100 border-emerald-300 text-emerald-800 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-200'
                        : a.isEmpty ? 'bg-gray-100 border-gray-300 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        : 'bg-red-100 border-red-300 text-red-800 dark:bg-red-950 dark:border-red-800 dark:text-red-200'}`}>
                      <div>S{a.questionNumber}</div>
                      <div>{a.isEmpty ? 'Boş' : a.givenAnswer}{!a.isCorrect && !a.isEmpty && a.correctAnswer ? ` → ${a.correctAnswer}` : ''}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------------------------------------
 * 4) Soru kitapçıkları (Teslim Gereksinimleri 3)
 * ---------------------------------------------------------------------------------------------- */

interface ExamDocumentItem {
  id: number;
  bookletType: string;
  fileName: string;
  sizeBytes: number;
  uploadedByUserName: string;
  uploadedAt: string;
}

export const QuestionBookletPanel: React.FC<{ info: ReportWorkflowInfo }> = ({ info }) => {
  const [docs, setDocs] = useState<ExamDocumentItem[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [booklet, setBooklet] = useState('A');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await apiClient.get<ExamDocumentItem[]>(`/api/exam-reports/${info.examId}/documents`);
      setDocs(res.data);
    } catch { /* yetkisiz veya yok */ }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [info.examId]);

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('bookletType', booklet);
    try {
      await apiClient.post(`/api/exam-reports/${info.examId}/documents`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Soru kitapçığı yüklendi.');
      setFile(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Yüklenemedi.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (d: ExamDocumentItem) => {
    if (!(await sdsConfirm({ title: 'Belge silinsin mi?', message: `${d.fileName} silinecek.`, confirmText: 'Sil', variant: 'danger' }))) return;
    try {
      await apiClient.delete(`/api/exam-reports/documents/${d.id}`);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Silinemedi.'));
    }
  };

  return (
    <div id="analysis-question-booklets" className={`${card} print:hidden`}>
      <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
        <FileText className="w-5 h-5 text-brand-yellow" />
        <span>Soru Kitapçıkları</span>
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-300 mb-4">Sınavın soru kitapçıkları (PDF, Word, ODT, RTF, TXT veya görsel; en fazla 20 MB).</p>

      {docs.length === 0 && <p className="text-sm text-gray-500 dark:text-gray-400 italic mb-3">Henüz soru kitapçığı yüklenmedi.</p>}
      <ul className="space-y-2 mb-4 list-none p-0">
        {docs.map(d => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 dark:border-gray-800 px-3 py-2 text-sm">
            <span className="text-gray-800 dark:text-gray-100"><strong>{d.bookletType} kitapçığı:</strong> {d.fileName} <span className="text-xs text-gray-500">({Math.round(d.sizeBytes / 1024)} KB, {d.uploadedByUserName}, {fmt(d.uploadedAt)})</span></span>
            <span className="flex gap-2">
              <button type="button" onClick={() => downloadAuthenticatedFile(`/api/exam-reports/documents/${d.id}`, d.fileName).catch(err => toast.error(getApiErrorMessage(err, 'İndirilemedi.')))}
                className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200`}>
                <Download className="w-4 h-4" /> İndir
              </button>
              {info.canEditReport && (
                <button type="button" onClick={() => remove(d)} aria-label={`${d.fileName} sil`}
                  className={`${btn} bg-white dark:bg-gray-900 ring-1 ring-red-300 dark:ring-red-800 text-red-600 dark:text-red-400`}>
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>

      {info.isOwner && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">
            Kitapçık
            <select value={booklet} onChange={e => setBooklet(e.target.value)}
              className="mt-1 block rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-1.5 text-sm text-gray-800 dark:text-gray-100">
              {['A', 'B', 'C', 'D', 'E'].map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">
            Dosya
            <input type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.png,.jpg,.jpeg,.webp" onChange={e => setFile(e.target.files?.[0] || null)}
              className="mt-1 block text-sm text-gray-700 dark:text-gray-200" />
          </label>
          <button type="button" onClick={upload} disabled={!file || busy}
            className={`${btn} bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />} Yükle
          </button>
        </div>
      )}
    </div>
  );
};
