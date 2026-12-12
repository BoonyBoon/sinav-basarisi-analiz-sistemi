using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public class ExamEvaluationService : IExamEvaluationService
{
    public StudentMatchingResultDto MatchOpticalWithRoster(
        IEnumerable<ParsedOpticalStudentDto> opticalStudents,
        IEnumerable<ExcelStudentDto> rosterStudents)
    {
        ArgumentNullException.ThrowIfNull(opticalStudents);
        ArgumentNullException.ThrowIfNull(rosterStudents);

        var result = new StudentMatchingResultDto();
        var rosterList = rosterStudents.ToList();

        // Numaraları temizlenmiş anahtar olarak haritala
        var availableRoster = rosterList.ToList();
        var matchedRosterNos = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var optical in opticalStudents)
        {
            string normOptNo = NormalizeStudentNo(optical.StudentNo);
            string normOptName = NormalizeStudentName(optical.StudentFullName);

            // 1. Öncelik: Birebir Numara Eşleşmesi
            var exactMatch = availableRoster.FirstOrDefault(r => 
                string.Equals(NormalizeStudentNo(r.StudentNo), normOptNo, StringComparison.OrdinalIgnoreCase));

            if (exactMatch != null)
            {
                matchedRosterNos.Add(NormalizeStudentNo(exactMatch.StudentNo));
                availableRoster.Remove(exactMatch); // Mükerrerlik koruması: havuzdan düş
                result.MatchedStudents.Add(new MatchedStudentPairDto
                {
                    StudentNo = optical.StudentNo,
                    FullName = !string.IsNullOrWhiteSpace(exactMatch.FullName)
                        ? exactMatch.FullName
                        : optical.StudentFullName,
                    OpticalData = optical,
                    RosterData = exactMatch
                });
            }
            else
            {
                // 2. Öncelik: Hibrit Yakınlık (Numara + İsim)
                // Score = 0.6 * NumaraBenzerligi + 0.4 * IsimBenzerligi
                var bestCandidate = FindBestHybridMatch(optical, availableRoster);

                if (bestCandidate.HasValue && bestCandidate.Value.HybridScore >= 70.0)
                {
                    var matchedRoster = bestCandidate.Value.Roster;
                    matchedRosterNos.Add(NormalizeStudentNo(matchedRoster.StudentNo));
                    availableRoster.Remove(matchedRoster); // Mükerrerlik koruması: havuzdan düş

                    result.MatchedStudents.Add(new MatchedStudentPairDto
                    {
                        StudentNo = optical.StudentNo,
                        FullName = !string.IsNullOrWhiteSpace(matchedRoster.FullName)
                            ? matchedRoster.FullName
                            : optical.StudentFullName,
                        OpticalData = optical,
                        RosterData = matchedRoster
                    });
                }
                else
                {
                    // Eşleşmedi, Fuzzy / Yakın eşleşme önerileri oluştur
                    var suggestions = FindFuzzyCandidates(optical, availableRoster);

                    result.UnmatchedOptical.Add(new UnmatchedOpticalItemDto
                    {
                        OpticalStudent = optical,
                        Reason = "EŞLEŞMEDİ: Benzerlik skoru %70 sınırının altında kaldı.",
                        SuggestedMatches = suggestions
                    });
                }
            }
        }

        // Sınıf listesinde olup optikte bulunmayanlar (yalnızca eşleşmeyenler)
        result.UnmatchedRoster = availableRoster;

        return result;
    }

    public List<StudentEvaluationDto> EvaluateExam(
        IEnumerable<ParsedOpticalStudentDto> opticalStudents,
        IEnumerable<AnswerKey> answerKeys,
        GradingRule? gradingRule = null,
        IEnumerable<int>? cancelledQuestions = null,
        IEnumerable<ExcelStudentDto>? rosterStudents = null)
    {
        ArgumentNullException.ThrowIfNull(opticalStudents);
        ArgumentNullException.ThrowIfNull(answerKeys);

        var keyDict = answerKeys.ToDictionary(
            k => k.BookletType.Trim().ToUpperInvariant(),
            k => k.Answers.Trim().ToUpperInvariant()
        );

        var cancelledSet = new HashSet<int>(cancelledQuestions ?? Enumerable.Empty<int>());
        decimal penalty = gradingRule?.WrongAnswerPenalty ?? 0.0m;

        var evaluations = new List<StudentEvaluationDto>();
        int defaultQuestionCount = keyDict.Values.Any() ? keyDict.Values.Max(v => v.Length) : 20;
        decimal defaultPointPerQuestion = gradingRule?.DefaultQuestionPoint > 0
            ? gradingRule.DefaultQuestionPoint
            : (defaultQuestionCount > 0 ? 100.0m / defaultQuestionCount : 5.0m);

        HashSet<string>? registeredNos = null;
        if (rosterStudents != null && rosterStudents.Any())
        {
            registeredNos = new HashSet<string>(rosterStudents.Select(r => NormalizeStudentNo(r.StudentNo)), StringComparer.OrdinalIgnoreCase);
        }

        foreach (var student in opticalStudents)
        {
            // EŞLEŞMEYEN OPTİK ÖĞRENCİLERİ KURALI (Ali Tekin Vakası):
            // Sınıf listesinde bulunmayan optik kayıtları değerlendirme listesine dahil edilmez
            if (registeredNos != null && !registeredNos.Contains(NormalizeStudentNo(student.StudentNo)))
            {
                continue;
            }

            string booklet = string.IsNullOrWhiteSpace(student.BookletType) ? "A" : student.BookletType.Trim().ToUpperInvariant();
            
            var warnings = new List<string>();
            // Öğrencinin kitapçığı için anahtar yoksa A (ilk) anahtarıyla puanlanır ve kullanıcıya UYARI verilir
            if (!keyDict.TryGetValue(booklet, out var keyAnswers))
            {
                keyAnswers = keyDict.Values.FirstOrDefault() ?? string.Empty;
                warnings.Add($"Kitapçık türü '{(string.IsNullOrWhiteSpace(student.BookletType) ? "boş" : student.BookletType)}' için cevap anahtarı yok; ilk anahtarla puanlandı — kontrol ediniz.");
            }
            if (!string.IsNullOrEmpty(student.Answers) && student.Answers.Contains('*'))
            {
                var doubleMarked = student.Answers.Select((c, i) => (c, i)).Where(x => x.c == '*').Select(x => x.i + 1).ToList();
                warnings.Add($"Çift işaretlenmiş soru(lar) yanlış sayıldı: {string.Join(", ", doubleMarked)}");
            }

            int questionCount = Math.Max(keyAnswers.Length, student.Answers.Length);
            if (questionCount == 0) questionCount = defaultQuestionCount;
            decimal pointPerQuestion = gradingRule?.DefaultQuestionPoint > 0
                ? gradingRule.DefaultQuestionPoint
                : (questionCount > 0 ? 100.0m / questionCount : 5.0m);

            // KURAL: Eğer cevap alanı tamamen boşsa veya işaretsizse:
            // Sınav puanı -1, Enabled/IsAttended false
            bool isCompletelyEmpty = string.IsNullOrWhiteSpace(student.Answers) || 
                                     student.Answers.All(c => c == ' ' || c == '.' || c == '_');

            if (isCompletelyEmpty)
            {
                evaluations.Add(new StudentEvaluationDto
                {
                    StudentNo = student.StudentNo,
                    StudentFullName = student.StudentFullName,
                    BookletType = booklet,
                    CorrectCount = 0,
                    WrongCount = 0,
                    EmptyCount = questionCount,
                    NetScore = 0m,
                    RawScore = -1m,
                    FinalScore = -1m,
                    LetterGrade = "G",
                    IsAttended = false,
                    IsEnabled = false,
                    QuestionResults = Enumerable.Range(1, questionCount).Select(q => new EvaluatedQuestionDto
                    {
                        QuestionNumber = q,
                        GivenAnswer = "BOŞ",
                        CorrectAnswer = q <= keyAnswers.Length ? keyAnswers[q - 1].ToString() : "-",
                        IsEmpty = true,
                        EarnedScore = 0m,
                        MaxScore = pointPerQuestion
                    }).ToList()
                });
                continue;
            }

            int correctCount = 0;
            int wrongCount = 0;
            int emptyCount = 0;
            var questionResults = new List<EvaluatedQuestionDto>();

            for (int q = 0; q < questionCount; q++)
            {
                int qNumber = q + 1;
                char studentChar = q < student.Answers.Length ? student.Answers[q] : ' ';
                string given = studentChar.ToString().Trim();

                char keyChar = q < keyAnswers.Length ? keyAnswers[q] : ' ';
                string correctKey = keyChar.ToString().Trim();

                bool isCancelled = cancelledSet.Contains(qNumber) || correctKey == "*" || correctKey == "X";
                bool isEmpty = string.IsNullOrWhiteSpace(given) || given == "_" || given == ".";
                bool isCorrect = false;
                bool isWrong = false;
                decimal earnedScore = 0.0m;

                if (isCancelled)
                {
                    // İptal edilen soru: tüm öğrencilere tam puan
                    isCorrect = true;
                    earnedScore = pointPerQuestion;
                    correctCount++;
                }
                else if (isEmpty)
                {
                    emptyCount++;
                    earnedScore = 0;
                }
                else
                {
                    // Birden fazla doğru şık desteği (örn: virgüllü veya eğik çizgili şık tanımları)
                    var acceptableAnswers = correctKey.Split(new[] { ',', '/', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                    if (acceptableAnswers.Length > 0 && acceptableAnswers.Contains(given, StringComparer.OrdinalIgnoreCase))
                    {
                        isCorrect = true;
                        correctCount++;
                        earnedScore = pointPerQuestion;
                    }
                    else if (string.Equals(given, correctKey, StringComparison.OrdinalIgnoreCase))
                    {
                        isCorrect = true;
                        correctCount++;
                        earnedScore = pointPerQuestion;
                    }
                    else
                    {
                        isWrong = true;
                        wrongCount++;
                        earnedScore = 0;
                    }
                }

                questionResults.Add(new EvaluatedQuestionDto
                {
                    QuestionNumber = qNumber,
                    GivenAnswer = isEmpty ? "BOŞ" : given,
                    CorrectAnswer = isCancelled ? "İPTAL" : correctKey,
                    IsCorrect = isCorrect,
                    IsEmpty = isEmpty,
                    IsWrong = isWrong,
                    IsCancelled = isCancelled,
                    EarnedScore = earnedScore,
                    MaxScore = pointPerQuestion
                });
            }

            // Net hesaplama: Doğru - (Yanlış * Ceza Katsayısı)
            decimal netScore = correctCount - (wrongCount * penalty);
            if (netScore < 0) netScore = 0;

            decimal rawScore = Math.Round(netScore * pointPerQuestion, 2);
            if (rawScore > 100m) rawScore = 100m;
            if (rawScore < 0m) rawScore = 0m;

            evaluations.Add(new StudentEvaluationDto
            {
                StudentNo = student.StudentNo,
                StudentFullName = student.StudentFullName,
                BookletType = booklet,
                CorrectCount = correctCount,
                WrongCount = wrongCount,
                EmptyCount = emptyCount,
                NetScore = Math.Round(netScore, 2),
                RawScore = rawScore,
                FinalScore = rawScore, // Başlangıçta ham puan ile aynı
                LetterGrade = CalculateLetterGrade(rawScore),
                IsAttended = true,
                IsEnabled = true,
                QuestionResults = questionResults,
                Warnings = warnings
            });
        }

        // KURAL: Eğer derse kayıtlı bir öğrenci optik çıktısında yer almıyorsa:
        // Puanı -1, IsAttended/IsEnabled false
        if (rosterStudents != null)
        {
            var evaluatedNos = new HashSet<string>(evaluations.Select(e => NormalizeStudentNo(e.StudentNo)), StringComparer.OrdinalIgnoreCase);
            foreach (var roster in rosterStudents)
            {
                string normNo = NormalizeStudentNo(roster.StudentNo);
                if (!evaluatedNos.Contains(normNo))
                {
                    evaluations.Add(new StudentEvaluationDto
                    {
                        StudentNo = roster.StudentNo,
                        StudentFullName = roster.FullName,
                        BookletType = "-",
                        CorrectCount = 0,
                        WrongCount = 0,
                        EmptyCount = defaultQuestionCount,
                        NetScore = 0m,
                        RawScore = -1m,
                        FinalScore = -1m,
                        LetterGrade = "G",
                        IsAttended = false,
                        IsEnabled = false,
                        QuestionResults = Enumerable.Range(1, defaultQuestionCount).Select(q => new EvaluatedQuestionDto
                        {
                            QuestionNumber = q,
                            GivenAnswer = "GİRMEDİ",
                            CorrectAnswer = "-",
                            IsEmpty = true,
                            EarnedScore = 0m,
                            MaxScore = defaultPointPerQuestion
                        }).ToList()
                    });
                }
            }
        }

        return evaluations;
    }

    public ExamStatisticsReportDto CalculateExamStatistics(
        List<StudentEvaluationDto> evaluations,
        IEnumerable<AnswerKey>? answerKeys = null,
        int totalQuestions = 0)
    {
        ArgumentNullException.ThrowIfNull(evaluations);

        // İSTATİSTİK KORUMASI:
        // Score == -1 veya Enabled == false veya IsAttended == false olan öğrenciler
        // kesinlikle ortalama ve istatistik hesaplarına dahil edilmez!
        var attended = evaluations
            .Where(e => e.IsEnabled && e.IsAttended && e.FinalScore != -1m && e.RawScore != -1m)
            .ToList();

        var report = new ExamStatisticsReportDto
        {
            TotalEvaluatedStudents = attended.Count,
            AbsentStudentsCount = evaluations.Count - attended.Count
        };

        int resolvedQuestionCount = totalQuestions > 0
            ? totalQuestions
            : (evaluations.Any() ? evaluations.Max(e => e.QuestionResults.Count) : 0);

        if (attended.Count == 0)
            return report;

        var scores = attended.Select(e => e.FinalScore).OrderBy(s => s).ToList();

        // 1. Aritmetik Ortalama
        report.ClassAverage = Math.Round(scores.Average(), 2);

        // 2. Medyan (Ortanca)
        int count = scores.Count;
        if (count % 2 == 1)
        {
            report.Median = scores[count / 2];
        }
        else
        {
            report.Median = Math.Round((scores[(count / 2) - 1] + scores[count / 2]) / 2.0m, 2);
        }

        // 3. Mod (En Çok Tekrar Eden Değerler)
        var modeGroup = scores
            .GroupBy(s => s)
            .Select(g => new { Score = g.Key, Frequency = g.Count() })
            .OrderByDescending(g => g.Frequency)
            .ToList();

        int maxFreq = modeGroup.FirstOrDefault()?.Frequency ?? 0;
        if (maxFreq > 1)
        {
            report.Modes = modeGroup.Where(g => g.Frequency == maxFreq).Select(g => g.Score).ToList();
        }
        else
        {
            report.Modes = new List<decimal>(); // Tekrar eden mod yok
        }

        // 4. Standart Sapma
        decimal avg = report.ClassAverage;
        double sumOfSquares = scores.Sum(s => Math.Pow((double)(s - avg), 2));
        double variance = count > 1 ? sumOfSquares / (count - 1) : 0;
        report.StandardDeviation = Math.Round((decimal)Math.Sqrt(variance), 2);

        // 5. En Düşük ve En Yüksek Puan
        report.MinScore = scores.Min();
        report.MaxScore = scores.Max();

        // 5b. Başarı (Geçme) Oranı ve Harf Notu Dağılımı
        int passedCount = attended.Count(e =>
        {
            string lg = string.IsNullOrWhiteSpace(e.LetterGrade) ? CalculateLetterGrade(e.FinalScore) : e.LetterGrade;
            return IsPassingGrade(lg, e.FinalScore, e.FinalScore);
        });
        report.PassRate = attended.Count > 0 ? Math.Round((double)passedCount / attended.Count * 100.0, 1) : 0.0;

        var gradeGroups = evaluations
            .GroupBy(e => (!e.IsEnabled || !e.IsAttended || e.FinalScore < 0)
                ? "G"
                : (string.IsNullOrWhiteSpace(e.LetterGrade) ? CalculateLetterGrade(e.FinalScore) : e.LetterGrade.Trim().ToUpperInvariant()))
            .ToDictionary(g => g.Key, g => g.Count());
        report.LetterGradeDistribution = gradeGroups;

        // Üst %27 ve Alt %27 gruplarını belirle (Ayırt Edicilik İndeksi r için).
        // Sıralama yalnızca sınav puanına (RawScore) göre yapılır: proje/ödev gibi ek bileşenler
        // ve bonus, soruların ayırt ediciliğini ölçerken grupları bozmamalıdır.
        var orderedAttended = attended.OrderByDescending(e => e.RawScore).ThenByDescending(e => e.FinalScore).ToList();
        int groupSize = Math.Max(1, (int)Math.Round(orderedAttended.Count * 0.27));
        if (orderedAttended.Count >= 4 && groupSize * 2 > orderedAttended.Count)
        {
            groupSize = orderedAttended.Count / 2;
        }
        var upperGroup = orderedAttended.Take(groupSize).ToList();
        var lowerGroup = orderedAttended.TakeLast(groupSize).ToList();

        // 6. Soru Bazlı Başarı Oranı (%), Madde Güçlük (p), Ayırt Edicilik (r) ve Çeldirici Analizi (Yalnızca Sınava Katılanlar Üzerinden)
        var answerKeyMap = answerKeys?.ToDictionary(
            k => k.BookletType.Trim().ToUpperInvariant(),
            k => k.Answers.Trim().ToUpperInvariant()
        );

        string defaultKeyAnswers = answerKeyMap?.Values.FirstOrDefault() ?? string.Empty;

        for (int q = 1; q <= resolvedQuestionCount; q++)
        {
            int qNum = q;
            var questionResponses = attended
                .SelectMany(e => e.QuestionResults.Where(qr => qr.QuestionNumber == qNum))
                .ToList();

            int correctCount = questionResponses.Count(qr => qr.IsCorrect);
            bool isCancelled = questionResponses.Any(qr => qr.IsCancelled);
            double successPct = questionResponses.Count > 0
                ? Math.Round((double)correctCount / questionResponses.Count * 100.0, 1)
                : 0.0;

            double difficultyP = questionResponses.Count > 0
                ? Math.Round((double)correctCount / questionResponses.Count, 2)
                : 0.0;

            int upperCorrect = upperGroup.Count(st => st.QuestionResults.Any(qr => qr.QuestionNumber == qNum && qr.IsCorrect));
            int lowerCorrect = lowerGroup.Count(st => st.QuestionResults.Any(qr => qr.QuestionNumber == qNum && qr.IsCorrect));
            double upperRatio = upperGroup.Count > 0 ? (double)upperCorrect / upperGroup.Count : 0.0;
            double lowerRatio = lowerGroup.Count > 0 ? (double)lowerCorrect / lowerGroup.Count : 0.0;
            double discriminationR = orderedAttended.Count >= 2
                ? Math.Round(upperRatio - lowerRatio, 2)
                : 0.0;

            string diffInterp = difficultyP switch
            {
                >= 0.80 => "Çok Kolay",
                >= 0.61 => "Kolay",
                >= 0.40 => "Orta Güçlükte (İdeal)",
                >= 0.20 => "Zor",
                _ => "Çok Zor"
            };

            string discInterp = discriminationR switch
            {
                >= 0.40 => "Çok İyi Ayırt Edici",
                >= 0.30 => "İyi Ayırt Edici",
                >= 0.20 => "Düzeltilerek Kullanılabilir",
                >= 0.00 => "Zayıf Ayırt Edici (İncelenmeli)",
                _ => "Negatif Ayırt Edici (Soruda Hata Olabilir)"
            };

            report.QuestionSuccessRates.Add(new QuestionSuccessRateDto
            {
                QuestionNumber = qNum,
                TotalStudents = questionResponses.Count,
                CorrectAnswersCount = correctCount,
                SuccessPercentage = successPct,
                IsCancelled = isCancelled,
                DifficultyIndex = difficultyP,
                DiscriminationIndex = discriminationR,
                DifficultyInterpretation = diffInterp,
                DiscriminationInterpretation = discInterp,
                GroupSize = orderedAttended.Count >= 2 ? upperGroup.Count : 0,
                UpperGroupCorrect = upperCorrect,
                LowerGroupCorrect = lowerCorrect
            });

            // Çeldirici Analizi (A, B, C, D, E, Boş, Diğer şık dağılımı)
            var distractor = new QuestionDistractorAnalysisDto
            {
                QuestionNumber = qNum,
                TotalResponses = questionResponses.Count,
                CorrectOption = qNum <= defaultKeyAnswers.Length ? defaultKeyAnswers[qNum - 1].ToString() : "-"
            };

            var validOptions = new[] { "A", "B", "C", "D", "E", "BOŞ" };
            Dictionary<string, OptionDistributionDto> BuildDistribution(List<EvaluatedQuestionDto> responses)
            {
                var dist = new Dictionary<string, OptionDistributionDto>();
                foreach (var opt in validOptions)
                {
                    int optCount = responses.Count(qr =>
                        string.Equals(qr.GivenAnswer, opt, StringComparison.OrdinalIgnoreCase) ||
                        (opt == "BOŞ" && qr.IsEmpty));
                    double optPct = responses.Count > 0
                        ? Math.Round((double)optCount / responses.Count * 100.0, 1)
                        : 0.0;
                    dist[opt == "BOŞ" ? "Empty" : opt] = new OptionDistributionDto { SelectionCount = optCount, Percentage = optPct };
                }
                return dist;
            }

            distractor.OptionDistributions = BuildDistribution(questionResponses);

            // Kitapçık bazında dağılım (her kitapçığın kendi cevap anahtarındaki doğru şıkla)
            foreach (var bookletGroup in attended
                .GroupBy(e => string.IsNullOrWhiteSpace(e.BookletType) ? "A" : e.BookletType.Trim().ToUpperInvariant())
                .OrderBy(g => g.Key))
            {
                var bookletResponses = bookletGroup
                    .SelectMany(e => e.QuestionResults.Where(qr => qr.QuestionNumber == qNum))
                    .ToList();
                if (bookletResponses.Count == 0) continue;
                string bookletKey = answerKeyMap != null && answerKeyMap.TryGetValue(bookletGroup.Key, out var keyAnswers) ? keyAnswers : defaultKeyAnswers;
                distractor.Booklets.Add(new BookletDistractorDto
                {
                    BookletType = bookletGroup.Key,
                    CorrectOption = qNum <= bookletKey.Length ? bookletKey[qNum - 1].ToString() : "-",
                    TotalResponses = bookletResponses.Count,
                    OptionDistributions = BuildDistribution(bookletResponses)
                });
            }

            report.DistractorAnalysis.Add(distractor);
        }

        return report;
    }

    private static List<FuzzyMatchCandidateDto> FindFuzzyCandidates(
        ParsedOpticalStudentDto optical,
        List<ExcelStudentDto> rosterList)
    {
        var candidates = new List<FuzzyMatchCandidateDto>();
        string cleanOptNo = NormalizeStudentNo(optical.StudentNo);
        string cleanOptName = optical.StudentFullName.Trim().ToLowerInvariant();

        foreach (var roster in rosterList)
        {
            string cleanRosterNo = NormalizeStudentNo(roster.StudentNo);
            string cleanRosterName = roster.FullName.Trim().ToLowerInvariant();

            int noDistance = ComputeLevenshteinDistance(cleanOptNo, cleanRosterNo);
            int nameDistance = ComputeLevenshteinDistance(cleanOptName, cleanRosterName);

            int maxNoLen = Math.Max(cleanOptNo.Length, cleanRosterNo.Length);
            double noSimilarity = maxNoLen > 0 ? (1.0 - (double)noDistance / maxNoLen) * 100.0 : 0;

            int maxNameLen = Math.Max(cleanOptName.Length, cleanRosterName.Length);
            double nameSimilarity = maxNameLen > 0 ? (1.0 - (double)nameDistance / maxNameLen) * 100.0 : 0;

            // Numarada 1-2 karakter farkı varsa veya isim yüksek benzerlik taşıyorsa adaydır
            if (noDistance <= 2 || noSimilarity >= 70.0 || (nameSimilarity >= 75.0 && cleanOptName.Length > 4))
            {
                candidates.Add(new FuzzyMatchCandidateDto
                {
                    StudentNo = roster.StudentNo,
                    FullName = roster.FullName,
                    EditDistance = noDistance,
                    SimilarityPercentage = Math.Round(Math.Max(noSimilarity, nameSimilarity), 1)
                });
            }
        }

        return candidates
            .OrderByDescending(c => c.SimilarityPercentage)
            .Take(3)
            .ToList();
    }

    private static int ComputeLevenshteinDistance(string s, string t)
    {
        if (string.IsNullOrEmpty(s)) return t?.Length ?? 0;
        if (string.IsNullOrEmpty(t)) return s.Length;

        int n = s.Length;
        int m = t.Length;
        int[,] d = new int[n + 1, m + 1];

        for (int i = 0; i <= n; i++) d[i, 0] = i;
        for (int j = 0; j <= m; j++) d[0, j] = j;

        for (int i = 1; i <= n; i++)
        {
            for (int j = 1; j <= m; j++)
            {
                int cost = (s[i - 1] == t[j - 1]) ? 0 : 1;
                d[i, j] = Math.Min(
                    Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1),
                    d[i - 1, j - 1] + cost);
            }
        }

        return d[n, m];
    }

    private static string NormalizeStudentNo(string no)
    {
        if (string.IsNullOrWhiteSpace(no)) return string.Empty;
        return new string(no.Where(char.IsLetterOrDigit).ToArray()).Trim();
    }

    private static (ExcelStudentDto Roster, double HybridScore)? FindBestHybridMatch(
        ParsedOpticalStudentDto optical,
        List<ExcelStudentDto> rosterList)
    {
        string cleanOptNo = NormalizeStudentNo(optical.StudentNo);
        string cleanOptName = NormalizeStudentName(optical.StudentFullName);

        ExcelStudentDto? bestMatch = null;
        double maxScore = 0;

        foreach (var roster in rosterList)
        {
            string cleanRosterNo = NormalizeStudentNo(roster.StudentNo);
            string cleanRosterName = NormalizeStudentName(roster.FullName);

            int noDistance = ComputeLevenshteinDistance(cleanOptNo, cleanRosterNo);
            int maxNoLen = Math.Max(cleanOptNo.Length, cleanRosterNo.Length);
            double noSimilarity = maxNoLen > 0 ? (1.0 - (double)noDistance / maxNoLen) * 100.0 : 0;

            int nameDistance = ComputeLevenshteinDistance(cleanOptName, cleanRosterName);
            int maxNameLen = Math.Max(cleanOptName.Length, cleanRosterName.Length);
            double nameSimilarity = maxNameLen > 0 ? (1.0 - (double)nameDistance / maxNameLen) * 100.0 : 0;

            // Kural: Score = 0.6 * NumaraBenzerligi + 0.4 * IsimBenzerligi
            double hybridScore = (0.6 * noSimilarity) + (0.4 * nameSimilarity);

            // Numara benzerliği makul seviyede (Levenshtein <= 2 veya son basamak kayması veya similarity >= 70)
            // ve isim benzerliği anlamlıysa
            bool isNumberClose = noDistance <= 2 || noSimilarity >= 70.0;
            bool isNameRelevant = nameSimilarity >= 60.0 || cleanOptName.Contains(cleanRosterName) || cleanRosterName.Contains(cleanOptName);

            if (isNumberClose && isNameRelevant && hybridScore > maxScore)
            {
                maxScore = hybridScore;
                bestMatch = roster;
            }
        }

        if (bestMatch != null && maxScore >= 70.0)
        {
            return (bestMatch, maxScore);
        }

        return null;
    }

    private static string NormalizeStudentName(string name)
    {
        if (string.IsNullOrWhiteSpace(name)) return string.Empty;
        string lower = name.Trim()
            .Replace("İ", "i")
            .Replace("I", "ı")
            .Replace("Ğ", "g")
            .Replace("ğ", "g")
            .Replace("Ü", "u")
            .Replace("ü", "u")
            .Replace("Ş", "s")
            .Replace("ş", "s")
            .Replace("Ö", "o")
            .Replace("ö", "o")
            .Replace("Ç", "c")
            .Replace("ç", "c")
            .ToLowerInvariant();

        return new string(lower.Where(c => char.IsLetter(c) || char.IsWhiteSpace(c)).ToArray()).Trim();
    }

    // --- DİNAMİK FAKÜLTE HARF NOTU YÖNETMELİĞİ (DEKANLIK TARAFINDAN YÖNETİLİR) ---
    private static readonly object _scaleLock = new();
    private static int _currentMidtermWeight = 40;
    private static int _currentFinalWeight = 60;
    private static List<GradeScaleItemModel> _currentScales = GetDefaultSelcukScales();
    private static string _currentResitPolicy = "Replace";

    /// <summary>"Max" (öğrenci lehine yüksek olan) veya "Replace" (bütünleme finalin yerine geçer).</summary>
    public static string CurrentResitPolicy
    {
        get { lock (_scaleLock) return _currentResitPolicy; }
    }

    public static void SetResitPolicy(string? policy)
    {
        lock (_scaleLock)
        {
            _currentResitPolicy = NormalizeResitPolicy(policy);
        }
    }

    /// <summary>Verilen (dondurulmuş) harf aralıklarına göre harf notu; aralık verilmezse aktif yönetmelik kullanılır.</summary>
    public static string CalculateLetterGrade(decimal score, IReadOnlyList<GradeScaleItemModel>? scales)
    {
        if (scales == null || scales.Count == 0) return CalculateLetterGrade(score);
        if (score < 0) return "G";
        decimal rounded = Math.Round(score, 2);
        var ordered = scales.OrderByDescending(s => s.Min).ToList();
        foreach (var scale in ordered)
        {
            if (rounded >= scale.Min) return scale.Grade.Trim().ToUpperInvariant();
        }
        return ordered.LastOrDefault()?.Grade ?? "FF";
    }

    /// <summary>Verilen (dondurulmuş) aralıklara göre geçme durumu.</summary>
    public static bool IsPassingGrade(string letterGrade, decimal termAverage, decimal finalScore, IReadOnlyList<GradeScaleItemModel>? scales)
    {
        if (scales == null || scales.Count == 0) return IsPassingGrade(letterGrade, termAverage, finalScore);
        if (termAverage < 0 || finalScore < 0 || string.Equals(letterGrade, "G", StringComparison.OrdinalIgnoreCase)) return false;
        var found = scales.FirstOrDefault(s => s.Grade.Equals(letterGrade?.Trim(), StringComparison.OrdinalIgnoreCase));
        if (found != null)
        {
            return found.Coefficient > 0m &&
                   !found.Grade.Equals("FF", StringComparison.OrdinalIgnoreCase) &&
                   !found.Grade.Equals("FD", StringComparison.OrdinalIgnoreCase);
        }
        return termAverage >= 50m && !string.Equals(letterGrade, "FF", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Bütünleme politikasına göre geçerli final notu.</summary>
    /// <summary>
    /// Bütünleme kuralı: varsayılan "Replace" — öğrenci bütünlemeye girdiyse bütünleme notu finalin yerine geçer
    /// (Vize %40 + Bütünleme %60); final notu silinmez, kayıtta saklanır. "Max" yalnızca Dekanlık açıkça seçerse uygulanır.
    /// </summary>
    public static string NormalizeResitPolicy(string? policy) =>
        string.Equals(policy?.Trim(), "Max", StringComparison.OrdinalIgnoreCase) ? "Max" : "Replace";

    public static decimal CalculateEffectiveFinalScore(decimal finalScore, decimal? resitScore, string resitPolicy)
    {
        if (resitScore.HasValue && resitScore.Value >= 0m)
        {
            return NormalizeResitPolicy(resitPolicy) == "Replace"
                ? resitScore.Value
                : Math.Max(finalScore, resitScore.Value);
        }
        return finalScore;
    }

    /// <summary>Politikaya duyarlı dönem ortalaması.</summary>
    public static decimal CalculateTermAverage(
        decimal midtermScore,
        decimal finalScore,
        decimal? resitScore,
        int midtermWeight,
        int finalWeight,
        string resitPolicy)
    {
        decimal effectiveFinal = CalculateEffectiveFinalScore(finalScore, resitScore, resitPolicy);
        if (midtermScore < 0m && effectiveFinal < 0m) return -1m;
        decimal mScore = Math.Max(0m, midtermScore);
        decimal fScore = Math.Max(0m, effectiveFinal);
        return Math.Round((mScore * midtermWeight / 100m) + (fScore * finalWeight / 100m), 1);
    }

    public static int CurrentMidtermWeight
    {
        get { lock (_scaleLock) return _currentMidtermWeight; }
    }

    public static int CurrentFinalWeight
    {
        get { lock (_scaleLock) return _currentFinalWeight; }
    }

    public static List<GradeScaleItemModel> GetCurrentScales()
    {
        lock (_scaleLock)
        {
            return _currentScales
                .OrderByDescending(s => s.Min)
                .Select(s => new GradeScaleItemModel
                {
                    Grade = s.Grade,
                    Min = s.Min,
                    Max = s.Max,
                    Coefficient = s.Coefficient,
                    Description = s.Description
                })
                .ToList();
        }
    }

    public static List<GradeScaleItemModel> GetDefaultSelcukScales() => new()
    {
        new GradeScaleItemModel { Grade = "AA", Min = 88, Max = 100, Coefficient = 4.00m, Description = "Mükemmel" },
        new GradeScaleItemModel { Grade = "BA", Min = 80, Max = 87, Coefficient = 3.50m, Description = "Çok İyi" },
        new GradeScaleItemModel { Grade = "BB", Min = 73, Max = 79, Coefficient = 3.00m, Description = "İyi" },
        new GradeScaleItemModel { Grade = "CB", Min = 66, Max = 72, Coefficient = 2.50m, Description = "Orta" },
        new GradeScaleItemModel { Grade = "CC", Min = 60, Max = 65, Coefficient = 2.00m, Description = "Yeterli" },
        new GradeScaleItemModel { Grade = "DC", Min = 50, Max = 59, Coefficient = 1.50m, Description = "Şartlı Geçer" },
        new GradeScaleItemModel { Grade = "FF", Min = 0, Max = 49, Coefficient = 0.00m, Description = "Derste Başarısız" }
    };

    public static List<GradeScaleItemModel> GetActiveScales()
    {
        lock (_scaleLock)
        {
            return _currentScales.ToList();
        }
    }

    public static void SetActiveGradingRegulation(int midtermWeight, int finalWeight, IEnumerable<GradeScaleItemModel>? scales)
    {
        lock (_scaleLock)
        {
            if (midtermWeight + finalWeight == 100)
            {
                _currentMidtermWeight = midtermWeight;
                _currentFinalWeight = finalWeight;
            }

            if (scales != null && scales.Any())
            {
                _currentScales = scales
                    .Where(s => !string.IsNullOrWhiteSpace(s.Grade))
                    .Select(s => new GradeScaleItemModel
                    {
                        Grade = s.Grade.Trim().ToUpperInvariant(),
                        Min = s.Min,
                        Max = s.Max,
                        Coefficient = s.Coefficient,
                        Description = s.Description?.Trim() ?? ""
                    })
                    .OrderByDescending(s => s.Min)
                    .ToList();
            }
        }
    }

    public static string CalculateLetterGrade(decimal score)
    {
        if (score < 0) return "G"; // Sınava girmeyen veya devamsız her koşulda 'G' alır

        decimal rounded = Math.Round(score, 2);

        lock (_scaleLock)
        {
            var ordered = _currentScales.OrderByDescending(s => s.Min).ToList();
            foreach (var scale in ordered)
            {
                if (rounded >= scale.Min)
                {
                    return scale.Grade;
                }
            }
            return ordered.LastOrDefault()?.Grade ?? "FF";
        }
    }

    public static decimal GetGradeCoefficient(string letterGrade)
    {
        if (string.IsNullOrWhiteSpace(letterGrade) || letterGrade.Equals("G", StringComparison.OrdinalIgnoreCase))
            return 0.00m;

        lock (_scaleLock)
        {
            var found = _currentScales.FirstOrDefault(s => s.Grade.Equals(letterGrade.Trim(), StringComparison.OrdinalIgnoreCase));
            return found?.Coefficient ?? 0.00m;
        }
    }

    public static string GetGradeDescription(string letterGrade)
    {
        if (string.IsNullOrWhiteSpace(letterGrade)) return "Bilinmiyor";
        if (letterGrade.Equals("G", StringComparison.OrdinalIgnoreCase)) return "Sınava Girmedi / Devamsız";

        lock (_scaleLock)
        {
            var found = _currentScales.FirstOrDefault(s => s.Grade.Equals(letterGrade.Trim(), StringComparison.OrdinalIgnoreCase));
            return found?.Description ?? "Bilinmiyor";
        }
    }

    public static bool IsPassingGrade(string letterGrade, decimal termAverage, decimal finalScore)
    {
        if (termAverage < 0 || finalScore < 0 || string.Equals(letterGrade, "G", StringComparison.OrdinalIgnoreCase))
            return false;

        lock (_scaleLock)
        {
            var found = _currentScales.FirstOrDefault(s => s.Grade.Equals(letterGrade?.Trim(), StringComparison.OrdinalIgnoreCase));
            if (found != null)
            {
                // Katsayısı 0'dan büyük olan ve FF/FD olmayan harfler geçer kabul edilir
                return found.Coefficient > 0m &&
                       !found.Grade.Equals("FF", StringComparison.OrdinalIgnoreCase) &&
                       !found.Grade.Equals("FD", StringComparison.OrdinalIgnoreCase);
            }
        }

        return termAverage >= 50m && !string.Equals(letterGrade, "FF", StringComparison.OrdinalIgnoreCase);
    }
}
