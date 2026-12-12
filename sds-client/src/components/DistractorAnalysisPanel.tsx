import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleSlash, HelpCircle, Target } from 'lucide-react';

/**
 * Şık Bazlı Seçenek Dağılımı (Çeldirici Analizi).
 * Kitapçıklarda doğru şık farklı olduğundan dağılım kitapçık başına gösterilir.
 * Her soru için çeldiricilerin işleyip işlemediği otomatik yorumlanır:
 *  - Güçlü çeldirici: bir yanlış şık, doğru şıktan daha fazla ve en az 2 öğrenci tarafından seçilmiş → soru kökü / cevap anahtarı incelenmeli.
 *  - İşlevsiz çeldirici: hiç seçilmeyen yanlış şık → şık, öğrenciyi yanıltacak şekilde yeniden yazılabilir.
 *    Az öğrencili kitapçıklarda (10'dan az) her şıkkın seçilmemesi olağan olduğundan bu kontrol yapılmaz.
 *  - Yüksek boş oranı: öğrencilerin en az %20'si soruyu boş bırakmış.
 */

type Distribution = Record<string, { selectionCount: number; percentage: number }>;

interface BookletDistractor {
  bookletType: string;
  correctOption: string;
  totalResponses: number;
  optionDistributions: Distribution;
}

export interface DistractorItem {
  questionNumber: number;
  correctOption: string;
  totalResponses: number;
  optionDistributions: Distribution;
  booklets?: BookletDistractor[];
}

interface QuestionRate {
  questionNumber: number;
  successPercentage: number;
  isCancelled: boolean;
  discriminationIndex?: number;
  groupSize?: number;
  upperGroupCorrect?: number;
  lowerGroupCorrect?: number;
}

/** Ayırt edicilik indeksini (r) sade bir kelimeye çevirir. */
export function discriminationWord(r: number): string {
  return r >= 0.4 ? 'çok iyi' : r >= 0.3 ? 'iyi' : r >= 0.2 ? 'orta' : r >= 0 ? 'zayıf' : 'ters';
}

interface Props {
  distractors: DistractorItem[];
  questionRates: QuestionRate[];
}

const OPTIONS = ['A', 'B', 'C', 'D', 'E'] as const;
const HIGH_EMPTY_PCT = 20;
const MIN_STRONG_COUNT = 2;
const MIN_RESPONSES_FOR_UNUSED = 10;

type IssueKind = 'strong' | 'unused' | 'empty';
interface Issue { kind: IssueKind; text: string }

const bookletRowsOf = (d: DistractorItem): BookletDistractor[] =>
  d.booklets && d.booklets.length > 0
    ? d.booklets
    : [{ bookletType: '', correctOption: d.correctOption, totalResponses: d.totalResponses, optionDistributions: d.optionDistributions }];

const pctOf = (dist: Distribution, key: string) => dist[key]?.percentage ?? 0;
const countOf = (dist: Distribution, key: string) => dist[key]?.selectionCount ?? 0;

/** Bir sorunun (tüm kitapçıklarıyla) çeldirici bulgularını çıkarır. */
const analyse = (d: DistractorItem, options: readonly string[]): Issue[] => {
  const rows = bookletRowsOf(d);
  const multi = rows.length > 1;
  const issues: Issue[] = [];
  rows.forEach(r => {
    if (r.totalResponses === 0 || !options.includes(r.correctOption)) return;
    const prefix = multi ? `${r.bookletType} kitapçığı: ` : '';
    const correctPct = pctOf(r.optionDistributions, r.correctOption);
    const wrong = options.filter(o => o !== r.correctOption);
    const strong = wrong
      .filter(o => countOf(r.optionDistributions, o) >= MIN_STRONG_COUNT && pctOf(r.optionDistributions, o) > correctPct)
      .sort((a, b) => pctOf(r.optionDistributions, b) - pctOf(r.optionDistributions, a));
    if (strong.length > 0) {
      issues.push({
        kind: 'strong',
        text: `${prefix}${strong.join(', ')} ${strong.length > 1 ? 'şıkları' : 'şıkkı'} doğru şıktan (${r.correctOption}) fazla seçildi`
      });
    }
    const unused = r.totalResponses >= MIN_RESPONSES_FOR_UNUSED
      ? wrong.filter(o => countOf(r.optionDistributions, o) === 0)
      : [];
    if (unused.length > 0) {
      issues.push({ kind: 'unused', text: `${prefix}${unused.join(', ')} hiç seçilmedi` });
    }
    const emptyPct = pctOf(r.optionDistributions, 'Empty');
    if (emptyPct >= HIGH_EMPTY_PCT) {
      issues.push({ kind: 'empty', text: `${prefix}öğrencilerin önemli kısmı boş bıraktı` });
    }
  });
  return issues;
};

const ISSUE_STYLE: Record<IssueKind, string> = {
  strong: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-900',
  unused: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-900',
  empty: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
};

const ISSUE_LABEL: Record<IssueKind, string> = {
  strong: 'Yanlış şık öne çıktı',
  unused: 'Hiç seçilmeyen şık',
  empty: 'Çok boş bırakıldı'
};

const successBadge = (pct: number) =>
  pct >= 60
    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
    : pct >= 40
    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
    : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300';

/** Şık hücresi: doğru şık yeşil, çeldiriciler seçilme oranına göre koyulaşan kırmızı; altında oran çubuğu. */
const OptionCell: React.FC<{ pct: number; count: number; isCorrect: boolean; isEmptyCol?: boolean }> = ({ pct, count, isCorrect, isEmptyCol }) => {
  const intensity = Math.min(1, pct / 60);
  const bg = isCorrect
    ? `rgba(16, 185, 129, ${0.12 + intensity * 0.35})`
    : isEmptyCol
    ? `rgba(100, 116, 139, ${pct > 0 ? 0.08 + intensity * 0.25 : 0})`
    : `rgba(244, 63, 94, ${pct > 0 ? 0.06 + intensity * 0.4 : 0})`;
  const bar = isCorrect ? 'bg-emerald-500' : isEmptyCol ? 'bg-slate-400' : 'bg-rose-500';
  return (
    <td className="px-2 py-2 text-center align-middle" style={{ backgroundColor: bg }} title={`${count} öğrenci`}>
      <div className={`font-bold ${isCorrect ? 'text-emerald-800 dark:text-emerald-200' : pct === 0 ? 'text-gray-300 dark:text-gray-600' : 'text-gray-800 dark:text-gray-100'}`}>
        {isCorrect && <span className="mr-0.5">✓</span>}%{pct}
      </div>
      <div className="mt-1 h-1 w-full max-w-[56px] mx-auto rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
        <div className={`h-full ${bar}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </td>
  );
};

type FilterKey = 'all' | 'issues' | 'healthy' | IssueKind;

const FILTER_TEXT: Record<FilterKey, string> = {
  all: 'Tüm sorular',
  issues: 'İncelenmesi gereken sorular',
  healthy: 'Sorunsuz sorular',
  strong: 'Yanlış bir şıkkın doğru cevaptan çok seçildiği sorular',
  unused: 'Hiç seçilmeyen yanlış şıkkı olan sorular',
  empty: 'Çok boş bırakılan sorular'
};

/** Soru grubunun sol kenar rengi: en ciddi bulguya göre. */
const accentOf = (issues: Issue[], cancelled: boolean) =>
  cancelled ? 'border-l-gray-300 dark:border-l-gray-600'
    : issues.some(i => i.kind === 'strong') ? 'border-l-rose-500'
    : issues.some(i => i.kind === 'unused') ? 'border-l-amber-400'
    : issues.some(i => i.kind === 'empty') ? 'border-l-slate-400'
    : 'border-l-emerald-500';

export const DistractorAnalysisPanel: React.FC<Props> = ({ distractors, questionRates }) => {
  const [filter, setFilter] = useState<FilterKey>('all');

  // E şıkkı hiçbir soruda kullanılmıyorsa sütun gizlenir.
  const options = useMemo(() => {
    const usesE = distractors.some(d => bookletRowsOf(d).some(r => r.correctOption === 'E' || countOf(r.optionDistributions, 'E') > 0));
    return usesE ? OPTIONS : OPTIONS.filter(o => o !== 'E');
  }, [distractors]);

  const rows = useMemo(() => distractors
    .slice()
    .sort((a, b) => a.questionNumber - b.questionNumber)
    .map(d => {
      const rate = questionRates.find(q => q.questionNumber === d.questionNumber);
      const cancelled = rate?.isCancelled === true;
      return { d, rate, cancelled, issues: cancelled ? [] : analyse(d, options) };
    }), [distractors, questionRates, options]);

  const matches = (r: (typeof rows)[number], f: FilterKey) =>
    f === 'all' ? true
      : f === 'issues' ? r.issues.length > 0
      : f === 'healthy' ? !r.cancelled && r.issues.length === 0
      : r.issues.some(i => i.kind === f);
  const countFor = (f: FilterKey) => rows.filter(r => matches(r, f)).length;
  const visible = rows.filter(r => matches(r, filter));
  const hiddenCount = rows.length - visible.length;
  const hasMultipleBooklets = distractors.some(d => (d.booklets?.length ?? 0) > 1);
  const colCount = options.length + (hasMultipleBooklets ? 6 : 5);

  const toggle = (f: FilterKey) => setFilter(prev => (prev === f ? 'all' : f));

  const summary: Array<{ key: FilterKey; label: string; icon: React.ReactNode; what: string; todo: string; cls: string; ring: string }> = [
    { key: 'healthy', label: 'Sorunsuz', icon: <CheckCircle2 className="w-4 h-4" />, what: 'Doğru cevap en çok seçilen şık, boş bırakan az.', todo: 'Bir şey yapmanıza gerek yok.', cls: 'from-emerald-50 to-emerald-100/60 border-emerald-200 text-emerald-900 dark:from-emerald-950/50 dark:to-emerald-950/20 dark:border-emerald-900 dark:text-emerald-200', ring: 'ring-emerald-500' },
    { key: 'strong', label: ISSUE_LABEL.strong, icon: <AlertTriangle className="w-4 h-4" />, what: 'Öğrenciler yanlış bir şıkkı doğru cevaptan daha çok işaretledi.', todo: 'Cevap anahtarını ve sorunun açık yazılıp yazılmadığını kontrol edin.', cls: 'from-rose-50 to-rose-100/60 border-rose-200 text-rose-900 dark:from-rose-950/50 dark:to-rose-950/20 dark:border-rose-900 dark:text-rose-200', ring: 'ring-rose-500' },
    { key: 'unused', label: ISSUE_LABEL.unused, icon: <CircleSlash className="w-4 h-4" />, what: 'Bir yanlış şıkkı hiçbir öğrenci işaretlemedi.', todo: 'O şık kolayca eleniyor; bir dahakine daha inandırıcı yazılabilir.', cls: 'from-amber-50 to-amber-100/60 border-amber-200 text-amber-900 dark:from-amber-950/50 dark:to-amber-950/20 dark:border-amber-900 dark:text-amber-200', ring: 'ring-amber-500' },
    { key: 'empty', label: ISSUE_LABEL.empty, icon: <HelpCircle className="w-4 h-4" />, what: `Öğrencilerin %${HIGH_EMPTY_PCT} veya fazlası soruyu boş bıraktı.`, todo: 'Konu yeterince işlenmemiş ya da soru çok zor olabilir.', cls: 'from-slate-50 to-slate-100/60 border-slate-200 text-slate-800 dark:from-slate-900 dark:to-slate-900/40 dark:border-slate-700 dark:text-slate-200', ring: 'ring-slate-500' }
  ];

  return (
    <div id="analysis-tour-distractors" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 mb-5">
        <div>
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center gap-2">
            <Target className="w-5 h-5 text-rose-500" />
            Şık Bazlı Seçenek Dağılımı (Çeldirici Analizi)
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 m-0">
            Her soruda şıkları seçen öğrenci oranları. Doğru şık <span className="font-bold text-emerald-600">yeşil</span>, çeldiriciler seçilme oranına göre <span className="font-bold text-rose-600">kırmızı</span> tonda gösterilir.
            {hasMultipleBooklets && ' Kitapçıklarda doğru şık farklı olduğundan her kitapçık ayrı satırda incelenir.'}
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-gray-200 dark:border-gray-700 p-0.5 bg-gray-50 dark:bg-gray-800 text-xs font-bold shrink-0">
          <button type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'}
            className={`px-3 py-1.5 rounded-lg cursor-pointer ${filter === 'all' ? 'bg-white dark:bg-gray-900 shadow-sm text-brand-dark dark:text-white' : 'text-gray-500'}`}>
            Tüm sorular ({rows.length})
          </button>
          <button type="button" onClick={() => setFilter('issues')} aria-pressed={filter === 'issues'}
            className={`px-3 py-1.5 rounded-lg cursor-pointer ${filter === 'issues' ? 'bg-rose-600 shadow-sm text-white' : 'text-gray-500'}`}>
            İncelenmesi gerekenler ({countFor('issues')})
          </button>
        </div>
      </div>

      {/* Özet kartları (tıklanınca tabloyu o gruba göre süzer) */}
      <p className="m-0 mb-2 text-xs text-gray-500 dark:text-gray-400">
        {rows.length} sorunun özeti. Bir soru birden fazla gruba girebilir. Karta tıklayınca tabloda yalnızca o sorular görünür.
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {summary.map(s => (
          <button key={s.key} type="button" onClick={() => toggle(s.key)} aria-pressed={filter === s.key}
            className={`text-left p-3.5 rounded-2xl border bg-gradient-to-br cursor-pointer transition-all hover:shadow-md ${s.cls} ${filter === s.key ? `ring-2 ${s.ring} shadow-md` : ''}`}
            title="Tabloyu bu gruba göre süzmek için tıklayın.">
            <div className="flex items-center gap-1.5 text-xs font-bold">{s.icon} {s.label}</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-2xl font-extrabold">{countFor(s.key)}</span>
              <span className="text-xs font-bold opacity-80">soru</span>
            </div>
            <div className="text-[11px] leading-snug mt-0.5">{s.what}</div>
            <div className="text-[11px] leading-snug mt-1 opacity-75"><strong>Ne yapmalı?</strong> {s.todo}</div>
          </button>
        ))}
      </div>

      {/* Süzgeç durumu: hangi soruların gösterildiği açıkça yazılır */}
      <div className={`mb-3 px-3 py-2 rounded-xl text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${filter === 'all' ? 'bg-gray-50 dark:bg-gray-800/60 text-gray-600 dark:text-gray-300' : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-900'}`}>
        <span>
          {FILTER_TEXT[filter]}: <strong>{visible.length}</strong> soru gösteriliyor
          {hiddenCount > 0 && <> · gizlenen {hiddenCount} soru: {rows.filter(r => !matches(r, filter)).map(r => `S${r.d.questionNumber}`).join(', ')}</>}
        </span>
        {filter !== 'all' && (
          <button type="button" onClick={() => setFilter('all')} className="px-2 py-1 rounded-lg bg-white dark:bg-gray-900 border border-indigo-200 dark:border-indigo-800 cursor-pointer">
            Süzgeci kaldır
          </button>
        )}
      </div>

      <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-gray-50 dark:bg-gray-800/80 border-b-2 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 font-bold">
            <tr>
              <th className="px-4 py-2.5">Soru</th>
              {hasMultipleBooklets && <th className="px-2 py-2.5 text-center">Kitapçık</th>}
              <th className="px-2 py-2.5 text-center">Doğru</th>
              {options.map(o => <th key={o} className="px-2 py-2.5 text-center min-w-[64px]">{o}</th>)}
              <th className="px-2 py-2.5 text-center min-w-[64px]">Boş</th>
              <th className="px-2 py-2.5 text-center">Başarı</th>
              <th className="px-4 py-2.5 min-w-[220px]">Değerlendirme</th>
            </tr>
          </thead>
          {visible.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={colCount} className="px-4 py-6 text-center text-emerald-700 dark:text-emerald-300 font-bold">
                  Bu grupta soru yok.
                </td>
              </tr>
            </tbody>
          ) : visible.map(({ d, rate, cancelled, issues }, qi) => {
            const bRows = bookletRowsOf(d);
            const span = bRows.length;
            const successPct = rate?.successPercentage ?? 0;
            // Her soru kendi gövdesinde: sorular arasında belirgin çerçeve, kitapçık satırları arasında ince kesik çizgi.
            return (
              <tbody key={d.questionNumber} className={cancelled ? 'opacity-50' : ''}>
                {qi > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={colCount} className="p-0 h-2 bg-gray-200 dark:bg-black/60 border-y border-gray-300 dark:border-gray-600" />
                  </tr>
                )}
                {bRows.map((b, idx) => (
                  <tr key={`${d.questionNumber}-${b.bookletType}`}
                    className={idx < span - 1 ? 'border-b border-dashed border-gray-200 dark:border-gray-700/60' : ''}>
                    {idx === 0 && (
                      <td rowSpan={span} className={`px-4 py-2 font-bold text-brand-dark dark:text-white align-middle whitespace-nowrap border-l-4 bg-gray-50/70 dark:bg-gray-800/40 ${accentOf(issues, cancelled)}`}>
                        Soru {d.questionNumber}
                        {cancelled && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-[10px]">İptal</span>}
                      </td>
                    )}
                    {hasMultipleBooklets && (
                      <td className="px-2 py-2 text-center">
                        <span className="inline-flex w-6 h-6 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 font-bold">{b.bookletType || '-'}</span>
                      </td>
                    )}
                    <td className="px-2 py-2 text-center">
                      <span className="inline-flex w-6 h-6 items-center justify-center rounded-md bg-emerald-600 text-white font-extrabold">{b.correctOption}</span>
                    </td>
                    {options.map(o => (
                      <OptionCell key={o} pct={pctOf(b.optionDistributions, o)} count={countOf(b.optionDistributions, o)} isCorrect={o === b.correctOption} />
                    ))}
                    <OptionCell pct={pctOf(b.optionDistributions, 'Empty')} count={countOf(b.optionDistributions, 'Empty')} isCorrect={false} isEmptyCol />
                    {idx === 0 && (
                      <td rowSpan={span} className="px-2 py-2 text-center align-middle border-l border-gray-100 dark:border-gray-800">
                        <span className={`px-2 py-1 rounded-lg font-extrabold ${successBadge(successPct)}`}>%{successPct}</span>
                        {rate?.discriminationIndex !== undefined && (
                          <div className="text-[10px] text-gray-500 mt-1 leading-snug" title={`Ayırt edicilik r = ${rate.discriminationIndex.toFixed(2)}: sınav puanı en yüksek öğrencilerin bu soruyu en düşüklerden ne kadar daha çok doğru yaptığını gösterir.`}>
                            Ayırt edicilik: {discriminationWord(rate.discriminationIndex)}
                            {!!rate.groupSize && (
                              <div className="text-gray-400">
                                En iyi {rate.groupSize}: {rate.upperGroupCorrect ?? 0} doğru · En zayıf {rate.groupSize}: {rate.lowerGroupCorrect ?? 0} doğru
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                    {idx === 0 && (
                      <td rowSpan={span} className="px-4 py-2 align-middle">
                        {cancelled ? (
                          <span className="text-gray-500">Soru iptal edildi.</span>
                        ) : issues.length === 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Sorun yok
                          </span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {issues.map((i, k) => (
                              <span key={k} className={`px-2 py-1 rounded-lg border leading-snug ${ISSUE_STYLE[i.kind]}`}>
                                <span title={ISSUE_LABEL[i.kind]}>{i.text}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </div>
  );
};
