using System.Globalization;
using ClosedXML.Excel;
using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public class ExcelService : IExcelService
{
    public async Task<List<ExcelStudentDto>> ReadStudentRosterFromExcelAsync(Stream stream)
    {
        ArgumentNullException.ThrowIfNull(stream);

        return await Task.Run(() =>
        {
            var students = new List<ExcelStudentDto>();
            using var workbook = new XLWorkbook(stream);
            var worksheet = workbook.Worksheets.FirstOrDefault();
            if (worksheet == null) return students;

            int headerRowNumber = 1;
            int studentNoCol = -1;
            int fullNameCol = -1;
            int firstNameCol = -1;
            int lastNameCol = -1;
            int departmentCol = -1;

            int lastRowNumber = worksheet.LastRowUsed()?.RowNumber() ?? 0;

            // İlk 10 satırı tarayarak başlık satırını tespit et (OGRENCINO, ADSOYAD, SINAVNOTU veya OBS formatı)
            for (int r = 1; r <= Math.Min(10, lastRowNumber); r++)
            {
                var row = worksheet.Row(r);
                int lastCol = row.LastCellUsed()?.Address.ColumnNumber ?? 0;

                for (int c = 1; c <= lastCol; c++)
                {
                    string text = NormalizeHeaderText(row.Cell(c).GetString());
                    string compact = text.Replace(" ", "");

                    if (studentNoCol == -1 && (compact == "ogrencino" || compact == "ogrno" || compact.Contains("ogrencino") || text.Contains("ogrenci no") || text.Contains("ogr no") || text.Contains("numara") || text == "no" || text.Contains("student")))
                    {
                        studentNoCol = c;
                        headerRowNumber = r;
                    }
                    else if (fullNameCol == -1 && (compact == "adsoyad" || compact == "adisoyadi" || compact.Contains("adsoyad") || text.Contains("adi soyadi") || text.Contains("ad soyad") || text.Contains("ogrenci adi")))
                    {
                        fullNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (firstNameCol == -1 && (compact == "ad" || compact == "adi" || text.Contains("first name")))
                    {
                        firstNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (lastNameCol == -1 && (compact == "soyad" || compact == "soyadi" || text.Contains("last name")))
                    {
                        lastNameCol = c;
                        headerRowNumber = r;
                    }
                    else if (departmentCol == -1 && (compact.Contains("bolum") || compact.Contains("program") || text.Contains("department")))
                    {
                        departmentCol = c;
                    }
                }

                if (studentNoCol != -1 && (fullNameCol != -1 || (firstNameCol != -1 && lastNameCol != -1)))
                {
                    break;
                }
            }

            // Başlık bulunamadıysa varsayılan 1. ve 2. sütunları kullan
            if (studentNoCol == -1) studentNoCol = 1;
            if (fullNameCol == -1 && firstNameCol == -1) fullNameCol = 2;

            for (int r = headerRowNumber + 1; r <= lastRowNumber; r++)
            {
                var row = worksheet.Row(r);
                string studentNo = row.Cell(studentNoCol).GetString().Trim();

                if (string.IsNullOrWhiteSpace(studentNo))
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

    public async Task<List<ExcelBonusGradeDto>> ReadBonusGradesFromExcelAsync(Stream stream)
    {
        ArgumentNullException.ThrowIfNull(stream);

        return await Task.Run(() =>
        {
            var results = new List<ExcelBonusGradeDto>();
            using var workbook = new XLWorkbook(stream);
            var worksheet = workbook.Worksheets.FirstOrDefault();
            if (worksheet == null) return results;

            int headerRowNumber = 1;
            int studentNoCol = -1;
            int bonusCol = -1;
            int fullNameCol = -1;
            int notesCol = -1;

            for (int r = 1; r <= Math.Min(5, worksheet.RowsUsed().Count()); r++)
            {
                var row = worksheet.Row(r);
                int lastCol = row.LastCellUsed()?.Address.ColumnNumber ?? 0;

                for (int c = 1; c <= lastCol; c++)
                {
                    string text = NormalizeHeaderText(row.Cell(c).GetString());

                    if (studentNoCol == -1 && (text.Contains("ogrenci") || text.Contains("no") || text.Contains("numara")))
                        studentNoCol = c;
                    else if (bonusCol == -1 && (text.Contains("bonus") || text.Contains("ek puan") || text.Contains("proje") || text.Contains("odev") || text.Contains("not")))
                        bonusCol = c;
                    else if (fullNameCol == -1 && (text.Contains("ad") || text.Contains("isim")))
                        fullNameCol = c;
                    else if (notesCol == -1 && (text.Contains("aciklama") || text.Contains("not") || text.Contains("detay")))
                        notesCol = c;
                }

                if (studentNoCol != -1 && bonusCol != -1)
                {
                    headerRowNumber = r;
                    break;
                }
            }

            if (studentNoCol == -1) studentNoCol = 1;
            if (bonusCol == -1) bonusCol = 2;

            int totalRows = worksheet.RowsUsed().Count();
            for (int r = headerRowNumber + 1; r <= totalRows; r++)
            {
                var row = worksheet.Row(r);
                string studentNo = row.Cell(studentNoCol).GetString().Trim();
                if (string.IsNullOrWhiteSpace(studentNo))
                    continue;

                decimal bonusScore = 0;
                var cell = row.Cell(bonusCol);
                if (cell.TryGetValue(out double numericVal))
                {
                    bonusScore = (decimal)numericVal;
                }
                else if (decimal.TryParse(cell.GetString().Replace(',', '.'), CultureInfo.InvariantCulture, out decimal parsedVal))
                {
                    bonusScore = parsedVal;
                }

                string? fullName = fullNameCol != -1 ? row.Cell(fullNameCol).GetString().Trim() : null;
                string? notes = notesCol != -1 ? row.Cell(notesCol).GetString().Trim() : null;

                results.Add(new ExcelBonusGradeDto
                {
                    RowIndex = r,
                    StudentNo = studentNo,
                    FullName = fullName,
                    BonusScore = bonusScore,
                    Notes = notes
                });
            }

            return results;
        });
    }

    public async Task<byte[]> GenerateExamAnalysisReportExcelAsync(
        Exam exam,
        ExamStatisticsReportDto statistics,
        List<StudentEvaluationDto> evaluations)
    {
        return await Task.Run(() =>
        {
            using var workbook = new XLWorkbook();

            // 1. Sayfa: Sınıf Listesi (OGRENCINO, ADSOYAD, SINAVNOTU) - Resmi OBS / Sınıf Listesi Şablonu
            var sheetRoster = workbook.Worksheets.Add("Sinif_Listesi");
            sheetRoster.Cell(1, 1).Value = "OGRENCINO";
            sheetRoster.Cell(1, 2).Value = "ADSOYAD";
            sheetRoster.Cell(1, 3).Value = "SINAVNOTU";
            sheetRoster.Cell(1, 4).Value = "HARFNOTU";

            sheetRoster.Range(1, 1, 1, 4).Style
                .Font.SetBold(true)
                .Font.SetFontColor(XLColor.White)
                .Fill.SetBackgroundColor(XLColor.FromHtml("#1F2937"));

            int rosterRow = 2;
            foreach (var eval in evaluations.OrderBy(e => e.StudentNo))
            {
                bool isAbsent = eval.FinalScore < 0 || eval.RawScore < 0 || !eval.IsEnabled || !eval.IsAttended;
                sheetRoster.Cell(rosterRow, 1).Value = eval.StudentNo;
                sheetRoster.Cell(rosterRow, 2).Value = eval.StudentFullName;
                sheetRoster.Cell(rosterRow, 3).Value = isAbsent ? -1 : (double)eval.FinalScore;
                sheetRoster.Cell(rosterRow, 4).Value = isAbsent ? "G" : (string.IsNullOrWhiteSpace(eval.LetterGrade) ? ExamEvaluationService.CalculateLetterGrade(eval.FinalScore) : eval.LetterGrade);

                if (isAbsent)
                {
                    sheetRoster.Cell(rosterRow, 3).Style.Font.SetFontColor(XLColor.FromHtml("#DC2626")).Font.SetBold(true);
                    sheetRoster.Cell(rosterRow, 4).Style.Font.SetFontColor(XLColor.FromHtml("#DC2626")).Font.SetBold(true);
                }
                rosterRow++;
            }
            sheetRoster.Columns().AdjustToContents();

            // 2. Sayfa: Detaylı Öğrenci Sonuçları
            var sheetResults = workbook.Worksheets.Add("Sınav Sonuçları");

            // Başlık Bloğu (Selçuk Üniversitesi Kurumsal Başlık - Yönerge Bölüm 5.4)
            string academicYear = exam.Course?.AcademicYear ?? "2026-2027";
            string semester = exam.Course?.Semester ?? "Güz";
            string department = exam.Course?.Department ?? "Teknoloji Fakültesi";
            string courseTitle = exam.Course != null ? $"{exam.Course.Code} - {exam.Course.Name}" : exam.Title;
            string instructorName = exam.Course?.Instructor != null
                ? $"{exam.Course.Instructor.Title} {exam.Course.Instructor.FullName}".Trim()
                : "Öğretim Elemanı";

            sheetResults.Cell("A1").Value = "SELÇUK ÜNİVERSİTESİ - SINAV DEĞERLENDİRME VE ANALİZ RAPORU";
            sheetResults.Range("A1:J1").Merge().Style
                .Font.SetBold().Font.SetFontSize(14)
                .Font.SetFontColor(XLColor.FromHtml("#1F2937"))
                .Fill.SetBackgroundColor(XLColor.FromHtml("#F5A623"))
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            sheetResults.Cell("A2").Value = $"Akademik Yıl / Dönem: {academicYear} {semester} | Bölüm: {department} | Ders: {courseTitle} | Öğretim Elemanı: {instructorName}";
            sheetResults.Range("A2:J2").Merge().Style
                .Font.SetBold().Font.SetFontSize(10)
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            var gradeComponents = GradeComponents.Parse(exam.ComponentsJson, exam.ProjectWeight);
            string compositionNote = gradeComponents.Count > 0
                ? $" | Not Bileşimi: Sınav %{100 - exam.ProjectWeight} + " + string.Join(" + ", gradeComponents.Select(c => $"{c.Name} %{c.Weight}"))
                : " | Not Bileşimi: Yalnızca sınav";
            sheetResults.Cell("A3").Value = $"Sınav Türü: {exam.Title} ({exam.ExamType}) | Sınav Tarihi: {exam.ExamDate:dd.MM.yyyy} | Rapor Tarihi: {DateTime.Now:dd.MM.yyyy HH:mm} | Soru Sayısı: {exam.TotalQuestions} | Katılan: {statistics.TotalEvaluatedStudents}{compositionNote}";
            sheetResults.Range("A3:J3").Merge().Style
                .Font.SetItalic().Font.SetFontSize(10)
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            // Tablo Başlıkları
            var headerList = new List<string> { "Sıra", "Öğrenci No", "Adı Soyadı", "Kitapçık", "Doğru", "Yanlış", "Boş", "Net", "Nihai Not", "Harf Notu" };
            if (gradeComponents.Count > 0)
            {
                headerList.Add($"Sınav Puanı (%{100 - exam.ProjectWeight})");
                headerList.AddRange(gradeComponents.Select(c => $"{c.Name} (%{c.Weight})"));
            }
            string[] headers = headerList.ToArray();
            for (int i = 0; i < headers.Length; i++)
            {
                var cell = sheetResults.Cell(4, i + 1);
                cell.Value = headers[i];
                cell.Style.Font.SetBold(true)
                    .Font.SetFontColor(XLColor.White)
                    .Fill.SetBackgroundColor(XLColor.FromHtml("#1F2937"))
                    .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
            }

            int rowIdx = 5;
            int counter = 1;
            foreach (var eval in evaluations.OrderByDescending(e => e.FinalScore))
            {
                sheetResults.Cell(rowIdx, 1).Value = counter++;
                sheetResults.Cell(rowIdx, 2).Value = eval.StudentNo;
                sheetResults.Cell(rowIdx, 3).Value = eval.StudentFullName;
                sheetResults.Cell(rowIdx, 4).Value = eval.BookletType;
                sheetResults.Cell(rowIdx, 5).Value = eval.CorrectCount;
                sheetResults.Cell(rowIdx, 6).Value = eval.WrongCount;
                sheetResults.Cell(rowIdx, 7).Value = eval.EmptyCount;
                if (eval.FinalScore < 0 || eval.RawScore < 0 || !eval.IsEnabled || !eval.IsAttended)
                {
                    sheetResults.Cell(rowIdx, 8).Value = "-";
                    sheetResults.Cell(rowIdx, 9).Value = "GİRMEDİ (-1)";
                    sheetResults.Cell(rowIdx, 10).Value = "G";
                }
                else
                {
                    sheetResults.Cell(rowIdx, 8).Value = eval.NetScore;
                    sheetResults.Cell(rowIdx, 9).Value = eval.FinalScore;
                    sheetResults.Cell(rowIdx, 10).Value = (string.IsNullOrWhiteSpace(eval.LetterGrade) ? ExamEvaluationService.CalculateLetterGrade(eval.FinalScore) : eval.LetterGrade);
                    if (gradeComponents.Count > 0)
                    {
                        sheetResults.Cell(rowIdx, 11).Value = eval.RawScore;
                        for (int ci = 0; ci < gradeComponents.Count; ci++)
                        {
                            decimal? cs = eval.ComponentScores != null && eval.ComponentScores.TryGetValue(gradeComponents[ci].Name, out var v) ? v : null;
                            sheetResults.Cell(rowIdx, 12 + ci).Value = cs.HasValue ? cs.Value : "-";
                        }
                    }
                }

                if (rowIdx % 2 == 0)
                {
                    sheetResults.Range(rowIdx, 1, rowIdx, 10).Style.Fill.SetBackgroundColor(XLColor.FromHtml("#F8FAFC"));
                }
                rowIdx++;
            }

            sheetResults.Columns().AdjustToContents();

            // 2. Sayfa: İstatistikler ve Çeldirici Analizi
            var sheetStats = workbook.Worksheets.Add("İstatistikler ve Analiz");

            sheetStats.Cell("A1").Value = "SINAV İSTATİSTİKSEL ÖZETİ";
            sheetStats.Range("A1:D1").Merge().Style
                .Font.SetBold().Font.SetFontSize(12)
                .Fill.SetBackgroundColor(XLColor.FromHtml("#F5A623"))
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            sheetStats.Cell("A3").Value = "Sınıf Ortalaması";
            sheetStats.Cell("B3").Value = (double)statistics.ClassAverage;

            sheetStats.Cell("A4").Value = "Medyan (Ortanca)";
            sheetStats.Cell("B4").Value = (double)statistics.Median;

            sheetStats.Cell("A5").Value = "Mod (En Çok Tekrar Eden)";
            sheetStats.Cell("B5").Value = string.Join(", ", statistics.Modes.Select(m => m.ToString("0.##")));

            sheetStats.Cell("A6").Value = "Standart Sapma";
            sheetStats.Cell("B6").Value = (double)statistics.StandardDeviation;

            sheetStats.Cell("A7").Value = "En Düşük Not";
            sheetStats.Cell("B7").Value = (double)statistics.MinScore;

            sheetStats.Cell("A8").Value = "En Yüksek Not";
            sheetStats.Cell("B8").Value = (double)statistics.MaxScore;

            sheetStats.Range("A3:A8").Style.Font.SetBold(true);

            // Soru Analizi Tablosu
            sheetStats.Cell("A10").Value = "SORU BAZLI BAŞARI, MADDE GÜÇLÜK (p), AYIRT EDİCİLİK (r) VE ÇELDİRİCİ ANALİZİ";
            sheetStats.Range("A10:J10").Merge().Style
                .Font.SetBold().Font.SetFontSize(12)
                .Fill.SetBackgroundColor(XLColor.FromHtml("#1F2937"))
                .Font.SetFontColor(XLColor.White)
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            string[] statHeaders = { "Soru No", "Doğru Şık", "Başarı (%)", "Güçlük (p)", "Ayırt Edicilik (r)", "% A", "% B", "% C", "% D", "% E / Boş" };
            for (int i = 0; i < statHeaders.Length; i++)
            {
                var cell = sheetStats.Cell(11, i + 1);
                cell.Value = statHeaders[i];
                cell.Style.Font.SetBold(true).Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
            }

            int qRow = 12;
            foreach (var distractor in statistics.DistractorAnalysis)
            {
                var successRate = statistics.QuestionSuccessRates.FirstOrDefault(q => q.QuestionNumber == distractor.QuestionNumber);

                sheetStats.Cell(qRow, 1).Value = distractor.QuestionNumber;
                // Kitapçıklarda doğru şık farklıdır; her kitapçığın doğru şıkkı ayrı yazılır.
                sheetStats.Cell(qRow, 2).Value = distractor.Booklets.Count > 1
                    ? string.Join(" / ", distractor.Booklets.Select(b => $"{b.BookletType}: {b.CorrectOption}"))
                    : distractor.CorrectOption;
                sheetStats.Cell(qRow, 3).Value = $"{successRate?.SuccessPercentage ?? 0:0.#}%";
                sheetStats.Cell(qRow, 4).Value = $"{successRate?.DifficultyIndex ?? 0:0.00} ({successRate?.DifficultyInterpretation ?? "Orta"})";
                sheetStats.Cell(qRow, 5).Value = $"{successRate?.DiscriminationIndex ?? 0:0.00} ({successRate?.DiscriminationInterpretation ?? "İyi"})";

                sheetStats.Cell(qRow, 6).Value = $"{GetOptPct(distractor, "A"):0.#}%";
                sheetStats.Cell(qRow, 7).Value = $"{GetOptPct(distractor, "B"):0.#}%";
                sheetStats.Cell(qRow, 8).Value = $"{GetOptPct(distractor, "C"):0.#}%";
                sheetStats.Cell(qRow, 9).Value = $"{GetOptPct(distractor, "D"):0.#}%";
                sheetStats.Cell(qRow, 10).Value = $"{GetOptPct(distractor, "E"):0.#}% / {GetOptPct(distractor, "Empty"):0.#}%";

                qRow++;
            }

            sheetStats.Columns().AdjustToContents();

            using var memoryStream = new MemoryStream();
            workbook.SaveAs(memoryStream);
            return memoryStream.ToArray();
        });
    }

    public async Task<byte[]> GenerateTermGradeReportExcelAsync(
        Course course,
        List<StudentTermGradeDto> students,
        int midtermWeight,
        int finalWeight)
    {
        return await Task.Run(() =>
        {
            using var workbook = new XLWorkbook();
            var sheet = workbook.Worksheets.Add("Dönem Sonu Harf Notları");

            // 1. Selçuk Üniversitesi OBS Kurumsal Başlık
            sheet.Cell("A1").Value = "SELÇUK ÜNİVERSİTESİ — DÖNEM SONU HARF NOTLARI VE BAŞARI LİSTESİ";
            sheet.Range("A1:H1").Merge().Style
                .Font.SetBold().Font.SetFontSize(14)
                .Font.SetFontColor(XLColor.FromHtml("#1F2937"))
                .Fill.SetBackgroundColor(XLColor.FromHtml("#F5A623"))
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            string instructorTitle = course.Instructor != null
                ? $"{course.Instructor.Title} {course.Instructor.FullName}".Trim()
                : "Öğretim Üyesi";

            sheet.Cell("A2").Value = $"Ders: {course.Code} - {course.Name} | Bölüm: {course.Department} | Dönem: {course.AcademicYear} {course.Semester} | Öğretim Elemanı: {instructorTitle}";
            sheet.Range("A2:H2").Merge().Style
                .Font.SetItalic().Font.SetFontSize(10)
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            sheet.Cell("A3").Value = $"Resmi Ağırlık Dağılımı: Vize Sınavı %{midtermWeight} + Final Sınavı %{finalWeight} | Toplam Öğrenci Sayısı: {students.Count}";
            sheet.Range("A3:H3").Merge().Style
                .Font.SetFontSize(10).Font.SetBold(true)
                .Font.SetFontColor(XLColor.FromHtml("#4B5563"))
                .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);

            // Tablo Başlıkları
            string[] headers = {
                "Sıra",
                "Öğrenci No",
                "Adı Soyadı",
                $"Vize (%{midtermWeight})",
                "Final",
                "Bütünleme",
                $"Baz Alınan (%{finalWeight})",
                "Ağırlıklı Not",
                "Harf Notu",
                "Sonuç Durumu"
            };

            for (int i = 0; i < headers.Length; i++)
            {
                var cell = sheet.Cell(5, i + 1);
                cell.Value = headers[i];
                cell.Style.Font.SetBold(true)
                    .Font.SetFontColor(XLColor.White)
                    .Fill.SetBackgroundColor(XLColor.FromHtml("#1F2937"))
                    .Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
            }

            int rowIdx = 6;
            int counter = 1;
            foreach (var student in students.OrderBy(s => s.StudentNo))
            {
                // Ekrandaki dönem analiziyle aynı değer: sunucuda dondurulmuş bütünleme kuralıyla hesaplanmış etkin final.
                decimal effectiveFinal = student.EffectiveFinalScore;

                sheet.Cell(rowIdx, 1).Value = counter++;
                sheet.Cell(rowIdx, 2).Value = student.StudentNo;
                sheet.Cell(rowIdx, 3).Value = student.FullName;
                sheet.Cell(rowIdx, 4).Value = student.MidtermScore < 0 ? "GİRMEDİ" : (double)student.MidtermScore;
                sheet.Cell(rowIdx, 5).Value = student.FinalScore < 0 ? "GİRMEDİ" : (double)student.FinalScore;
                sheet.Cell(rowIdx, 6).Value = (student.ResitScore.HasValue && student.ResitScore.Value >= 0) ? (double)student.ResitScore.Value : "-";
                sheet.Cell(rowIdx, 7).Value = effectiveFinal < 0 ? "GİRMEDİ" : (double)effectiveFinal;
                sheet.Cell(rowIdx, 8).Value = student.TermAverage < 0 ? "-" : (double)student.TermAverage;
                sheet.Cell(rowIdx, 9).Value = student.TermAverage < 0 ? "G" : student.LetterGrade;
                sheet.Cell(rowIdx, 10).Value = student.TermAverage < 0 ? "DEVAMSIZ" : (student.IsPassed ? "GEÇTİ" : "KALDI");

                // Hizalamalar
                sheet.Cell(rowIdx, 1).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
                sheet.Cell(rowIdx, 2).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center).Font.SetBold(true);
                sheet.Cell(rowIdx, 4).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
                sheet.Cell(rowIdx, 5).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
                sheet.Cell(rowIdx, 6).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center);
                sheet.Cell(rowIdx, 7).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center).Font.SetBold(true);
                sheet.Cell(rowIdx, 8).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center).Font.SetBold(true);
                sheet.Cell(rowIdx, 9).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center).Font.SetBold(true);
                sheet.Cell(rowIdx, 10).Style.Alignment.SetHorizontal(XLAlignmentHorizontalValues.Center).Font.SetBold(true);

                if (student.IsPassed)
                {
                    sheet.Cell(rowIdx, 10).Style.Font.SetFontColor(XLColor.FromHtml("#059669"));
                }
                else
                {
                    sheet.Cell(rowIdx, 10).Style.Font.SetFontColor(XLColor.FromHtml("#DC2626"));
                }

                if (rowIdx % 2 == 1)
                {
                    sheet.Range(rowIdx, 1, rowIdx, 10).Style.Fill.SetBackgroundColor(XLColor.FromHtml("#F8FAFC"));
                }

                rowIdx++;
            }

            sheet.Columns().AdjustToContents();

            using var memoryStream = new MemoryStream();
            workbook.SaveAs(memoryStream);
            return memoryStream.ToArray();
        });
    }

    private static double GetOptPct(QuestionDistractorAnalysisDto distractor, string key)
    {
        if (distractor.OptionDistributions.TryGetValue(key, out var opt))
            return opt.Percentage;
        return 0;
    }

    private static string NormalizeHeaderText(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;

        return text.Trim()
            .Replace('İ', 'i')
            .Replace('I', 'i')
            .Replace('ı', 'i')
            .Replace('Ğ', 'g')
            .Replace('ğ', 'g')
            .Replace('Ü', 'u')
            .Replace('ü', 'u')
            .Replace('Ş', 's')
            .Replace('ş', 's')
            .Replace('Ö', 'o')
            .Replace('ö', 'o')
            .Replace('Ç', 'c')
            .Replace('ç', 'c')
            .ToLowerInvariant();
    }
}
