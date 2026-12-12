import React, { useState } from 'react';
import { Award, ChevronDown, ChevronUp, TrendingDown, TrendingUp, Target, Layers } from 'lucide-react';

/**
 * Öğrenme Çıktıları (ÖÇ) Başarı Değerlendirmesi (Yönerge Bölüm 5.3).
 * Her ÖÇ'nün başarısı, onu ölçen soruların sınıf başarısının, sorudan o ÖÇ'ye düşen puanla ağırlıklandırılmış ortalamasıdır.
 * Ekranda formül metni yerine: büyük başarı oranı + yorum, soruların renkli rozetleri ve istenirse açılan hesap tablosu.
 */

export interface OutcomeQuestionContribution {
  questionNumber: number;
  successPercentage: number;
  questionMaxPoint: number;
  weightPercentage: number;
  sharePoint: number;
}

export interface OutcomeAnalysisItem {
  outcomeId?: number;
  code: string;
  description: string;
  measuredQuestionCount: number;
  totalMaxScore: number;
  successPercentage: number;
  evaluatedStudentCount: number;
  status: string;
  questionNumbers: number[];
  calculationFormula: string;
  questionBreakdown?: OutcomeQuestionContribution[];
}

interface Props {
  outcomes: OutcomeAnalysisItem[];
}

// Yorum bantları (yalnızca okuma kolaylığı içindir; notlandırmayı etkilemez).
const HIGH = 70;
const MID = 50;

const fmt = (n: number, digits = 1) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: digits });

const band = (pct: number) =>
  pct >= HIGH
    ? { label: 'Hedefe ulaşıldı', text: 'text-emerald-700 dark:text-emerald-300', bar: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300', border: 'border-l-emerald-500' }
    : pct >= MID
    ? { label: 'Kısmen ulaşıldı', text: 'text-amber-700 dark:text-amber-300', bar: 'bg-amber-500', chip: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300', border: 'border-l-amber-500' }
    : { label: 'Gelişime açık', text: 'text-rose-700 dark:text-rose-300', bar: 'bg-rose-500', chip: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300', border: 'border-l-rose-500' };

const questionChip = (pct: number) =>
  pct >= HIGH
    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-900 dark:text-emerald-300'
    : pct >= MID
    ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/50 dark:border-amber-900 dark:text-amber-300'
    : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-900 dark:text-rose-300';

const OutcomeCard: React.FC<{ lo: OutcomeAnalysisItem }> = ({ lo }) => {
  const [open, setOpen] = useState(false);
  const b = band(lo.successPercentage);
  const breakdown = (lo.questionBreakdown ?? []).slice().sort((x, y) => x.questionNumber - y.questionNumber);
  const weakest = breakdown.length > 1 ? breakdown.reduce((a, c) => (c.successPercentage < a.successPercentage ? c : a)) : null;

  return (
    <div className={`rounded-2xl border border-gray-200 dark:border-gray-800 border-l-4 ${b.border} bg-white dark:bg-gray-900 shadow-sm`}>
      <div className="p-4 flex flex-col lg:flex-row gap-4">
        {/* Sol: ÖÇ bilgisi ve ölçen sorular */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-extrabold text-xs shrink-0">{lo.code}</span>
            <p className="m-0 text-sm font-semibold text-gray-800 dark:text-gray-100 leading-snug">{lo.description}</p>
          </div>
          <div className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">
            {lo.measuredQuestionCount} soru ölçüyor · bu ÖÇ'ye düşen toplam <strong>{fmt(lo.totalMaxScore, 2)} puan</strong>
            {weakest && <> · en zayıf soru <strong className="text-rose-600 dark:text-rose-400">S{weakest.questionNumber} (%{fmt(weakest.successPercentage)})</strong></>}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {(breakdown.length > 0 ? breakdown : lo.questionNumbers.map(q => ({ questionNumber: q, successPercentage: NaN, weightPercentage: 100 } as OutcomeQuestionContribution))).map(q => (
              <span key={q.questionNumber}
                className={`px-2 py-1 rounded-lg border text-[11px] font-bold ${Number.isNaN(q.successPercentage) ? 'bg-gray-50 border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300' : questionChip(q.successPercentage)}`}
                title={Number.isNaN(q.successPercentage) ? undefined : `Soru ${q.questionNumber}: sınıf başarısı %${fmt(q.successPercentage)}${q.weightPercentage < 100 ? `; puanının %${fmt(q.weightPercentage, 2)}'i bu ÖÇ'ye sayılır` : ''}`}>
                S{q.questionNumber}
                {!Number.isNaN(q.successPercentage) && <span className="font-semibold opacity-80"> · %{fmt(q.successPercentage, 0)}</span>}
                {q.weightPercentage < 100 && <span className="ml-1 px-1 rounded bg-white/70 dark:bg-black/30 text-[10px]" title="Soru birden fazla ÖÇ ile eşleşti; puanının bu kadarı bu ÖÇ'ye sayılır">pay %{fmt(q.weightPercentage, 0)}</span>}
              </span>
            ))}
          </div>
        </div>

        {/* Sağ: büyük başarı oranı */}
        <div className="lg:w-56 shrink-0 flex flex-col justify-center">
          <div className="flex items-baseline justify-between">
            <span className={`text-3xl font-extrabold ${b.text}`}>%{fmt(lo.successPercentage)}</span>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${b.chip}`}>{b.label}</span>
          </div>
          <div className="relative mt-2 h-2.5 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
            <div className={`h-full rounded-full ${b.bar}`} style={{ width: `${Math.min(100, lo.successPercentage)}%` }} />
            <div className="absolute top-0 bottom-0 w-px bg-gray-500/60" style={{ left: `${MID}%` }} title={`%${MID}`} />
            <div className="absolute top-0 bottom-0 w-px bg-gray-500/60" style={{ left: `${HIGH}%` }} title={`%${HIGH}`} />
          </div>
          {breakdown.length > 0 && (
            <button type="button" onClick={() => setOpen(o => !o)}
              className="mt-2 self-start text-[11px] font-bold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 cursor-pointer hover:underline">
              {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {open ? 'Hesaplamayı gizle' : 'Nasıl hesaplandı?'}
            </button>
          )}
        </div>
      </div>

      {open && breakdown.length > 0 && (
        <div className="px-4 pb-4">
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 dark:bg-gray-800/70 text-gray-600 dark:text-gray-300">
                <tr>
                  <th className="px-3 py-2 text-left">Soru</th>
                  <th className="px-3 py-2 text-right">Sınıf başarısı</th>
                  <th className="px-3 py-2 text-right">Sorunun puanı</th>
                  <th className="px-3 py-2 text-right">ÖÇ'ye düşen pay</th>
                  <th className="px-3 py-2 text-right">ÖÇ'ye düşen puan</th>
                  <th className="px-3 py-2 text-right">Kazanılan (ort.)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {breakdown.map(q => (
                  <tr key={q.questionNumber}>
                    <td className="px-3 py-1.5 font-bold">S{q.questionNumber}</td>
                    <td className="px-3 py-1.5 text-right">%{fmt(q.successPercentage)}</td>
                    <td className="px-3 py-1.5 text-right">{fmt(q.questionMaxPoint, 2)}</td>
                    <td className="px-3 py-1.5 text-right">%{fmt(q.weightPercentage, 2)}</td>
                    <td className="px-3 py-1.5 text-right">{fmt(q.sharePoint, 2)}</td>
                    <td className="px-3 py-1.5 text-right">{fmt(q.sharePoint * q.successPercentage / 100, 2)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 dark:bg-gray-800/70 font-bold">
                <tr>
                  <td className="px-3 py-2" colSpan={4}>Toplam</td>
                  <td className="px-3 py-2 text-right">{fmt(lo.totalMaxScore, 2)}</td>
                  <td className="px-3 py-2 text-right">
                    {fmt(breakdown.reduce((a, q) => a + q.sharePoint * q.successPercentage / 100, 0), 2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-2 mb-0 text-[11px] text-gray-500 dark:text-gray-400">
            ÖÇ başarısı = kazanılan ortalama puan ÷ ÖÇ'ye düşen toplam puan = {fmt(breakdown.reduce((a, q) => a + q.sharePoint * q.successPercentage / 100, 0), 2)} ÷ {fmt(lo.totalMaxScore, 2)} = <strong>%{fmt(lo.successPercentage)}</strong>.
            Birden fazla ÖÇ ile eşleşen sorunun puanı bu ÖÇ'ler arasında paylaştırılır (çift sayım yapılmaz).
          </p>
        </div>
      )}
    </div>
  );
};

export const OutcomeAnalysisPanel: React.FC<Props> = ({ outcomes }) => {
  const measured = outcomes
    .filter(o => o.status === 'Ölçüldü' && o.measuredQuestionCount > 0)
    .sort((a, b) => a.code.localeCompare(b.code, 'tr', { numeric: true }));
  const unmeasured = outcomes.filter(o => !(o.status === 'Ölçüldü' && o.measuredQuestionCount > 0));
  const avg = measured.length ? measured.reduce((a, o) => a + o.successPercentage, 0) / measured.length : 0;
  const best = measured.length ? measured.reduce((a, o) => (o.successPercentage > a.successPercentage ? o : a)) : null;
  const worst = measured.length ? measured.reduce((a, o) => (o.successPercentage < a.successPercentage ? o : a)) : null;

  return (
    <div id="analysis-tour-outcomes" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800">
      <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
        <Award className="w-5 h-5 text-brand-yellow" />
        Öğrenme Çıktıları (ÖÇ) Başarı Değerlendirmesi
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-300 mb-5">
        Her ÖÇ'nün başarısı, o ÖÇ'yü ölçen soruların sınıf başarısından hesaplanır; birden fazla ÖÇ ile eşleşen sorunun puanı ÖÇ'ler arasında paylaştırılır (Yönerge Bölüm 5.3).
        Renkler yalnızca yorum içindir: <span className="font-bold text-emerald-600">%{HIGH} ve üzeri</span> hedefe ulaşıldı, <span className="font-bold text-amber-600">%{MID}–{HIGH}</span> kısmen, <span className="font-bold text-rose-600">%{MID} altı</span> gelişime açık.
      </p>

      {outcomes.length === 0 ? (
        <div className="p-6 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 text-center text-sm text-gray-500 dark:text-gray-400">
          Bu sınav için öğrenme çıktısı eşleştirmesi bulunmuyor; ÖÇ başarısı hesaplanamadı.
        </div>
      ) : (
        <>
          {/* Özet */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            <div className="p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-gradient-to-br from-indigo-50 to-indigo-100/50 dark:from-indigo-950/50 dark:to-indigo-950/20 text-indigo-900 dark:text-indigo-200">
              <div className="flex items-center gap-1.5 text-xs font-bold"><Layers className="w-4 h-4" /> Ölçülen ÖÇ</div>
              <div className="text-2xl font-extrabold mt-1">{measured.length}<span className="text-sm font-bold opacity-70"> / {outcomes.length}</span></div>
              <div className="text-[11px] opacity-80">{unmeasured.length > 0 ? `${unmeasured.length} ÖÇ bu sınavda ölçülmedi` : 'Tüm ÖÇ\'ler ölçüldü'}</div>
            </div>
            <div className="p-3.5 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gradient-to-br from-gray-50 to-gray-100/50 dark:from-gray-800/60 dark:to-gray-900 text-gray-800 dark:text-gray-100">
              <div className="flex items-center gap-1.5 text-xs font-bold"><Target className="w-4 h-4" /> Ortalama ÖÇ başarısı</div>
              <div className={`text-2xl font-extrabold mt-1 ${band(avg).text}`}>%{fmt(avg)}</div>
              <div className="text-[11px] opacity-80">{band(avg).label}</div>
            </div>
            <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-gradient-to-br from-emerald-50 to-emerald-100/50 dark:from-emerald-950/50 dark:to-emerald-950/20 text-emerald-900 dark:text-emerald-200">
              <div className="flex items-center gap-1.5 text-xs font-bold"><TrendingUp className="w-4 h-4" /> En başarılı</div>
              <div className="text-2xl font-extrabold mt-1">{best ? best.code : '—'}{best && <span className="text-sm font-bold"> · %{fmt(best.successPercentage)}</span>}</div>
              <div className="text-[11px] opacity-80 line-clamp-1" title={best?.description}>{best?.description ?? ''}</div>
            </div>
            <div className="p-3.5 rounded-2xl border border-rose-200 dark:border-rose-900 bg-gradient-to-br from-rose-50 to-rose-100/50 dark:from-rose-950/50 dark:to-rose-950/20 text-rose-900 dark:text-rose-200">
              <div className="flex items-center gap-1.5 text-xs font-bold"><TrendingDown className="w-4 h-4" /> Öncelikli iyileştirme</div>
              <div className="text-2xl font-extrabold mt-1">{worst ? worst.code : '—'}{worst && <span className="text-sm font-bold"> · %{fmt(worst.successPercentage)}</span>}</div>
              <div className="text-[11px] opacity-80 line-clamp-1" title={worst?.description}>{worst?.description ?? ''}</div>
            </div>
          </div>

          <div className="space-y-3">
            {measured.map(lo => <OutcomeCard key={lo.code} lo={lo} />)}
          </div>

          {unmeasured.length > 0 && (
            <div className="mt-4 p-4 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/30">
              <div className="text-xs font-bold text-gray-700 dark:text-gray-200 mb-2">
                Bu sınavda ölçülmeyen ÖÇ'ler ({unmeasured.length}) — hiçbir soruyla eşleşmediği için başarı hesaplanmadı
              </div>
              <ul className="m-0 p-0 list-none space-y-1">
                {unmeasured.map(lo => (
                  <li key={lo.code} className="text-xs text-gray-600 dark:text-gray-300 flex gap-2">
                    <span className="px-2 py-0.5 rounded bg-gray-200 dark:bg-gray-700 font-bold shrink-0">{lo.code}</span>
                    <span>{lo.description}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
};
