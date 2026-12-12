import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X, Link2 } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '../api/client';
import type { GradeComponent } from '../types';

/** Sistemde değerlendirilmiş ek bileşen sınavı (proje, quiz, ödev, uygulama) ve öğrenci notları. */
interface ComponentSource {
  examId: number;
  title: string;
  examType: number;
  examDate: string;
  attendedCount: number;
  scores: Record<string, number | null>;
}

export interface ComponentStudent {
  studentNo: string;
  studentFullName: string;
  rawScore: number;
  absent: boolean;
  componentScores?: Record<string, number | null | undefined>;
}

interface Props {
  open: boolean;
  onClose: () => void;
  examName: string;
  courseId: number;
  students: ComponentStudent[];
  initialComponents: GradeComponent[];
  onApply: (components: GradeComponent[], scores: Record<string, Record<string, number | undefined>>) => void;
}

const PRESETS = ['Proje', 'Ödev', 'Uygulama', 'Kısa Sınav (Quiz)'];
const TYPE_NAMES: Record<number, string> = { 5: 'Kısa Sınav (Quiz)', 6: 'Proje', 7: 'Ödev', 8: 'Uygulama' };

interface Row extends GradeComponent { key: string }

let keySeq = 0;
const newKey = () => `c${++keySeq}`;

const parseNum = (v: string) => {
  const n = Number(v.replace(',', '.'));
  return v.trim() === '' || !Number.isFinite(n) ? undefined : n;
};

export const GradeComponentsModal: React.FC<Props> = ({ open, onClose, examName, courseId, students, initialComponents, onApply }) => {
  const [rows, setRows] = useState<Row[]>([]);
  // drafts[studentNo][rowKey] = metin
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [sources, setSources] = useState<ComponentSource[]>([]);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [pasteTarget, setPasteTarget] = useState<string>('');
  const [pasteText, setPasteText] = useState('');
  const [pasteResult, setPasteResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const initRows: Row[] = initialComponents.length > 0
      ? initialComponents.map(c => ({ ...c, key: newKey() }))
      : [{ key: newKey(), name: 'Proje', weight: 20 }];
    setRows(initRows);
    const d: Record<string, Record<string, string>> = {};
    students.forEach(s => {
      d[s.studentNo] = {};
      initRows.forEach(r => {
        const v = s.componentScores?.[r.name];
        d[s.studentNo][r.key] = v === undefined || v === null ? '' : String(v);
      });
    });
    setDrafts(d);
    setPasteTarget(initRows[0]?.key ?? '');
    setPasteText('');
    setPasteResult(null);
    setError(null);
    setSourcesError(null);
    apiClient.get<ComponentSource[]>(`/api/exam-wizard/component-sources/${courseId}`)
      .then(res => setSources(res.data || []))
      .catch(err => setSourcesError(getApiErrorMessage(err, 'Sistemdeki bileşen sınavları alınamadı.')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const totalWeight = rows.reduce((a, r) => a + (Number(r.weight) || 0), 0);
  const examPart = 100 - totalWeight;
  const attended = useMemo(() => students.filter(s => !s.absent), [students]);

  if (!open) return null;

  const updateRow = (key: string, patch: Partial<Row>) => setRows(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));

  const addRow = () => {
    const used = new Set(rows.map(r => r.name));
    const name = PRESETS.find(p => !used.has(p)) ?? `Bileşen ${rows.length + 1}`;
    const key = newKey();
    setRows(prev => [...prev, { key, name, weight: 10 }]);
    if (!pasteTarget) setPasteTarget(key);
  };

  const removeRow = (key: string) => {
    setRows(prev => prev.filter(r => r.key !== key));
    if (pasteTarget === key) setPasteTarget(rows.find(r => r.key !== key)?.key ?? '');
  };

  // Sistemdeki bir bileşen sınavına bağlanınca o sütun sınavın notlarıyla doldurulur
  const linkSource = (key: string, examIdStr: string) => {
    const examId = examIdStr ? Number(examIdStr) : undefined;
    const src = sources.find(s => s.examId === examId);
    updateRow(key, { sourceExamId: examId, ...(src ? { name: rows.find(r => r.key === key)?.name || TYPE_NAMES[src.examType] || src.title } : {}) });
    if (!src) return;
    setDrafts(prev => {
      const copy = { ...prev };
      students.forEach(s => {
        const v = src.scores[s.studentNo];
        copy[s.studentNo] = { ...copy[s.studentNo], [key]: v === null || v === undefined ? '' : String(v) };
      });
      return copy;
    });
  };

  const fillColumn = (key: string, value: string) => {
    if (value.trim() === '') return;
    setDrafts(prev => {
      const copy = { ...prev };
      attended.forEach(s => { copy[s.studentNo] = { ...copy[s.studentNo], [key]: value.trim() }; });
      return copy;
    });
  };

  // Excel'den kopyalanan "Öğrenci No  Not" satırlarını seçili bileşen sütununa aktarır
  const handlePaste = () => {
    if (!pasteTarget) return;
    const byNo = new Map(students.map(s => [s.studentNo.trim(), s]));
    const updates: Record<string, string> = {};
    const unmatched: string[] = [];
    pasteText.split(/\r?\n/).forEach(line => {
      const t = line.trim();
      if (!t) return;
      const parts = (/[\t;]/.test(t) ? t.split(/[\t;]+/) : t.split(/\s+/)).map(x => x.trim()).filter(Boolean);
      const no = parts.find(x => /^\d{5,}$/.test(x));
      const score = parseNum(parts[parts.length - 1] ?? '');
      if (!no || parts.length < 2 || score === undefined) return;
      const st = byNo.get(no);
      if (!st || st.absent) { unmatched.push(no); return; }
      updates[st.studentNo] = String(Math.min(100, Math.max(0, score)));
    });
    setDrafts(prev => {
      const copy = { ...prev };
      Object.entries(updates).forEach(([no, v]) => { copy[no] = { ...copy[no], [pasteTarget]: v }; });
      return copy;
    });
    const n = Object.keys(updates).length;
    setPasteResult(`${n} öğrencinin notu aktarıldı.` + (unmatched.length ? ` Eşleşmeyen / sınava girmeyen: ${unmatched.slice(0, 6).join(', ')}${unmatched.length > 6 ? '…' : ''}` : ''));
  };

  const previewOf = (s: ComponentStudent) => {
    let total = s.rawScore * examPart / 100;
    rows.forEach(r => { total += (parseNum(drafts[s.studentNo]?.[r.key] ?? '') ?? 0) * (Number(r.weight) || 0) / 100; });
    return Math.round(total * 100) / 100;
  };

  const handleApply = () => {
    const names = rows.map(r => r.name.trim());
    if (names.some(n => !n)) return setError('Her bileşene bir ad verin.');
    if (new Set(names.map(n => n.toLocaleLowerCase('tr'))).size !== names.length) return setError('Bileşen adları birbirinden farklı olmalı.');
    if (rows.some(r => !(Number(r.weight) > 0))) return setError('Her bileşenin ağırlığı en az %1 olmalı.');
    if (totalWeight > 90) return setError(`Bileşenlerin toplamı %${totalWeight}; sınavın en az %10 ağırlığı kalmalı (toplam en fazla %90).`);
    for (const s of attended) {
      for (const r of rows) {
        const raw = drafts[s.studentNo]?.[r.key] ?? '';
        const v = parseNum(raw);
        if (raw.trim() !== '' && (v === undefined || v < 0 || v > 100)) {
          return setError(`${s.studentNo} ${s.studentFullName}: ${r.name} notu 0–100 arasında olmalı.`);
        }
      }
    }
    const comps: GradeComponent[] = rows.map(r => ({ name: r.name.trim(), weight: Number(r.weight), sourceExamId: r.sourceExamId }));
    const scores: Record<string, Record<string, number | undefined>> = {};
    students.forEach(s => {
      scores[s.studentNo] = {};
      rows.forEach(r => { scores[s.studentNo][r.name.trim()] = s.absent ? undefined : parseNum(drafts[s.studentNo]?.[r.key] ?? ''); });
    });
    onApply(comps, scores);
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="components-modal-title" className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-4xl w-full p-6 border border-gray-200 dark:border-gray-800 max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <h3 id="components-modal-title" className="text-base font-bold text-brand-dark dark:text-white m-0">{examName}: Sınav + Ek Bileşenler</h3>
          <button type="button" onClick={onClose} aria-label="Kapat" className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-300 m-0 mb-3">
          {examName} notuna katılacak bileşenleri ve ağırlıklarını girin. Notları elle, Excel'den yapıştırarak ya da sistemde değerlendirdiğiniz bir quiz/proje sınavına bağlayarak doldurabilirsiniz.
        </p>

        <div className="flex-1 overflow-y-auto pr-1">
          {/* Bileşen satırları */}
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
            <div className="flex items-center gap-3 px-3 py-2 bg-amber-50 dark:bg-amber-950/30 text-xs font-bold text-amber-900 dark:text-amber-200">
              <span className="flex-1">{examName} sınavı (optik)</span>
              <span className={examPart < 10 ? 'text-red-600' : ''}>%{examPart}</span>
            </div>
            {rows.map(r => (
              <div key={r.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <input
                  list="grade-component-presets"
                  aria-label="Bileşen adı"
                  value={r.name}
                  onChange={ev => updateRow(r.key, { name: ev.target.value })}
                  className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-bold outline-none focus:border-brand-yellow"
                />
                <select
                  aria-label={`${r.name} notlarının kaynağı`}
                  value={r.sourceExamId ?? ''}
                  onChange={ev => linkSource(r.key, ev.target.value)}
                  className="min-w-[200px] px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs outline-none focus:border-brand-yellow"
                >
                  <option value="">Notları elle / Excel'den gir</option>
                  {sources.map(s => (
                    <option key={s.examId} value={s.examId}>
                      Sistemden al: {s.title} ({new Date(s.examDate).toLocaleDateString('tr-TR')}, {s.attendedCount} öğr.)
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-gray-500">%</span>
                  <input
                    type="number" min={1} max={90} step={5}
                    aria-label={`${r.name} ağırlığı`}
                    value={r.weight}
                    onChange={ev => updateRow(r.key, { weight: Number(ev.target.value) })}
                    className="w-16 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-bold text-right outline-none focus:border-brand-yellow"
                  />
                </div>
                <button type="button" onClick={() => removeRow(r.key)} aria-label={`${r.name} bileşenini kaldır`} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <button type="button" onClick={addRow} disabled={rows.length >= 6} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 text-xs font-bold hover:bg-indigo-100 disabled:opacity-50 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Bileşen ekle
              </button>
              <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                {examName} notu = Sınav × %{examPart}{rows.map(r => ` + ${r.name || '?'} × %${r.weight || 0}`).join('')}
              </span>
            </div>
          </div>
          <datalist id="grade-component-presets">
            {PRESETS.map(p => <option key={p} value={p} />)}
          </datalist>
          {sourcesError && <p className="m-0 mt-1 text-[11px] text-amber-700">{sourcesError}</p>}
          {sources.length === 0 && !sourcesError && (
            <p className="m-0 mt-1.5 text-[11px] text-gray-500 dark:text-gray-400 flex items-center gap-1">
              <Link2 className="w-3 h-3" /> Ders sayfasındaki "Ek değerlendirme bileşenleri"nden bir quiz/proje değerlendirirseniz, notlarını buradan tek tıkla bağlayabilirsiniz.
            </p>
          )}

          {/* Excel'den yapıştırma */}
          {rows.length > 0 && (
            <details className="mt-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/40">
              <summary className="px-3 py-2 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer select-none">Excel'den not yapıştır</summary>
              <div className="px-3 pb-3">
                <div className="flex flex-wrap items-center gap-2 mb-2 text-[11px] text-gray-500 dark:text-gray-400">
                  <span>Hangi bileşenin notları?</span>
                  <select aria-label="Yapıştırılacak bileşen" value={pasteTarget} onChange={ev => setPasteTarget(ev.target.value)} className="px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold">
                    {rows.map(r => <option key={r.key} value={r.key}>{r.name || '?'}</option>)}
                  </select>
                  <span>Excel'de öğrenci no ve not sütunlarını kopyalayıp yapıştırın.</span>
                </div>
                <textarea
                  id="component-paste-input"
                  value={pasteText}
                  onChange={ev => setPasteText(ev.target.value)}
                  rows={3}
                  placeholder={'123456789\t85\n987654321\t70'}
                  className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono outline-none focus:border-brand-yellow"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={handlePaste} disabled={!pasteText.trim()} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer">Notları Aktar</button>
                  {pasteResult && <span className="text-[11px] font-semibold text-indigo-800 dark:text-indigo-200">{pasteResult}</span>}
                </div>
              </div>
            </details>
          )}

          {/* Öğrenci notları tablosu */}
          {rows.length > 0 && (
            <div className="mt-3 border border-gray-200 dark:border-gray-800 rounded-xl overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 dark:bg-gray-800 font-bold text-gray-600 dark:text-gray-300">
                  <tr>
                    <th className="px-3 py-2">Öğrenci</th>
                    <th className="px-3 py-2 text-right">Sınav</th>
                    {rows.map(r => (
                      <th key={r.key} className="px-2 py-2 text-right whitespace-nowrap">
                        {r.name || '?'} <span className="text-gray-400">%{r.weight || 0}</span>
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right whitespace-nowrap" title="Bonus hariç">{examName} notu</th>
                  </tr>
                  <tr className="bg-white dark:bg-gray-900 font-normal">
                    <td className="px-3 py-1 text-[11px] text-gray-400" colSpan={2}>Tümüne aynı not:</td>
                    {rows.map(r => (
                      <td key={r.key} className="px-2 py-1 text-right">
                        <input
                          type="number" min={0} max={100}
                          aria-label={`Tüm öğrencilere aynı ${r.name} notu`}
                          placeholder="—"
                          onKeyDown={ev => { if (ev.key === 'Enter') fillColumn(r.key, (ev.target as HTMLInputElement).value); }}
                          onBlur={ev => { fillColumn(r.key, ev.target.value); ev.target.value = ''; }}
                          className="w-16 px-1.5 py-0.5 rounded border border-dashed border-gray-300 dark:border-gray-700 bg-transparent text-right outline-none focus:border-brand-yellow"
                        />
                      </td>
                    ))}
                    <td />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {students.map(s => (
                    <tr key={s.studentNo} className={s.absent ? 'opacity-50' : ''}>
                      <td className="px-3 py-1.5">
                        <div className="font-bold">{s.studentFullName}</div>
                        <div className="font-mono text-[10px] text-gray-400">{s.studentNo}</div>
                      </td>
                      <td className="px-3 py-1.5 text-right">{s.absent ? 'G' : s.rawScore}</td>
                      {rows.map(r => (
                        <td key={r.key} className="px-2 py-1.5 text-right">
                          {s.absent ? <span className="text-gray-400">-</span> : (
                            <input
                              type="number" min={0} max={100}
                              aria-label={`${s.studentFullName} ${r.name} notu`}
                              value={drafts[s.studentNo]?.[r.key] ?? ''}
                              placeholder="girilmedi"
                              onChange={ev => setDrafts(prev => ({ ...prev, [s.studentNo]: { ...prev[s.studentNo], [r.key]: ev.target.value } }))}
                              className="w-16 px-1.5 py-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-right outline-none focus:border-brand-yellow placeholder:text-amber-500 placeholder:text-[10px]"
                            />
                          )}
                        </td>
                      ))}
                      <td className="px-3 py-1.5 text-right font-bold text-brand-dark dark:text-white">{s.absent ? 'G' : previewOf(s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-gray-400 mt-2 m-0">Girilmeyen bileşen notu 0 sayılır; kesinleştirmeden önce ayrıca hatırlatılır. Bonus puanlar bu tabloya dahil değildir.</p>
        </div>

        {error && (
          <div role="alert" className="mt-3 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">{error}</div>
        )}

        <div className="flex justify-end gap-2 mt-4">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 cursor-pointer">Vazgeç</button>
          <button type="button" onClick={handleApply} disabled={rows.length === 0} className="px-4 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover disabled:opacity-50 text-brand-dark text-xs font-extrabold cursor-pointer">Uygula</button>
        </div>
      </div>
    </div>
  );
};
