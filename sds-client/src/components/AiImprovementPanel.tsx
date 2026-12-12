import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles, Check, Pencil, Loader2 } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '../api/client';
import { toast, sdsConfirm } from './SdsToast';

/**
 * Yönerge Bölüm 4 – Yapay zekâ destekli iyileştirme önerileri.
 * Öneriler GERÇEK sınav istatistiklerinden (soru başarı oranı, en çok seçilen yanlış şık, ilişkili ÖÇ) üretilir.
 * AI yalnızca öneride bulunur; öğretim elemanı öneriyi kabul eder, düzenler veya kendi değerlendirmesini yazar.
 * Yapay zekâya öğrenci kimliği gönderilmez (yalnızca toplu, kimliksiz istatistikler).
 */

interface QuestionRate {
  questionNumber: number;
  successPercentage: number;
  isCancelled: boolean;
  discriminationIndex?: number;
}

type Distribution = Record<string, { selectionCount: number; percentage: number }>;

interface Distractor {
  questionNumber: number;
  correctOption: string;
  optionDistributions: Distribution;
  booklets?: Array<{ bookletType: string; correctOption: string; totalResponses: number; optionDistributions: Distribution }>;
}

const qNumOf = (ref: string) => {
  const m = /(\d+)/.exec(ref || '');
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

/**
 * Soru başına tek kart gösterilir: öğretim elemanının kabul ettiği/düzenlediği öneri varsa o,
 * yoksa en yeni öneri (eski sürümlerde biriken kopyalar gizlenir).
 */
const onePerQuestion = (list: Recommendation[]): Recommendation[] => {
  const byRef = new Map<string, Recommendation>();
  const rank = (r: Recommendation) => (r.status === 'Suggested' ? 0 : 1);
  list.forEach(r => {
    const key = r.questionReference || 'Genel';
    const cur = byRef.get(key);
    if (!cur || rank(r) > rank(cur) || (rank(r) === rank(cur) && new Date(r.createdAt) > new Date(cur.createdAt))) {
      byRef.set(key, r);
    }
  });
  return [...byRef.values()].sort((a, b) => qNumOf(a.questionReference) - qNumOf(b.questionReference));
};

const FALLBACK_LABEL_PREFIX = 'Kural tabanlı';

const successTone = (pct: number) =>
  pct >= 60 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
    : pct >= 40 ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
    : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300';

interface OutcomeItem {
  code: string;
  description: string;
  questionNumbers: number[];
}

interface Recommendation {
  id: number;
  examTitle: string;
  questionReference: string;
  outcomeCode: string;
  successRate: number;
  recommendationText: string;
  instructorActionNote?: string | null;
  status: string;
  aiModelVersion: string;
  updatedByUserName?: string | null;
  createdAt: string;
}

interface Props {
  courseCode: string;
  courseName: string;
  examTitle: string;
  classAverage: number;
  questionRates: QuestionRate[];
  distractors: Distractor[];
  outcomes: OutcomeItem[];
  canEdit: boolean;
}

export const AiImprovementPanel: React.FC<Props> = ({
  courseCode, courseName, examTitle, classAverage, questionRates, distractors, outcomes, canEdit
}) => {
  const [items, setItems] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftNote, setDraftNote] = useState('');

  const fetchItems = useCallback(
    () => apiClient
      .get<Recommendation[]>('/api/exam-wizard/ai-improvements', { params: { courseCode, examTitle } })
      .then(res => onePerQuestion((res.data || []).filter(r => r.examTitle === examTitle)))
      .catch(() => [] as Recommendation[]),
    [courseCode, examTitle]
  );

  useEffect(() => {
    let alive = true;
    fetchItems().then(list => {
      if (!alive) return;
      setItems(list);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [fetchItems]);

  const load = async () => {
    setItems(await fetchItems());
  };

  const handleGenerate = async () => {
    if (items.length > 0) {
      const ok = await sdsConfirm({
        title: 'Öneriler yenilensin mi?',
        message: 'Bu sınavın mevcut önerileri yenileriyle değiştirilir (altına eklenmez). Kabul ettiğiniz veya düzenlediğiniz öneriler korunur.',
        confirmText: 'Önerileri Yenile'
      });
      if (!ok) return;
    }
    setGenerating(true);
    try {
      const questionStats = questionRates
        .filter(q => !q.isCancelled)
        .map(q => {
          const d = distractors.find(x => x.questionNumber === q.questionNumber);
          const booklets = d
            ? (d.booklets && d.booklets.length > 0
                ? d.booklets
                : [{ bookletType: '', correctOption: d.correctOption, totalResponses: 0, optionDistributions: d.optionDistributions }])
            : [];
          const multi = booklets.length > 1;
          // Kitapçık bazında en çok seçilen yanlış şık ve şık dağılımı özeti (yalnızca toplu, kimliksiz oranlar)
          const wrongPicks: string[] = [];
          const summaries: string[] = [];
          let emptyCount = 0;
          let total = 0;
          booklets.forEach(b => {
            const prefix = multi ? `${b.bookletType} kitapçığı ` : '';
            const opts = Object.entries(b.optionDistributions);
            const wrong = opts
              .filter(([opt]) => opt !== 'Empty' && opt !== b.correctOption)
              .sort((x, y) => y[1].selectionCount - x[1].selectionCount)[0];
            if (wrong && wrong[1].selectionCount > 0) wrongPicks.push(`${prefix}${wrong[0]} (%${wrong[1].percentage})`.trim());
            summaries.push(`${prefix}(doğru ${b.correctOption}): ${opts.map(([o, v]) => `${o === 'Empty' ? 'Boş' : o} %${v.percentage}`).join(', ')}`.trim());
            emptyCount += b.optionDistributions['Empty']?.selectionCount ?? 0;
            total += opts.reduce((acc, [, v]) => acc + v.selectionCount, 0);
          });
          const qOutcomes = outcomes.filter(o => o.questionNumbers.includes(q.questionNumber)).map(o => o.code);
          return {
            questionNumber: q.questionNumber,
            correctRate: q.successPercentage,
            outcomeCode: qOutcomes.length > 0 ? qOutcomes.join(', ') : undefined,
            mostSelectedWrongOption: wrongPicks.length > 0 ? wrongPicks.join('; ') : undefined,
            optionSummary: summaries.length > 0 ? summaries.join(' | ') : undefined,
            discriminationIndex: q.discriminationIndex,
            emptyRate: total > 0 ? Math.round((emptyCount / total) * 1000) / 10 : undefined
          };
        });

      const res = await apiClient.post<{ generatedCount: number; keptCount: number; usedFallback: boolean }>('/api/exam-wizard/ai-improvements', {
        courseCode,
        courseName,
        examTitle,
        classAverage,
        questionStats,
        outcomes: outcomes.map(o => ({ id: o.code, description: o.description }))
      });
      const kept = res.data?.keptCount ? ` Kabul ettiğiniz/düzenlediğiniz ${res.data.keptCount} öneri korundu.` : '';
      if (res.data?.usedFallback) {
        toast.success(`${res.data.generatedCount} soru için öneri hazırlandı. Yapay zekâ bazı sorular için yanıt vermediğinden bu soruların önerileri istatistiklerden kural tabanlı üretildi.${kept}`);
      } else {
        toast.success(`${res.data?.generatedCount ?? 0} soru için öneri üretildi.${kept}`);
      }
      await load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'İyileştirme önerisi üretilemedi.'));
    } finally {
      setGenerating(false);
    }
  };

  const save = async (id: number, payload: { status: string; recommendationText?: string; instructorActionNote?: string }) => {
    try {
      await apiClient.put(`/api/exam-wizard/ai-improvements/${id}`, payload);
      setEditingId(null);
      await load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Öneri güncellenemedi.'));
    }
  };

  return (
    <div id="analysis-tour-ai-improvements" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8 print:hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <h3 className="text-base font-bold text-brand-dark dark:text-white m-0 flex items-center space-x-2">
            <Sparkles className="w-5 h-5 text-purple-500" />
            <span>Yapay Zekâ Destekli İyileştirme Önerileri</span>
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 m-0">
            Sınavdaki her soru için, o sorunun başarı oranı, ayırt ediciliği ve şık tercihlerinden ayrı bir öneri üretilir. Yeniden üretmek mevcut önerilerin yerine geçer. Yapay zekâ yalnızca öneride bulunur; notları değiştirmez, nihai karar öğretim elemanınındır.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || questionRates.length === 0}
            className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-md flex items-center space-x-1.5 cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{generating ? 'Öneriler üretiliyor...' : items.length > 0 ? 'Önerileri Yenile' : 'Öneri Üret'}</span>
          </button>
        )}
      </div>

      {loading ? (
        <p className="text-xs text-gray-500">Yükleniyor...</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">Bu sınav için henüz iyileştirme önerisi üretilmedi.</p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {items.map(item => (
            <div key={item.id} className="p-4 rounded-2xl border border-purple-200 dark:border-purple-900/60 bg-purple-50/40 dark:bg-purple-950/20 text-xs flex flex-col">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className="px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-900 font-bold">{item.questionReference || 'Genel'}</span>
                {item.outcomeCode && <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 font-bold">{item.outcomeCode}</span>}
                <span className={`px-2 py-0.5 rounded font-bold ${successTone(Number(item.successRate))}`}>Başarı %{Number(item.successRate).toFixed(1)}</span>
                <span className={`ml-auto px-2 py-0.5 rounded font-bold ${
                  item.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' : item.status === 'Modified' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700'
                }`}>
                  {item.status === 'Approved' ? 'Kabul edildi' : item.status === 'Modified' ? 'Düzenlendi' : 'Öneri'}
                </span>
              </div>

              {editingId === item.id ? (
                <div className="space-y-2">
                  <textarea value={draftText} onChange={e => setDraftText(e.target.value)} rows={3}
                    className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
                  <textarea value={draftNote} onChange={e => setDraftNote(e.target.value)} rows={2}
                    placeholder="Kendi değerlendirmeniz / alınacak önlem (MÜDEK sürekli iyileştirme kaydı)"
                    className="w-full p-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900" />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => save(item.id, { status: 'Modified', recommendationText: draftText, instructorActionNote: draftNote })}
                      className="px-3 py-1.5 rounded-lg bg-brand-yellow text-brand-dark font-bold cursor-pointer">Kaydet</button>
                    <button type="button" onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 rounded-lg border border-gray-300 font-bold cursor-pointer">Vazgeç</button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-gray-800 dark:text-gray-100 m-0">{item.recommendationText}</p>
                  {item.instructorActionNote && (
                    <p className="mt-1.5 text-gray-600 dark:text-gray-300 m-0"><strong>Öğretim elemanı notu:</strong> {item.instructorActionNote}</p>
                  )}
                  <div className="mt-auto pt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    {item.aiModelVersion?.startsWith(FALLBACK_LABEL_PREFIX) && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold" title="Yapay zekâ bu soru için yanıt vermedi; öneri istatistiklerden üretildi.">Kural tabanlı</span>
                    )}
                    {item.status !== 'Suggested' && item.updatedByUserName && <span>{item.updatedByUserName}</span>}
                    {canEdit && (
                      <span className="ml-auto flex gap-2">
                        {item.status !== 'Approved' && (
                          <button type="button" onClick={() => save(item.id, { status: 'Approved' })}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1 cursor-pointer">
                            <Check className="w-3.5 h-3.5" /> Kabul Et
                          </button>
                        )}
                        <button type="button" onClick={() => { setEditingId(item.id); setDraftText(item.recommendationText); setDraftNote(item.instructorActionNote || ''); }}
                          className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-gray-700 font-bold flex items-center gap-1 cursor-pointer">
                          <Pencil className="w-3.5 h-3.5" /> Düzenle / Değerlendirme Yaz
                        </button>
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
