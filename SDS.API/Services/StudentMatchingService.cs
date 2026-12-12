using System.Text;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// Sınıf Listesi (Excel) ile Optik Form (TXT) Akıllı Eşleştirme Motoru
/// </summary>
public class StudentMatchingService : IStudentMatchingService
{
    private readonly ILogger<StudentMatchingService> _logger;

    public StudentMatchingService(ILogger<StudentMatchingService> logger)
    {
        _logger = logger;
    }

    /// <summary>
    /// Sisteme yüklenen sınıf listesi Excel dosyasından dinamik başlık algılayarak
    /// (1. satırda OGRENCINO, ADSOYAD, SINAVNOTU veya OBS formatı) öğrenci kayıtlarını okur.
    /// </summary>
    public async Task<List<ExcelStudentDto>> ReadStudentRosterFromExcelAsync(Stream stream)
    {
        ArgumentNullException.ThrowIfNull(stream);

        return await Task.Run(() =>
        {
            var students = new List<ExcelStudentDto>();
            using var workbook = new XLWorkbook(stream);
            var worksheet = workbook.Worksheets.FirstOrDefault();
            if (worksheet == null) return students;

            int headerRowNumber = -1;
            int studentNoCol = -1;
            int fullNameCol = -1;
            int firstNameCol = -1;
            int lastNameCol = -1;
            int departmentCol = -1;
            int examGradeCol = -1;

            int lastRowNumber = worksheet.LastRowUsed()?.RowNumber() ?? 0;

            // İlk 10 satırı tarayarak başlıkları büyük/küçük harf duyarsız ve Türkçe karakter normalize ederek tespit et
            for (int r = 1; r <= Math.Min(10, lastRowNumber); r++)
            {
                var row = worksheet.Row(r);
                int lastCol = row.LastCellUsed()?.Address.ColumnNumber ?? 0;

                for (int c = 1; c <= lastCol; c++)
                {
                    string rawHeader = row.Cell(c).GetString();
                    string text = NormalizeTurkishUpper(rawHeader);
                    string compact = text.Replace(" ", "");

                    if (studentNoCol == -1 && (
                        compact == "OGRENCINO" ||
                        compact == "OGRNO" ||
                        compact == "OGRENCINUMARASI" ||
                        compact == "NUMARA" ||
                        compact == "NO" ||
                        compact.Contains("OGRENCINO") ||
                        text.Contains("OGRENCI NO") ||
                        text.Contains("OGR NO") ||
                        text.Contains("STUDENT")))
                    {
                        studentNoCol = c;
                        headerRowNumber = r;
                    }
                    else if (fullNameCol == -1 && (
                        compact == "ADSOYAD" ||
                        compact == "ADISOYADI" ||
                        compact == "OGRENCIADI" ||
                        compact.Contains("ADSOYAD") ||
                        compact.Contains("ADISOYADI") ||
                        text.Contains("ADI SOYADI") ||
                        text.Contains("AD SOYAD") ||
                        text.Contains("OGRENCI ADI") ||
                        text.Contains("NAME")))
                    {
                        fullNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (examGradeCol == -1 && (
                        compact == "SINAVNOTU" ||
                        compact == "NOT" ||
                        compact == "NOTU" ||
                        compact == "PUAN" ||
                        compact.Contains("SINAVNOTU") ||
                        text.Contains("SINAV NOTU")))
                    {
                        examGradeCol = c;
                    }
                    else if (firstNameCol == -1 && (compact == "AD" || compact == "ADI" || text.Contains("FIRST NAME")))
                    {
                        firstNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (lastNameCol == -1 && (compact == "SOYAD" || compact == "SOYADI" || text.Contains("LAST NAME")))
                    {
                        lastNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (departmentCol == -1 && (compact.Contains("BOLUM") || compact.Contains("PROGRAM") || text.Contains("DEPARTMENT")))
                    {
                        departmentCol = c;
                    }
                }

                if (studentNoCol != -1 && (fullNameCol != -1 || (firstNameCol != -1 && lastNameCol != -1)))
                {
                    break;
                }
            }

            // Başlık satırı bulunduysa hemen altındaki satırdan (örn: 1. satır başlıksa 2. satırdan) başla
            int startRow = headerRowNumber > 0 ? headerRowNumber + 1 : 2;
            if (studentNoCol == -1) studentNoCol = 1; // Yeni formatta 1: OGRENCINO
            if (fullNameCol == -1 && firstNameCol == -1) fullNameCol = 2; // Yeni formatta 2: ADSOYAD

            for (int r = startRow; r <= lastRowNumber; r++)
            {
                var row = worksheet.Row(r);
                string studentNo = row.Cell(studentNoCol).GetString().Trim();

                // Eğer varsayılan sütun boşsa veya sıra numarasıysa, 1. veya 2. sütunda öğrenci no formatında rakam ara
                if ((string.IsNullOrWhiteSpace(studentNo) || studentNo.Length < 5) && studentNoCol != 2)
                {
                    var altNo2 = row.Cell(2).GetString().Trim();
                    if (Regex.IsMatch(altNo2, @"^\d{6,12}$"))
                    {
                        studentNo = altNo2;
                        if (fullNameCol == 2) fullNameCol = 3;
                    }
                }
                else if (string.IsNullOrWhiteSpace(studentNo) && studentNoCol != 1)
                {
                    var altNo1 = row.Cell(1).GetString().Trim();
                    if (Regex.IsMatch(altNo1, @"^\d{6,12}$"))
                    {
                        studentNo = altNo1;
                        if (fullNameCol == 3) fullNameCol = 2;
                    }
                }

                if (string.IsNullOrWhiteSpace(studentNo))
                    continue;

                // Başlık tekrarı satırıysa atla
                string cleanCheck = NormalizeTurkishUpper(studentNo).Replace(" ", "");
                if (cleanCheck.Contains("OGRENCI") || cleanCheck.Contains("NUMARA") || cleanCheck == "NO")
                    continue;

                string fullName;
                if (fullNameCol != -1)
                {
                    fullName = row.Cell(fullNameCol).GetString().Trim();
                }
                else if (firstNameCol != -1 && lastNameCol != -1)
                {
                    fullName = $"{row.Cell(firstNameCol).GetString().Trim()} {row.Cell(lastNameCol).GetString().Trim()}".Trim();
                }
                else
                {
                    fullName = string.Empty;
                }

                string? department = departmentCol != -1 ? row.Cell(departmentCol).GetString().Trim() : null;

                students.Add(new ExcelStudentDto
                {
                    RowIndex = r,
                    StudentNo = studentNo,
                    FullName = fullName,
                    Department = department
                });
            }

            return students;
        });
    }

    /// <summary>
    /// Sabit genişlikli (Fixed-Width) ve hibrit optik satırları ayrıştırır.
    /// </summary>
    public List<ParsedOpticalStudentDto> ParseOpticalLines(
        IEnumerable<string> lines,
        OpticalFormatSetting? formatSetting = null)
    {
        var parser = new OpticalParserService();
        var effectiveSetting = formatSetting ?? new OpticalFormatSetting
        {
            Name = "Selçuk Üniversitesi Standart 25-Soru Sabit Genişlikli Formu",
            StudentNoStart = 0,
            StudentNoLength = 9,
            BookletTypeStart = 20,
            BookletTypeLength = 1,
            StudentNameStart = 21,
            StudentNameLength = 21,
            AnswersStart = 42,
            AnswersLength = 25
        };

        return parser.ParseOpticalLines(lines, effectiveSetting);
    }

    public const double MatchingThreshold = 70.0; // Eşleşme Eşiği: %70

    /// <summary>
    /// Hibrit Levenshtein Algoritması:
    /// Skor = (%60 Numara Benzerliği) + (%40 İsim Benzerliği [Levenshtein Distance kullan])
    /// İsimleri karşılaştırırken Türkçe karakterleri (İ-I, Ş-S vb.) normalize eder ve büyük harfe çevirir.
    /// Eşleşme Kuralı: Toplam skoru %70 ve üzerinde olanları eşleştirir.
    /// Sınırın altında kalanları veya eşleşmeyenleri EŞLEŞMEDİ statüsüyle işaretler.
    /// </summary>
    public StudentMatchingResultDto MatchStudents(
        IEnumerable<ParsedOpticalStudentDto>? opticalStudents,
        IEnumerable<ExcelStudentDto>? rosterStudents)
    {
        // Yönerge: gerçek veri yerine örnek (seed) veri ASLA karıştırılmaz. Dosya yoksa liste boş kalır.
        var optList = opticalStudents?.ToList() ?? new List<ParsedOpticalStudentDto>();
        var availableRoster = rosterStudents?.ToList() ?? new List<ExcelStudentDto>();

        var result = new StudentMatchingResultDto();

        foreach (var optical in optList)
        {
            // Otomatik Cevap Anahtarı Satırı Koruması: 000000000 numaralı ve isimsiz satırları eşleştirmeye sokma
            string rawDigitsOnly = NormalizeStudentNo(optical.StudentNo);
            if (optical.IsAnswerKey || (!string.IsNullOrEmpty(rawDigitsOnly) && rawDigitsOnly.All(c => c == '0') && string.IsNullOrWhiteSpace(optical.StudentFullName)))
            {
                continue;
            }

            string normOptNo = NormalizeStudentNo(optical.StudentNo);
            string rawSpacedOptNo = NormalizeSpacedStudentNo(optical.StudentNo);
            string normOptName = NormalizeTurkishUpper(optical.StudentFullName);

            // 1. Öncelik: Tam Birebir Eşleşme
            var exactMatch = availableRoster.FirstOrDefault(r =>
                string.Equals(NormalizeStudentNo(r.StudentNo), normOptNo, StringComparison.OrdinalIgnoreCase) &&
                (string.IsNullOrEmpty(normOptName) ||
                 string.IsNullOrEmpty(NormalizeTurkishUpper(r.FullName)) ||
                 CalculateSimilarity(normOptName, NormalizeTurkishUpper(r.FullName)) >= MatchingThreshold));

            if (exactMatch != null)
            {
                availableRoster.Remove(exactMatch);
                result.MatchedStudents.Add(new MatchedStudentPairDto
                {
                    StudentNo = exactMatch.StudentNo,
                    FullName = !string.IsNullOrWhiteSpace(exactMatch.FullName) ? exactMatch.FullName : optical.StudentFullName,
                    OpticalData = optical,
                    RosterData = exactMatch
                });
                continue;
            }

            // 2. Hibrit Levenshtein Algoritması:
            // Skor = (%60 Numara Benzerliği) + (%40 İsim Benzerliği)
            // (Örn: Optikte "1234567 9" ve "AD SOYAD" -> Excel'deki "123456789 - AD SOYAD" ile yüksek skorla otomatik eşleşir)
            ExcelStudentDto? bestCandidate = null;
            double highestScore = 0.0;
            var candidateSuggestions = new List<FuzzyMatchCandidateDto>();

            foreach (var roster in availableRoster)
            {
                string normRosterNo = NormalizeStudentNo(roster.StudentNo);
                string normRosterName = NormalizeTurkishUpper(roster.FullName);

                double noSimilarity = CalculateSimilarity(normOptNo, normRosterNo);
                if (!string.IsNullOrEmpty(rawSpacedOptNo) && rawSpacedOptNo.Contains(' '))
                {
                    // Boşluklu kodlanmış numara (örn: "1234567 9" vs "123456789") pozisyonel karşılaştırması
                    double positionalSim = CalculateSimilarity(rawSpacedOptNo, normRosterNo);
                    if (positionalSim > noSimilarity)
                    {
                        noSimilarity = positionalSim;
                    }
                }

                double nameSimilarity = CalculateSimilarity(normOptName, normRosterName);

                // Bitişik yazılmış isim kontrolü (Örn: AHMETYILMAZ vs AHMET YILMAZ)
                if (!string.IsNullOrEmpty(normOptName) && !string.IsNullOrEmpty(normRosterName))
                {
                    double noSpaceSim = CalculateSimilarity(normOptName.Replace(" ", ""), normRosterName.Replace(" ", ""));
                    if (noSpaceSim > nameSimilarity)
                    {
                        nameSimilarity = noSpaceSim;
                    }
                }

                // Skor = (%60 Numara Benzerliği) + (%40 İsim Benzerliği)
                double hybridScore = (0.60 * noSimilarity) + (0.40 * nameSimilarity);

                if (hybridScore > highestScore)
                {
                    highestScore = hybridScore;
                    bestCandidate = roster;
                }

                if (hybridScore >= 40.0)
                {
                    candidateSuggestions.Add(new FuzzyMatchCandidateDto
                    {
                        StudentNo = roster.StudentNo,
                        FullName = roster.FullName,
                        EditDistance = ComputeLevenshteinDistance(normOptNo, normRosterNo) + ComputeLevenshteinDistance(normOptName, normRosterName),
                        SimilarityPercentage = Math.Round(hybridScore, 1)
                    });
                }
            }

            // Eşleşme Kuralı: Toplam skoru %70 ve üzerinde olanlar ÖNERİLİR; numara birebir tutmadığı için
            // "şüpheli" olarak işaretlenir ve öğretim elemanı onaylamadan değerlendirmeye alınmaz (Yönerge 3.3).
            if (bestCandidate != null && highestScore >= MatchingThreshold)
            {
                availableRoster.Remove(bestCandidate);
                result.MatchedStudents.Add(new MatchedStudentPairDto
                {
                    StudentNo = bestCandidate.StudentNo,
                    FullName = !string.IsNullOrWhiteSpace(bestCandidate.FullName) ? bestCandidate.FullName : optical.StudentFullName,
                    OpticalData = optical,
                    RosterData = bestCandidate,
                    IsSuspicious = true,
                    MatchScore = Math.Round(highestScore, 1),
                    MatchReason = $"Optik no '{optical.StudentNo}' / ad '{optical.StudentFullName}' ↔ liste no '{bestCandidate.StudentNo}' / ad '{bestCandidate.FullName}' (benzerlik %{Math.Round(highestScore, 1)}). Onay gerekir."
                });
            }
            else
            {
                // Sınırın altında kalanları veya eşleşmeyenleri EŞLEŞMEDİ statüsüyle işaretle
                result.UnmatchedOptical.Add(new UnmatchedOpticalItemDto
                {
                    OpticalStudent = optical,
                    Reason = highestScore > 0
                        ? $"EŞLEŞMEDİ: Benzerlik skoru %{MatchingThreshold} sınırının altında kaldı (En yakın aday: %{Math.Round(highestScore, 1)})."
                        : "EŞLEŞMEDİ: Sınıf listesinde eşleşen öğrenci bulunamadı.",
                    SuggestedMatches = candidateSuggestions.OrderByDescending(s => s.SimilarityPercentage).Take(3).ToList()
                });
            }
        }

        // Sınıf listesinde olup optikte bulunmayanlar
        result.UnmatchedRoster = availableRoster;

        return result;
    }

    /// <summary>
    /// Türkçe karakterleri (İ-I, Ş-S, Ğ-G, Ü-U, Ö-O, Ç-C) normalize eder ve büyük harfe çevirir.
    /// </summary>
    public static string NormalizeTurkishUpper(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;

        var sb = new StringBuilder(text.Length);
        foreach (char c in text.Trim())
        {
            char upper = c switch
            {
                'i' or 'İ' or 'ı' or 'I' => 'I',
                'ş' or 'Ş' => 'S',
                'ğ' or 'Ğ' => 'G',
                'ü' or 'Ü' => 'U',
                'ö' or 'Ö' => 'O',
                'ç' or 'Ç' => 'C',
                _ => char.ToUpperInvariant(c)
            };

            if (char.IsLetterOrDigit(upper) || char.IsWhiteSpace(upper))
            {
                sb.Append(upper);
            }
        }

        return Regex.Replace(sb.ToString(), @"\s+", " ").Trim();
    }

    public static string NormalizeStudentNo(string? no)
    {
        if (string.IsNullOrWhiteSpace(no)) return string.Empty;
        return new string(no.Where(char.IsDigit).ToArray()).Trim();
    }

    public static string NormalizeSpacedStudentNo(string? no)
    {
        if (string.IsNullOrWhiteSpace(no)) return string.Empty;
        return new string(no.Trim().Where(c => char.IsDigit(c) || c == ' ').ToArray());
    }

    public static int ComputeLevenshteinDistance(string s, string t)
    {
        if (string.IsNullOrEmpty(s)) return t?.Length ?? 0;
        if (string.IsNullOrEmpty(t)) return s.Length;

        int n = s.Length;
        int m = t.Length;
        int[,] d = new int[n + 1, m + 1];

        for (int i = 0; i <= n; d[i, 0] = i++) { }
        for (int j = 0; j <= m; d[0, j] = j++) { }

        for (int i = 1; i <= n; i++)
        {
            for (int j = 1; j <= m; j++)
            {
                int cost = (t[j - 1] == s[i - 1]) ? 0 : 1;
                d[i, j] = Math.Min(
                    Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1),
                    d[i - 1, j - 1] + cost);
            }
        }
        return d[n, m];
    }

    public static double CalculateSimilarity(string s1, string s2)
    {
        if (string.Equals(s1, s2, StringComparison.OrdinalIgnoreCase)) return 100.0;
        int maxLen = Math.Max(s1.Length, s2.Length);
        if (maxLen == 0) return 100.0;
        int distance = ComputeLevenshteinDistance(s1, s2);
        return Math.Max(0.0, (1.0 - (double)distance / maxLen) * 100.0);
    }

    private static string ExtractField(string line, int start, int length)
    {
        if (string.IsNullOrEmpty(line) || start >= line.Length)
            return string.Empty;

        int actualLength = Math.Min(length, line.Length - start);
        return line.Substring(start, actualLength);
    }
}
