using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.DTOs;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/exam-wizard")]
public class ExamWizardController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IOpticalParserService _opticalParser;
    private readonly IExcelService _excelService;
    private readonly IExamEvaluationService _evaluationService;
    private readonly IStudentMatchingService _studentMatchingService;
    private readonly IAiOutcomeMappingService _aiMappingService;
    private readonly IGeminiService _geminiService;

    public ExamWizardController(
        AppDbContext context,
        IOpticalParserService opticalParser,
        IExcelService excelService,
        IExamEvaluationService evaluationService,
        IStudentMatchingService studentMatchingService,
        IAiOutcomeMappingService aiMappingService,
        IGeminiService geminiService)
    {
        _context = context;
        _opticalParser = opticalParser;
        _excelService = excelService;
        _evaluationService = evaluationService;
        _studentMatchingService = studentMatchingService;
        _aiMappingService = aiMappingService;
        _geminiService = geminiService;
    }

    [HttpPost("upload-files")]
    [Consumes("multipart/form-data")]
    public async Task<ActionResult<WizardUploadResponseDto>> UploadFiles(
        IFormFile? opticalFile,
        IFormFile? rosterFile,
        [FromForm] int? opticalSettingId)
    {
        if (opticalFile == null && rosterFile == null)
        {
            return BadRequest(new { message = "Lütfen en az bir dosya (optik txt veya sınıf listesi xlsx) yükleyiniz." });
        }

        // 1. Optik Form Ayarını Yükle
        OpticalFormatSetting? setting = null;
        if (opticalSettingId.HasValue && opticalSettingId.Value > 0)
        {
            setting = await _context.OpticalFormatSettings.FindAsync(opticalSettingId.Value);
        }
        setting ??= await _context.OpticalFormatSettings.OrderByDescending(s => s.Id).FirstOrDefaultAsync() ?? new OpticalFormatSetting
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

        // 2. Optik Dosyayı Parse Et (.txt ve .docx destekli)
        var rawParsedOpticalRows = new List<ParsedOpticalStudentDto>();
        if (opticalFile != null)
        {
            using var opticalStream = opticalFile.OpenReadStream();
            rawParsedOpticalRows = await _opticalParser.ParseOpticalTextAsync(opticalStream, setting);
        }

        // Otomatik Cevap Anahtarı Tespiti:
        // Öğrenci numarası 000000000 olan ve Ad Soyad alanı boş olan satırları normal öğrenci olarak ekleme;
        // bunları doğrudan ilgili kitapçığın (A, B vb.) Cevap Anahtarı olarak ayır.
        var detectedAnswerKeys = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var parsedOpticalStudents = new List<ParsedOpticalStudentDto>();

        foreach (var row in rawParsedOpticalRows)
        {
            string digitsOnly = new string((row.StudentNo ?? string.Empty).Where(char.IsDigit).ToArray());
            bool isAllZeros = !string.IsNullOrEmpty(digitsOnly) && digitsOnly.All(c => c == '0');
            bool isAnswerKeyRow = row.IsAnswerKey || (isAllZeros && string.IsNullOrWhiteSpace(row.StudentFullName));

            if (isAnswerKeyRow)
            {
                string keyBooklet = string.IsNullOrWhiteSpace(row.BookletType) ? "A" : row.BookletType.Trim().ToUpperInvariant();
                if (!string.IsNullOrWhiteSpace(row.Answers))
                {
                    detectedAnswerKeys[keyBooklet] = row.Answers;
                }
            }
            else
            {
                parsedOpticalStudents.Add(row);
            }
        }

        // 3. Excel Sınıf Listesini Parse Et (Dinamik başlık algılama: 1. satır OGRENCINO, ADSOYAD, SINAVNOTU veya OBS formatı)
        var rosterStudents = new List<ExcelStudentDto>();
        if (rosterFile != null)
        {
            using var excelStream = rosterFile.OpenReadStream();
            rosterStudents = await _studentMatchingService.ReadStudentRosterFromExcelAsync(excelStream);
        }

        // Yönerge: Gerçek sınav verisine örnek/sahte öğrenci ASLA karıştırılmaz.
        if (!parsedOpticalStudents.Any() && !rosterStudents.Any())
        {
            return BadRequest(new { message = "Yüklenen dosyalarda okunabilir öğrenci kaydı bulunamadı. Optik şablonu ve sınıf listesi biçimini kontrol ediniz." });
        }

        // 4. Öğrencileri Eşleştir (Akıllı Hibrit Levenshtein Motoru: %60 Numara + %40 İsim, Eşik: %70)
        var matchingResult = _studentMatchingService.MatchStudents(parsedOpticalStudents, rosterStudents);

        // Kitapçık tipleri (hem cevap anahtarı satırlarından hem de öğrenci satırlarından) ve algılanan soru sayısı
        var detectedBooklets = parsedOpticalStudents
            .Select(s => s.BookletType)
            .Concat(detectedAnswerKeys.Keys)
            .Where(b => !string.IsNullOrWhiteSpace(b))
            .Select(b => b.Trim().ToUpperInvariant())
            .Distinct()
            .OrderBy(b => b)
            .ToList();

        if (detectedBooklets.Count == 0)
        {
            detectedBooklets.Add("A");
        }

        int maxStudentAnsLen = parsedOpticalStudents.Any() ? parsedOpticalStudents.Max(s => s.Answers.Length) : 0;
        int maxKeyAnsLen = detectedAnswerKeys.Any() ? detectedAnswerKeys.Values.Max(v => v.Length) : 0;
        int detectedQuestionCount = Math.Max(maxStudentAnsLen, maxKeyAnsLen);
        if (detectedQuestionCount <= 0)
        {
            detectedQuestionCount = setting.AnswersLength > 0 ? setting.AnswersLength : 25;
        }

        string? detectedExamTypeChar = parsedOpticalStudents.FirstOrDefault(s => !string.IsNullOrEmpty(s.ExamTypeChar))?.ExamTypeChar;
        string? detectedExamTypeName = detectedExamTypeChar switch
        {
            "1" or "V" => "Vize",
            "2" or "F" => "Final",
            "3" or "B" => "Bütünleme",
            _ => null
        };

        return Ok(new WizardUploadResponseDto
        {
            OpticalStudents = parsedOpticalStudents,
            RosterStudents = rosterStudents,
            MatchingResult = matchingResult,
            DetectedBookletTypes = detectedBooklets,
            DetectedAnswerKeys = detectedAnswerKeys,
            DetectedQuestionCount = detectedQuestionCount,
            DetectedExamType = detectedExamTypeName
        });
    }

    [HttpPost("evaluate")]
    public ActionResult<WizardEvaluateResponseDto> Evaluate([FromBody] WizardEvaluateRequestDto request)
    {
        if (request.OpticalStudents == null || request.OpticalStudents.Count == 0)
        {
            return BadRequest(new { message = "Değerlendirilecek optik öğrenci verisi bulunamadı." });
        }

        if (request.AnswerKeys == null || request.AnswerKeys.Count == 0)
        {
            return BadRequest(new { message = "Lütfen en az bir kitapçık için cevap anahtarı giriniz." });
        }

        var keys = request.AnswerKeys.Select(k => new AnswerKey
        {
            BookletType = k.BookletType,
            Answers = k.Answers,
            Description = k.Description
        }).ToList();

        var gradingRule = new GradingRule
        {
            WrongAnswerPenalty = request.WrongAnswerPenalty,
            DefaultQuestionPoint = request.DefaultQuestionPoint ?? (request.TotalQuestions > 0 ? 100m / request.TotalQuestions : 5m)
        };

        // 1. Puanlama Motorunu Çalıştır (Optik öğrenciler + Sınıf listesinde olup optikte yer almayanlar)
        var evaluations = _evaluationService.EvaluateExam(
            request.OpticalStudents,
            keys,
            gradingRule,
            request.CancelledQuestions,
            request.RosterStudents);

        // 2. İsteğe Bağlı Bonus Puanları Ekle (Yalnızca sınava katılan / aktif öğrencilere)
        if (request.BonusGrades != null && request.BonusGrades.Count > 0)
        {
            var overCap = request.BonusGrades.Where(b => Math.Abs(b.BonusScore) > GradeComponents.MaxBonusPoints).Select(b => b.StudentNo).Take(5).ToList();
            if (overCap.Count > 0)
            {
                return BadRequest(new { message = $"Bonus puan en fazla ±{GradeComponents.MaxBonusPoints:0.##} olabilir. Sınırı aşan öğrenciler: {string.Join(", ", overCap)}" });
            }
            var bonusMap = request.BonusGrades.ToDictionary(b => b.StudentNo.Trim(), b => b.BonusScore);
            foreach (var eval in evaluations)
            {
                // MUTLAK PUAN KORUMASI:
                // Sınava girmeyen (Score == -1 veya IsEnabled == false) öğrenciler bonustan kesinlikle muaf tutulur
                if (!eval.IsEnabled || !eval.IsAttended || eval.RawScore < 0 || eval.FinalScore < 0)
                {
                    eval.RawScore = -1m;
                    eval.FinalScore = -1m;
                    eval.LetterGrade = "G";
                    continue;
                }

                if (bonusMap.TryGetValue(eval.StudentNo.Trim(), out decimal bonus))
                {
                    eval.FinalScore = Math.Min(100m, Math.Max(0m, eval.RawScore + bonus));
                    eval.LetterGrade = ExamEvaluationService.CalculateLetterGrade(eval.FinalScore);
                }
            }
        }

        // 3. İstatistiki ve Çeldirici Analizlerini Hesapla. Kitapçık eşleştirmesi varsa aynı soru tüm kitapçıklarda
        //    tek soru sayılır (cevaplar ana kitapçığa çevrilerek istatistik çıkarılır; öğrenci listesi değişmez).
        var (canonicalizer, mappingErrors) = BookletCanonicalizer.Build(request.BookletMappings, request.TotalQuestions);
        if (mappingErrors.Count > 0)
        {
            return BadRequest(new { message = "Kitapçık eşleştirmesi geçersiz.", errors = mappingErrors.Take(20) });
        }
        var statsInput = canonicalizer!.HasMappings
            ? evaluations.Select(e => new StudentEvaluationDto
            {
                StudentNo = e.StudentNo, StudentFullName = e.StudentFullName, BookletType = e.BookletType,
                CorrectCount = e.CorrectCount, WrongCount = e.WrongCount, EmptyCount = e.EmptyCount, NetScore = e.NetScore,
                RawScore = e.RawScore, FinalScore = e.FinalScore, LetterGrade = e.LetterGrade,
                IsAttended = e.IsAttended, IsEnabled = e.IsEnabled,
                QuestionResults = canonicalizer.Canonicalize(e.BookletType, e.QuestionResults)
            }).ToList()
            : evaluations;
        var statistics = _evaluationService.CalculateExamStatistics(
            statsInput,
            BookletCanonicalizer.KeysForCanonicalStatistics(keys, canonicalizer.MappedBooklets),
            request.TotalQuestions);

        return Ok(new WizardEvaluateResponseDto
        {
            Evaluations = evaluations,
            Statistics = statistics
        });
    }

    [HttpPost("finalize")]
    public async Task<ActionResult<WizardFinalizeResponseDto>> FinalizeExam([FromBody] WizardFinalizeRequestDto request)
    {
        if (request.CourseId <= 0)
        {
            return BadRequest(new { message = "Geçerli bir ders seçilmelidir." });
        }

        var course = await _context.Courses.FindAsync(request.CourseId);
        if (course == null)
        {
            return NotFound(new { message = "Seçilen ders sistemde bulunamadı." });
        }

        var currentUser = await GetAuthenticatedUserAsync();

        // Yalnızca dersin sorumlu veya yardımcı öğretim elemanı sınav kaydedebilir
        if (currentUser == null || !CourseAccess.IsCourseStaff(course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yalnızca dersin sorumlu öğretim üyesi veya yardımcı öğretim elemanı sınav verilerinde değişiklik yapabilir."
            });
        }

        var lockReason = await TermGuard.GetLockReasonAsync(_context, course);
        if (lockReason != null)
        {
            return BadRequest(new { message = lockReason });
        }

        if (request.SuspiciousMatchCount > 0 && !request.SuspiciousMatchesConfirmed)
        {
            return BadRequest(new { message = $"{request.SuspiciousMatchCount} şüpheli optik–liste eşleşmesi onaylanmadan sınav kesinleştirilemez (Yönerge 3.3)." });
        }

        if (request.AnswerKeys == null || request.AnswerKeys.Count == 0 || request.AnswerKeys.Any(k => string.IsNullOrWhiteSpace(k.Answers)))
        {
            return BadRequest(new { message = "Öğretim elemanı tarafından onaylanmış cevap anahtarı olmadan sınav kesinleştirilemez." });
        }

        // Teslim Gereksinimleri 3: anahtar hangi yöntemle (yapay zeka / manuel / optik) oluşturulursa oluşturulsun öğretim elemanı onaylamalıdır.
        // Açık uçlu sınavda çoktan seçmeli anahtar bulunmadığından onay, soru puanları için istenir.
        if (!request.AnswerKeyApproved)
        {
            return BadRequest(new { message = "Cevap anahtarı öğretim elemanı tarafından onaylanmadan değerlendirme kesinleştirilemez. Adım 2'de anahtarı kontrol edip 'Onaylıyorum' kutusunu işaretleyiniz." });
        }

        // Teslim Gereksinimleri 9: birden fazla kitapçıkta soru/şık eşleştirmesinin son onayı öğretim elemanındadır.
        var bookletTypes = request.AnswerKeys.Select(k => (k.BookletType ?? "A").Trim().ToUpperInvariant()).Distinct().ToList();
        if (bookletTypes.Count > 1 && !request.BookletMappingsApproved)
        {
            return BadRequest(new { message = "Birden fazla kitapçık kullanıldı. Kitapçıklar arası soru ve şık eşleştirmesi öğretim elemanınca onaylanmadan sınav kesinleştirilemez." });
        }
        var (canonicalizer, mappingErrors) = BookletCanonicalizer.Build(request.BookletMappings, request.TotalQuestions);
        if (mappingErrors.Count > 0)
        {
            return BadRequest(new { message = "Kitapçık eşleştirmesi geçersiz.", errors = mappingErrors.Take(20) });
        }

        // Bütünleme Sınavı Ön Koşul Kontrolü (Vize ve Final girilmiş olmalı)
        if (request.ExamType == ExamType.Resit)
        {
            bool hasMidterm = await _context.Exams.AnyAsync(e => e.CourseId == request.CourseId && e.ExamType == ExamType.Midterm);
            bool hasFinal = await _context.Exams.AnyAsync(e => e.CourseId == request.CourseId && e.ExamType == ExamType.Final);

            if (!hasMidterm || !hasFinal)
            {
                return BadRequest(new { message = "Vize ve Final sınavları sisteme kaydedilmeden Bütünleme sınavı oluşturulamaz." });
            }
        }

        // --- Sonuç doğrulaması (istemciden gelen puanlar kontrolsüz kaydedilmez) ---
        var validationErrors = new List<string>();
        // Ek bileşenler: ağırlık toplamı ProjectWeight'e eşit olmalı; öğrenci bileşen notlarının ağırlıklı ortalaması ProjectScore olur.
        var components = (request.Components ?? new List<GradeComponentDto>())
            .Where(c => !string.IsNullOrWhiteSpace(c.Name))
            .Select(c => new GradeComponentDto { Name = c.Name.Trim(), Weight = c.Weight, SourceExamId = c.SourceExamId })
            .ToList();
        if (components.Count > 0)
        {
            if (components.Any(c => c.Weight <= 0 || c.Weight > 90))
                validationErrors.Add("Her ek bileşenin ağırlığı %1 ile %90 arasında olmalıdır.");
            if (components.GroupBy(c => c.Name, StringComparer.OrdinalIgnoreCase).Any(g => g.Count() > 1))
                validationErrors.Add("Ek bileşen adları birbirinden farklı olmalıdır.");
            request.ProjectWeight = components.Sum(c => c.Weight);
            foreach (var ev in request.Evaluations)
            {
                var scores = ev.ComponentScores ?? new Dictionary<string, decimal?>();
                if (scores.Values.Any(v => v is < 0m or > 100m))
                    validationErrors.Add($"{ev.StudentNo}: bileşen notları 0-100 aralığında olmalıdır.");
                ev.ProjectScore = CombineComponentScores(components, scores);
            }
        }
        if (request.ProjectWeight < 0 || request.ProjectWeight > 90)
        {
            validationErrors.Add($"Ek bileşenlerin toplam ağırlığı %0 ile %90 arasında olmalıdır (gönderilen: %{request.ProjectWeight}). Sınavın en az %10 ağırlığı olmalıdır.");
        }
        var duplicateNos = request.Evaluations
            .GroupBy(e => (e.StudentNo ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1)
            .Select(g => g.Key)
            .ToList();
        if (duplicateNos.Count > 0)
        {
            validationErrors.Add($"Aynı öğrenci numarası birden fazla kez gönderildi: {string.Join(", ", duplicateNos.Take(5))}");
        }
        foreach (var ev in request.Evaluations)
        {
            bool absent = !ev.IsEnabled || !ev.IsAttended || ev.FinalScore == -1m;
            if (absent) continue;
            if (request.ProjectWeight > 0 && ev.ProjectScore is < 0m or > 100m)
            {
                validationErrors.Add($"{ev.StudentNo}: proje notu 0-100 aralığında olmalıdır ({ev.ProjectScore}).");
                continue;
            }
            if (ev.RawScore < 0m || ev.RawScore > request.MaxScore || ev.FinalScore < 0m || ev.FinalScore > 100m)
            {
                validationErrors.Add($"{ev.StudentNo}: puan aralık dışında (ham {ev.RawScore}, nihai {ev.FinalScore}).");
                continue;
            }
            // Bonus = nihai puan − temel puan (sınav + bileşenler); üst sınırı aşamaz
            decimal impliedBonus = ev.FinalScore - WeightedBaseScore(ev.RawScore, request.ProjectWeight > 0 ? ev.ProjectScore : null, request.ProjectWeight);
            if (impliedBonus > GradeComponents.MaxBonusPoints + 0.05m)
            {
                validationErrors.Add($"{ev.StudentNo}: bonus puan {impliedBonus:0.##} ile üst sınırı (+{GradeComponents.MaxBonusPoints:0.##}) aşıyor.");
                continue;
            }
            // Ham not soru puanlarından hesaplanır (Yönerge 3.4)
            if (ev.QuestionResults != null && ev.QuestionResults.Count > 0)
            {
                decimal sum = ev.QuestionResults.Sum(q => q.EarnedScore);
                if (Math.Abs(Math.Min(sum, request.MaxScore) - ev.RawScore) > 0.05m)
                {
                    validationErrors.Add($"{ev.StudentNo}: ham not ({ev.RawScore}) soru puanları toplamıyla ({sum}) uyuşmuyor.");
                }
            }
        }
        if (validationErrors.Count > 0)
        {
            return BadRequest(new { message = "Sınav sonuçları doğrulanamadı.", errors = validationErrors.Take(20) });
        }

        // --- Soru–çıktı eşleştirmeleri yalnızca dersin AKTİF Bologna çıktılarına yapılabilir (uydurma ÖÇ oluşturulmaz) ---
        var activeOutcomes = await _context.LearningOutcomes
            .Where(l => l.CourseId == course.Id && l.IsActive)
            .ToListAsync();
        var resolvedMappings = new List<(OutcomeMappingInputDto Input, LearningOutcome Outcome)>();
        var unresolved = new List<string>();
        foreach (var map in request.OutcomeMappings ?? new List<OutcomeMappingInputDto>())
        {
            var lo = ResolveOutcome(activeOutcomes, map);
            if (lo == null)
            {
                unresolved.Add($"S{map.QuestionNumber} → {map.LearningOutcomeCode ?? map.LearningOutcomeKey ?? map.LearningOutcomeId.ToString()}");
                continue;
            }
            if (map.QuestionNumber < 1 || map.QuestionNumber > request.TotalQuestions || map.WeightPercentage < 0m || map.WeightPercentage > 100m)
            {
                unresolved.Add($"S{map.QuestionNumber}: geçersiz soru numarası veya ağırlık (%{map.WeightPercentage})");
                continue;
            }
            resolvedMappings.Add((map, lo));
        }
        if (unresolved.Count > 0)
        {
            return BadRequest(new
            {
                message = "Bazı soru–çıktı eşleştirmeleri dersin Bologna öğrenme çıktılarıyla eşleşmedi. Bologna'da tanımlı olmayan çıktılar kaydedilmez.",
                errors = unresolved.Take(20)
            });
        }
        // Çift sayım koruması: bir sorunun çıktılara dağıtılan toplam ağırlığı %100'ü geçemez
        var overWeighted = resolvedMappings
            .GroupBy(m => m.Input.QuestionNumber)
            .Where(g => g.Sum(x => x.Input.WeightPercentage) > 100.01m)
            .Select(g => $"S{g.Key} (%{g.Sum(x => x.Input.WeightPercentage):F0})")
            .ToList();
        if (overWeighted.Count > 0)
        {
            return BadRequest(new { message = "Bir soru birden fazla çıktıya bağlandığında puan dağılımı toplamı %100'ü geçemez.", errors = overWeighted });
        }

        await using var transaction = await _context.Database.BeginTransactionAsync();

        // 1. Değerlendirme Kuralı Oluştur
        var gradingRule = new GradingRule
        {
            Name = $"{request.Title} Puanlama Kuralı",
            WrongAnswerPenalty = request.WrongAnswerPenalty,
            DefaultQuestionPoint = request.DefaultQuestionPoint,
            CreatedAt = DateTime.UtcNow
        };
        await _context.GradingRules.AddAsync(gradingRule);
        await _context.SaveChangesAsync();

        // 2. Sınav Kaydını Oluştur (not kuralları bu anda dondurulur)
        var regulation = RegulationSnapshot.FromCurrent();
        var exam = new Exam
        {
            Title = string.IsNullOrWhiteSpace(request.Title) ? $"{course.Name} Sınavı" : request.Title.Trim(),
            CourseId = course.Id,
            ExamType = request.ExamType,
            ExamFormat = request.ExamFormat,
            ExamDate = request.ExamDate,
            TotalQuestions = request.TotalQuestions,
            MaxScore = request.MaxScore,
            OpticalFormatSettingId = request.OpticalFormatSettingId,
            GradingRuleId = gradingRule.Id,
            CreatedById = currentUser.Id,
            CreatedAt = DateTime.UtcNow,
            RegulationSnapshotJson = regulation.ToJson(),
            ProjectWeight = request.ProjectWeight,
            ComponentsJson = components.Count > 0 ? System.Text.Json.JsonSerializer.Serialize(components, ComponentJsonOptions) : null,
            AnswerKeySource = string.IsNullOrWhiteSpace(request.AnswerKeySource) ? "Manual" : request.AnswerKeySource.Trim(),
            AnswerKeyApprovedAt = DateTime.UtcNow,
            AnswerKeyApprovedByUserName = $"{currentUser.Title} {currentUser.FullName}".Trim(),
            // Eşleştirme kaydı tutulur; öğrenci cevapları aşağıda ana kitapçığa göre kanonik saklanır
            BookletMappingsJson = canonicalizer!.HasMappings ? canonicalizer.ToJson(request.BookletMappings) : null,
            BookletMappingsApprovedAt = bookletTypes.Count > 1 ? DateTime.UtcNow : null,
            ReportStatus = ExamReportStatus.Draft
        };
        await _context.Exams.AddAsync(exam);
        await _context.SaveChangesAsync();

        // 3. Cevap Anahtarlarını Kaydet
        foreach (var keyDto in request.AnswerKeys)
        {
            await _context.AnswerKeys.AddAsync(new AnswerKey
            {
                ExamId = exam.Id,
                BookletType = keyDto.BookletType.Trim().ToUpperInvariant(),
                Answers = keyDto.Answers.Trim().ToUpperInvariant(),
                Description = keyDto.Description,
                CreatedAt = DateTime.UtcNow
            });
        }

        // 4. Öğrenme Çıktıları Eşleşmelerini Kaydet
        foreach (var (input, lo) in resolvedMappings)
        {
            bool exists = await _context.OutcomeQuestionMappings.AnyAsync(m =>
                m.ExamId == exam.Id && m.QuestionNumber == input.QuestionNumber && m.LearningOutcomeId == lo.Id);
            if (exists || _context.ChangeTracker.Entries<OutcomeQuestionMapping>().Any(e =>
                    e.Entity.ExamId == exam.Id && e.Entity.QuestionNumber == input.QuestionNumber && e.Entity.LearningOutcomeId == lo.Id))
            {
                continue;
            }
            await _context.OutcomeQuestionMappings.AddAsync(new OutcomeQuestionMapping
            {
                ExamId = exam.Id,
                LearningOutcomeId = lo.Id,
                QuestionNumber = input.QuestionNumber,
                MaxPoint = input.MaxPoint,
                WeightPercentage = input.WeightPercentage
            });
        }

        // 5. Öğrenci Sonuçlarını ve Soru Detaylarını Kaydet (harf notu dondurulmuş aralıklarla)
        foreach (var eval in request.Evaluations)
        {
            bool absent = !eval.IsEnabled || !eval.IsAttended || eval.FinalScore == -1m;
            var studentResult = new StudentExamResult
            {
                ExamId = exam.Id,
                StudentNumber = eval.StudentNo,
                StudentFullName = eval.StudentFullName,
                BookletType = eval.BookletType,
                CorrectCount = eval.CorrectCount,
                WrongCount = eval.WrongCount,
                EmptyCount = eval.EmptyCount,
                NetScore = eval.NetScore,
                RawScore = absent ? -1m : eval.RawScore,
                FinalScore = absent ? -1m : eval.FinalScore,
                ProjectScore = request.ProjectWeight > 0 && !absent ? (eval.ProjectScore ?? 0m) : null,
                ComponentScoresJson = components.Count > 0 && !absent
                    ? System.Text.Json.JsonSerializer.Serialize(
                        components.ToDictionary(c => c.Name, c => (eval.ComponentScores ?? new()).TryGetValue(c.Name, out var v) ? v : null),
                        ComponentJsonOptions)
                    : null,
                IsAttended = !absent,
                IsEnabled = !absent,
                LetterGrade = absent ? "G" : ExamEvaluationService.CalculateLetterGrade(eval.FinalScore, regulation.Scales),
                GradedAt = DateTime.UtcNow
            };

            // Kitapçık eşleştirmesi: soru numarası ve şıklar ana kitapçığa (A) çevrilerek saklanır
            var questionResults = canonicalizer.HasMappings
                ? canonicalizer.Canonicalize(eval.BookletType, eval.QuestionResults)
                : eval.QuestionResults;
            foreach (var qr in questionResults)
            {
                studentResult.StudentAnswers.Add(new StudentAnswer
                {
                    QuestionNumber = qr.QuestionNumber,
                    GivenAnswer = qr.GivenAnswer,
                    CorrectAnswer = qr.CorrectAnswer,
                    IsCorrect = qr.IsCorrect,
                    EarnedScore = qr.EarnedScore
                });
            }

            await _context.StudentExamResults.AddAsync(studentResult);
        }

        await _context.SaveChangesAsync();

        // 6. Arşiv ve Sürümleme: Sınav kesinleştiğinde Bologna ÖÇ tanımları ve harf baremleri Snapshot olarak dondurulur
        var courseOutcomes = activeOutcomes
            .OrderBy(l => l.Code)
            .Select(l => new { l.Id, l.Code, l.Version, l.Description })
            .ToList();
        var attendedEvals = request.Evaluations.Where(e => e.IsEnabled && e.IsAttended && e.FinalScore >= 0).ToList();
        decimal avg = attendedEvals.Any() ? Math.Round(attendedEvals.Average(e => e.FinalScore), 2) : 0m;

        await _context.ExamArchiveSnapshots.AddAsync(new ExamArchiveSnapshot
        {
            ExamId = exam.Id,
            CourseCode = course.Code,
            CourseName = course.Name,
            Department = course.Department,
            AcademicYear = course.AcademicYear,
            Semester = course.Semester,
            ExamType = exam.ExamType.ToString(),
            VersionTag = $"v1.0 - {course.AcademicYear} {course.Semester} Kesinleşmiş Snapshot",
            FrozenOutcomesJson = System.Text.Json.JsonSerializer.Serialize(courseOutcomes),
            FrozenGradingScalesJson = System.Text.Json.JsonSerializer.Serialize(regulation.Scales),
            FrozenStatsJson = System.Text.Json.JsonSerializer.Serialize(new
            {
                examTitle = exam.Title,
                evaluatedStudents = attendedEvals.Count,
                classAverage = avg,
                frozenAt = DateTime.UtcNow
            }),
            IsLocked = true,
            ArchivedByUserName = $"{currentUser.Title} {currentUser.FullName}".Trim(),
            ArchivedAt = DateTime.UtcNow
        });

        await _context.AddAuditAsync(currentUser, "ExamFinalized", "Exam", exam.Id.ToString(),
            newValue: $"{exam.Title} ({exam.ExamType}/{exam.ExamFormat}); {request.Evaluations.Count} öğrenci; anahtar kaynağı: {request.AnswerKeySource ?? "Manual"}" +
                      (string.IsNullOrWhiteSpace(request.AiModelVersion) ? "" : $" (AI model: {request.AiModelVersion})") +
                      (request.SuspiciousMatchCount > 0 ? $"; {request.SuspiciousMatchCount} şüpheli eşleşme öğretim elemanınca onaylandı" : "") +
                      (bookletTypes.Count > 1
                          ? $"; kitapçık eşleştirmesi: {(canonicalizer!.MappedBooklets.Count > 0 ? string.Join(", ", canonicalizer.MappedBooklets) + " eşleştirildi" : "yok")}" +
                            (bookletTypes.Except(canonicalizer.MappedBooklets).Where(b => b != "A").Any() ? $", {string.Join(", ", bookletTypes.Except(canonicalizer.MappedBooklets).Where(b => b != "A"))} eşleştirmesi bilinmiyor (öğretim elemanı onayıyla)" : "")
                          : ""),
            courseCode: course.Code, department: course.Department,
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

        await _context.SaveChangesAsync();
        await transaction.CommitAsync();

        return Ok(new WizardFinalizeResponseDto
        {
            ExamId = exam.Id,
            Message = "Sınav değerlendirildi; not kuralları, Bologna ÖÇ sürümleri ve harf baremleri dondurularak kaydedildi.",
            SavedStudentsCount = request.Evaluations.Count
        });
    }

    /// <summary>İstemcinin gönderdiği çıktı kimliğini yalnızca dersin aktif Bologna çıktıları içinde çözer.</summary>
    private static LearningOutcome? ResolveOutcome(List<LearningOutcome> activeOutcomes, OutcomeMappingInputDto map)
    {
        static string NormCode(string? c) => new string((c ?? string.Empty).ToUpperInvariant()
            .Replace("ÖÇ", "OC").Replace("Ö", "O").Replace("Ç", "C")
            .Where(char.IsLetterOrDigit).ToArray());

        if (!string.IsNullOrWhiteSpace(map.LearningOutcomeKey) && int.TryParse(map.LearningOutcomeKey, out var keyId))
        {
            var byKey = activeOutcomes.FirstOrDefault(l => l.Id == keyId);
            if (byKey != null) return byKey;
        }

        foreach (var candidate in new[] { map.LearningOutcomeCode, map.LearningOutcomeKey })
        {
            if (string.IsNullOrWhiteSpace(candidate)) continue;
            var norm = NormCode(candidate);
            var byCode = activeOutcomes.FirstOrDefault(l => NormCode(l.Code) == norm);
            if (byCode != null) return byCode;
        }

        var byId = activeOutcomes.FirstOrDefault(l => l.Id == map.LearningOutcomeId);
        if (byId != null) return byId;

        // Geriye dönük: istemci sıra numarası gönderdiyse "ÖÇ{n}" kodlu aktif çıktı
        var byOrdinal = activeOutcomes.FirstOrDefault(l => NormCode(l.Code) == $"OC{map.LearningOutcomeId}");
        return byOrdinal;
    }

    // --- NOT DEĞİŞİKLİĞİ DENETİM İZİ (AUDIT LOG - GEREKÇE ZORUNLU) ---
    /// <summary>
    /// Not değişikliği kaydı (Yönerge 3.4): eski/yeni değer, kullanıcı, tarih ve gerekçe saklanır.
    /// ExamId verilirse kesinleşmiş sonuç da güncellenir (erişim + dönem kilidi denetlenir; ham puan korunur,
    /// soru bazlı değişiklikte ham puan soru puanlarından yeniden hesaplanır).
    /// ExamId yoksa (sihirbazda kesinleşme öncesi düzeltme) yalnızca kullanıcının yetkili olduğu ders için kayıt tutulur.
    /// </summary>
    [HttpPost("score-change")]
    public async Task<IActionResult> RecordScoreChange([FromBody] RecordScoreChangeDto request)
    {
        if (request == null || string.IsNullOrWhiteSpace(request.StudentNumber))
        {
            return BadRequest(new { message = "Öğrenci numarası zorunludur." });
        }

        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 3)
        {
            return BadRequest(new { message = "Yönerge Kuralı: Not değişikliği için 'Değişiklik Gerekçesi' girilmesi zorunludur." });
        }

        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Oturum açmanız gerekmektedir." });
        }

        Exam? exam = null;
        StudentExamResult? existingResult = null;
        string courseCode;
        string examTitle;
        decimal oldScore = request.OldScore;
        decimal newScore = request.NewScore;
        List<GradeScaleItemModel>? scales = null;

        if (request.ExamId.HasValue && request.ExamId.Value > 0)
        {
            exam = await _context.Exams.Include(e => e.Course).FirstOrDefaultAsync(e => e.Id == request.ExamId.Value);
            if (exam == null)
            {
                return NotFound(new { message = "Sınav bulunamadı." });
            }
            if (!CourseAccess.IsCourseStaff(exam.Course, currentUser))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınavın notlarını değiştirme yetkiniz bulunmamaktadır." });
            }
            var lockReason = await TermGuard.GetLockReasonAsync(_context, exam.Course);
            if (lockReason != null)
            {
                return BadRequest(new { message = lockReason });
            }
            if (!ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
            {
                return BadRequest(new { message = exam.ReportStatus == ExamReportStatus.Approved
                    ? "Sınav raporu Bölüm Başkanlığınca onaylandığı için notlar değiştirilemez."
                    : "Sınav raporu Bölüm Başkanlığına gönderildi. Not değişikliği için önce raporu geri çekiniz." });
            }

            existingResult = await _context.StudentExamResults
                .Include(r => r.StudentAnswers)
                .FirstOrDefaultAsync(r => r.ExamId == exam.Id && r.StudentNumber == request.StudentNumber.Trim());
            if (existingResult == null)
            {
                return NotFound(new { message = "Öğrencinin bu sınavdaki sonucu bulunamadı." });
            }
            if (!existingResult.IsEnabled || !existingResult.IsAttended || existingResult.FinalScore < 0)
            {
                return BadRequest(new { message = "Sınava girmeyen (-1) öğrencilere not girişi yapılamaz." });
            }

            scales = RegulationSnapshot.ScalesFor(exam);
            courseCode = exam.Course.Code;
            examTitle = exam.Title;

            if (request.QuestionNumber.HasValue)
            {
                var answer = existingResult.StudentAnswers.FirstOrDefault(a => a.QuestionNumber == request.QuestionNumber.Value);
                if (answer == null)
                {
                    return NotFound(new { message = $"Soru {request.QuestionNumber} için öğrenci cevabı bulunamadı." });
                }
                // Soru bazlı değişiklik: eski/yeni değer o sorunun puanıdır; toplam ham puan soru puanlarından yeniden hesaplanır
                oldScore = answer.EarnedScore;
                answer.EarnedScore = Math.Max(0m, request.NewScore);
                // Bonus, önceki nihai puandan sınav (+ varsa proje) katkısı çıkarılarak bulunur; proje ağırlığı korunur.
                decimal oldBase = WeightedBaseScore(existingResult.RawScore, existingResult.ProjectScore, exam.ProjectWeight);
                decimal bonus = existingResult.FinalScore - oldBase;
                existingResult.RawScore = Math.Min(exam.MaxScore, existingResult.StudentAnswers.Sum(a => a.EarnedScore));
                decimal newBase = WeightedBaseScore(existingResult.RawScore, existingResult.ProjectScore, exam.ProjectWeight);
                existingResult.FinalScore = Math.Min(100m, Math.Max(0m, Math.Round(newBase + bonus, 2)));
            }
            else
            {
                // Toplam not düzeltmesi: ham puan korunur, nihai puan güncellenir
                oldScore = existingResult.FinalScore;
                existingResult.FinalScore = Math.Min(100m, Math.Max(0m, request.NewScore));
            }
            existingResult.LetterGrade = ExamEvaluationService.CalculateLetterGrade(existingResult.FinalScore, scales);
        }
        else
        {
            courseCode = string.IsNullOrWhiteSpace(request.CourseCode) ? string.Empty : request.CourseCode.Trim().ToUpperInvariant();
            examTitle = string.IsNullOrWhiteSpace(request.ExamTitle) ? "Sınav Not Düzenleme (kesinleşme öncesi)" : request.ExamTitle.Trim();
            var codeForQuery = courseCode;
            var staffCourses = await _context.Courses.AsNoTracking()
                .Where(c => c.Code == codeForQuery &&
                            ((c.InstructorId == currentUser.Id && c.IsInstructorAssigned) || c.AssistantInstructorId == currentUser.Id))
                .AnyAsync();
            if (!staffCourses)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yalnızca sorumlu veya yardımcı olduğunuz derslerde not değişikliği kaydedebilirsiniz." });
            }
        }

        string oldLetter = oldScore < 0 ? "G" : ExamEvaluationService.CalculateLetterGrade(oldScore, scales);
        string newLetter = existingResult?.LetterGrade ?? (newScore < 0 ? "G" : ExamEvaluationService.CalculateLetterGrade(newScore, scales));

        var scoreChange = new ScoreChange
        {
            ExamId = exam?.Id,
            CourseCode = courseCode,
            ExamTitle = examTitle,
            StudentNumber = request.StudentNumber.Trim(),
            StudentFullName = string.IsNullOrWhiteSpace(request.StudentFullName) ? (existingResult?.StudentFullName ?? request.StudentNumber.Trim()) : request.StudentFullName.Trim(),
            QuestionNumber = request.QuestionNumber,
            OldScore = oldScore,
            NewScore = request.QuestionNumber.HasValue && existingResult != null ? Math.Max(0m, request.NewScore) : (existingResult?.FinalScore ?? newScore),
            OldLetterGrade = request.QuestionNumber.HasValue ? null : oldLetter,
            NewLetterGrade = newLetter,
            Reason = request.Reason.Trim(),
            ChangedByUserId = currentUser.Id,
            ChangedByUserName = $"{currentUser.Title} {currentUser.FullName}".Trim(),
            ChangedByRole = currentUser.Role.ToString(),
            ChangedAt = DateTime.UtcNow
        };

        await _context.ScoreChanges.AddAsync(scoreChange);
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = $"{scoreChange.StudentFullName} ({scoreChange.StudentNumber}) öğrencisinin notu {scoreChange.OldScore} -> {scoreChange.NewScore} olarak kaydedildi ve denetim izine yazıldı.",
            auditLog = scoreChange,
            newLetterGrade = newLetter
        });
    }

    [HttpGet("score-changes")]
    public async Task<IActionResult> GetScoreChanges([FromQuery] string? courseCode, [FromQuery] int? examId)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var accessibleCodes = await GetAccessibleCourseCodesAsync(currentUser);

        var query = _context.ScoreChanges.AsNoTracking();
        if (accessibleCodes != null)
        {
            query = query.Where(s => accessibleCodes.Contains(s.CourseCode));
        }
        if (!string.IsNullOrWhiteSpace(courseCode))
        {
            var code = courseCode.Trim().ToUpperInvariant();
            query = query.Where(s => s.CourseCode == code);
        }
        if (examId.HasValue && examId.Value > 0)
        {
            query = query.Where(s => s.ExamId == examId.Value);
        }

        var logs = await query
            .OrderByDescending(s => s.ChangedAt)
            .Take(100)
            .ToListAsync();

        return Ok(logs);
    }

    /// <summary>
    /// Kullanıcının kayıtlarını görebileceği ders kodları. Dekan için null (kısıtsız), Bölüm Başkanı için kendi bölümü
    /// ve kendi dersleri, diğerleri için yalnızca sorumlu/yardımcı oldukları dersler.
    /// </summary>
    private async Task<List<string>?> GetAccessibleCourseCodesAsync(User? user)
    {
        if (user == null) return new List<string>();
        if (user.Role == UserRole.Admin) return null;
        var dept = user.Department?.Trim();
        return await _context.Courses.AsNoTracking()
            .Where(c => (c.InstructorId == user.Id && c.IsInstructorAssigned) ||
                        c.AssistantInstructorId == user.Id ||
                        (user.Role == UserRole.AdminInstructor && dept != null && c.Department == dept))
            .Select(c => c.Code.ToUpper())
            .Distinct()
            .ToListAsync();
    }

    // --- YAPAY ZEKA AKADEMİK İYİLEŞTİRME ÖNERİLERİ (GEMINI AI) ---
    [EnableRateLimiting(SecurityHardening.AiPolicy)]
    [HttpPost("ai-improvements")]
    public async Task<IActionResult> GenerateAiImprovements(
        [FromBody] GenerateImprovementsRequestDto request,
        CancellationToken cancellationToken)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var improvementCodes = await GetAccessibleCourseCodesAsync(currentUser);
        var requestedCode = (request.CourseCode ?? string.Empty).Trim().ToUpperInvariant();
        if (improvementCodes != null && !improvementCodes.Contains(requestedCode))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu ders için iyileştirme önerisi üretme yetkiniz bulunmamaktadır." });
        }

        string courseCode = string.IsNullOrWhiteSpace(request.CourseCode) ? "GENEL" : request.CourseCode.Trim().ToUpperInvariant();
        string examTitle = string.IsNullOrWhiteSpace(request.ExamTitle) ? "Sınav Analizi" : request.ExamTitle.Trim();

        // "Öneri Üret" her basıldığında listeye yeni kopya eklenmez: bu sınavın öğretim elemanının dokunmadığı (Suggested)
        // önerileri yenileriyle değiştirilir. Kabul edilmiş veya düzenlenmiş öneriler (MÜDEK kaydı) korunur ve o soru için yeniden üretilmez.
        var existing = await _context.AiImprovementRecommendations
            .Where(r => r.CourseCode == courseCode && r.ExamTitle == examTitle)
            .ToListAsync(cancellationToken);
        var keptQuestionRefs = existing
            .Where(r => r.Status != "Suggested")
            .Select(r => r.QuestionReference)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        request.QuestionStats = (request.QuestionStats ?? new List<QuestionStatInputDto>())
            .Where(q => !keptQuestionRefs.Contains($"Soru {q.QuestionNumber}"))
            .ToList();

        // Yapay zekâya yalnızca kimliksiz, toplu soru istatistikleri gönderilir (öğrenci no/ad gönderilmez)
        var generated = await _geminiService.GenerateAcademicImprovementsAsync(request, cancellationToken);

        _context.AiImprovementRecommendations.RemoveRange(existing.Where(r => r.Status == "Suggested"));

        var savedList = new List<AiImprovementRecommendationEntity>();
        foreach (var item in generated)
        {
            var entity = new AiImprovementRecommendationEntity
            {
                CourseCode = courseCode,
                ExamTitle = examTitle,
                QuestionReference = item.QuestionReference,
                OutcomeCode = item.OutcomeCode,
                SuccessRate = item.SuccessRate,
                RecommendationText = item.RecommendationText,
                Status = "Suggested",
                AiModelVersion = item.AiModelVersion,
                UpdatedByUserName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Gemini AI",
                CreatedAt = DateTime.UtcNow
            };
            await _context.AiImprovementRecommendations.AddAsync(entity, cancellationToken);
            savedList.Add(entity);
        }

        await _context.SaveChangesAsync(cancellationToken);
        return Ok(new
        {
            generatedCount = savedList.Count,
            keptCount = keptQuestionRefs.Count,
            usedFallback = savedList.Any(r => r.AiModelVersion == GeminiService.FallbackModelLabel),
            recommendations = savedList
        });
    }

    [HttpGet("ai-improvements")]
    public async Task<IActionResult> GetAiImprovements([FromQuery] string? courseCode, [FromQuery] string? examTitle)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var accessibleCodes = await GetAccessibleCourseCodesAsync(currentUser);
        var query = _context.AiImprovementRecommendations.AsNoTracking();
        if (accessibleCodes != null)
        {
            query = query.Where(r => accessibleCodes.Contains(r.CourseCode));
        }
        if (!string.IsNullOrWhiteSpace(courseCode))
        {
            var clean = courseCode.Trim().ToUpperInvariant();
            query = query.Where(r => r.CourseCode == clean);
        }

        if (!string.IsNullOrWhiteSpace(examTitle))
        {
            var cleanTitle = examTitle.Trim();
            query = query.Where(r => r.ExamTitle == cleanTitle);
        }

        var list = await query
            .OrderByDescending(r => r.CreatedAt)
            .Take(500)
            .ToListAsync();

        return Ok(list);
    }

    [HttpPut("ai-improvements/{id}")]
    public async Task<IActionResult> UpdateAiImprovement(int id, [FromBody] UpdateAiImprovementDto request)
    {
        var entity = await _context.AiImprovementRecommendations.FindAsync(id);
        if (entity == null)
        {
            return NotFound(new { message = "İyileştirme önerisi bulunamadı." });
        }

        var currentUser = await GetAuthenticatedUserAsync();
        int editorId = currentUser?.Id ?? 0;
        var editableCodes = await _context.Courses.AsNoTracking()
            .Where(c => (c.InstructorId == editorId && c.IsInstructorAssigned) || c.AssistantInstructorId == editorId)
            .Select(c => c.Code.ToUpper())
            .ToListAsync();
        if (!editableCodes.Contains(entity.CourseCode.ToUpper()))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yalnızca dersin öğretim elemanları öneriyi kabul edebilir, düzenleyebilir veya kendi değerlendirmesini yazabilir." });
        }
        if (!string.IsNullOrWhiteSpace(request.RecommendationText))
        {
            entity.RecommendationText = request.RecommendationText.Trim();
        }
        if (request.InstructorActionNote != null)
        {
            entity.InstructorActionNote = request.InstructorActionNote.Trim();
        }
        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            entity.Status = request.Status.Trim();
        }
        entity.UpdatedByUserName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Öğretim Elemanı";
        entity.UpdatedAt = DateTime.UtcNow;

        await _context.SaveChangesAsync();
        return Ok(new
        {
            message = "Yapay zeka iyileştirme önerisi güncellendi ve MÜDEK sürekli iyileştirme kaydına işlendi.",
            recommendation = entity
        });
    }

    // --- ARŞİV VE SÜRÜMLEME (VERSIONING & SNAPSHOT) ---
    [HttpPost("archive-snapshot")]
    public async Task<IActionResult> CreateArchiveSnapshot([FromBody] CreateArchiveSnapshotDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (!request.ExamId.HasValue)
        {
            return BadRequest(new { message = "Arşiv kopyası yalnızca kesinleşmiş bir sınav için oluşturulabilir." });
        }
        var snapExam = await _context.Exams.Include(e => e.Course).AsNoTracking().FirstOrDefaultAsync(e => e.Id == request.ExamId.Value);
        if (snapExam == null || !CourseAccess.IsCourseStaff(snapExam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav için arşiv kopyası oluşturma yetkiniz bulunmamaktadır." });
        }
        var activeScales = RegulationSnapshot.ScalesFor(snapExam);

        var snapshot = new ExamArchiveSnapshot
        {
            ExamId = request.ExamId,
            CourseCode = string.IsNullOrWhiteSpace(request.CourseCode) ? "DERS" : request.CourseCode.Trim().ToUpperInvariant(),
            CourseName = string.IsNullOrWhiteSpace(request.CourseName) ? "Üniversite Dersi" : request.CourseName.Trim(),
            Department = string.IsNullOrWhiteSpace(request.Department) ? (currentUser?.Department ?? "Bilgisayar Mühendisliği") : request.Department.Trim(),
            AcademicYear = string.IsNullOrWhiteSpace(request.AcademicYear) ? "2026-2027" : request.AcademicYear.Trim(),
            Semester = string.IsNullOrWhiteSpace(request.Semester) ? "Güz" : request.Semester.Trim(),
            ExamType = string.IsNullOrWhiteSpace(request.ExamType) ? "Vize" : request.ExamType.Trim(),
            VersionTag = string.IsNullOrWhiteSpace(request.VersionTag)
                ? $"v1.0 - {request.AcademicYear ?? "2026-2027"} {request.Semester ?? "Güz"} Dondurulmuş Arşiv"
                : request.VersionTag.Trim(),
            FrozenOutcomesJson = string.IsNullOrWhiteSpace(request.FrozenOutcomesJson) ? "[]" : request.FrozenOutcomesJson,
            FrozenGradingScalesJson = System.Text.Json.JsonSerializer.Serialize(activeScales),
            FrozenStatsJson = string.IsNullOrWhiteSpace(request.FrozenStatsJson) ? "{}" : request.FrozenStatsJson,
            IsLocked = true,
            ArchivedByUserName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Öğretim Elemanı",
            ArchivedAt = DateTime.UtcNow
        };

        await _context.ExamArchiveSnapshots.AddAsync(snapshot);
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = "Sınav sonuçları, Bologna öğrenme çıktıları (ÖÇ) ve harf notu baremleri statik Snapshot olarak arşivlendi. Yeni Bologna güncellemeleri bu sınavı etkilemeyecektir.",
            snapshot
        });
    }

    [HttpGet("archive-snapshots")]
    public async Task<IActionResult> GetArchiveSnapshots([FromQuery] string? courseCode)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var accessibleCodes = await GetAccessibleCourseCodesAsync(currentUser);
        var query = _context.ExamArchiveSnapshots.AsNoTracking();
        if (accessibleCodes != null)
        {
            query = query.Where(a => accessibleCodes.Contains(a.CourseCode));
        }
        if (!string.IsNullOrWhiteSpace(courseCode))
        {
            var clean = courseCode.Trim().ToUpperInvariant();
            query = query.Where(a => a.CourseCode == clean);
        }

        var list = await query
            .OrderByDescending(a => a.ArchivedAt)
            .Take(50)
            .ToListAsync();

        return Ok(list);
    }

    /// <summary>
    /// LLM (Gemini / Ollama) ile öğrenme çıktılarını sınav sorularına pedagojik ve anlamsal olarak otomatik eşler.
    /// </summary>
    [EnableRateLimiting(SecurityHardening.AiPolicy)]
    [HttpPost("ai-map-outcomes")]
    public async Task<ActionResult<AiOutcomeMappingResponse>> MapOutcomesWithAi(
        [FromBody] AiOutcomeMappingRequest request,
        CancellationToken cancellationToken)
    {
        if (request == null || request.Outcomes == null || request.Outcomes.Count == 0)
        {
            return BadRequest(new { message = "Lütfen eşleştirilecek öğrenme çıktılarını belirtiniz." });
        }

        if (request.QuestionCount <= 0)
        {
            return BadRequest(new { message = "Soru adedi 0'dan büyük olmalıdır." });
        }

        var result = await _aiMappingService.MapOutcomesToQuestionsAsync(request, cancellationToken);
        return Ok(result);
    }

    /// <summary>
    /// Sınav Kağıdını (PDF, Word/DOCX, Görsel veya Metin) okuyarak dersin Bologna Öğrenme Çıktıları (ÖÇ) ile
    /// Google Gemini AI üzerinden otomatik soru-kazanım eşleştirmesi yapar.
    /// </summary>
    [EnableRateLimiting(SecurityHardening.AiPolicy)]
    [HttpPost("analyze-exam-paper")]
    [Consumes("multipart/form-data")]
    public async Task<ActionResult<ExamPaperAnalysisResponse>> AnalyzeExamPaper(
        IFormFile? examPaperFile,
        [FromForm] int? courseId,
        [FromForm] string? courseName,
        [FromForm] int? questionCount,
        [FromForm] string? examPaperText,
        [FromForm] string? outcomesJson,
        CancellationToken cancellationToken)
    {
        var outcomes = new List<OutcomeItemDto>();

        if (!string.IsNullOrWhiteSpace(outcomesJson))
        {
            try
            {
                var parsed = System.Text.Json.JsonSerializer.Deserialize<List<OutcomeItemDto>>(outcomesJson, new System.Text.Json.JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                });
                if (parsed != null) outcomes.AddRange(parsed);
            }
            catch { }
        }

        string resolvedCourseName = courseName ?? "Üniversite Sınavı";

        if (courseId.HasValue && courseId.Value > 0)
        {
            var course = await _context.Courses
                .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.Id == courseId.Value, cancellationToken);

            if (course != null)
            {
                resolvedCourseName = $"{course.Code} - {course.Name}";
                if (outcomes.Count == 0 && course.LearningOutcomes.Any())
                {
                    outcomes = course.LearningOutcomes
                        .OrderBy(lo => lo.Code)
                        .Select(lo => new OutcomeItemDto
                        {
                            Id = lo.Id.ToString(),
                            Text = $"{lo.Code}: {lo.Description}"
                        })
                        .ToList();
                }
            }
        }

        byte[]? fileBytes = null;
        string? fileName = null;
        string? contentType = null;

        if (examPaperFile != null && examPaperFile.Length > 0)
        {
            using var ms = new MemoryStream();
            await examPaperFile.CopyToAsync(ms, cancellationToken);
            fileBytes = ms.ToArray();
            fileName = examPaperFile.FileName;
            contentType = examPaperFile.ContentType;
        }

        var result = await _geminiService.AnalyzeExamPaperAndMapOutcomesAsync(new ExamPaperAnalysisRequest
        {
            CourseName = resolvedCourseName,
            QuestionCount = questionCount.HasValue && questionCount.Value > 0 ? questionCount.Value : 25,
            Outcomes = outcomes,
            ExamPaperText = examPaperText,
            FileBytes = fileBytes,
            FileName = fileName,
            ContentType = contentType
        }, cancellationToken);

        return Ok(result);
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);

    private static readonly System.Text.Json.JsonSerializerOptions ComponentJsonOptions = new(System.Text.Json.JsonSerializerDefaults.Web)
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    /// <summary>Bileşen notlarının ağırlıklı ortalaması (0-100); girilmeyen not 0 sayılır.</summary>
    private static decimal CombineComponentScores(List<GradeComponentDto> components, Dictionary<string, decimal?> scores)
    {
        int total = components.Sum(c => c.Weight);
        if (total <= 0) return 0m;
        decimal sum = components.Sum(c => (scores.TryGetValue(c.Name, out var v) ? v ?? 0m : 0m) * c.Weight);
        return Math.Round(sum / total, 2);
    }

    /// <summary>
    /// Sınav notuna bağlanabilecek, dersteki kesinleşmiş ek bileşen sınavları (proje, ödev, uygulama, quiz) ve öğrenci notları.
    /// </summary>
    [HttpGet("component-sources/{courseId}")]
    public async Task<IActionResult> GetComponentSources(int courseId)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null) return Unauthorized(new { message = "Oturum açmanız gerekmektedir." });
        var course = await _context.Courses.AsNoTracking().FirstOrDefaultAsync(c => c.Id == courseId);
        if (course == null) return NotFound(new { message = "Ders bulunamadı." });
        if (!CourseAccess.IsCourseStaff(course, currentUser))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu dersin bileşenlerine erişim yetkiniz yok." });

        var componentTypes = new[] { ExamType.Quiz, ExamType.Project, ExamType.Homework, ExamType.Practice };
        var exams = await _context.Exams.AsNoTracking()
            .Where(e => e.CourseId == courseId && componentTypes.Contains(e.ExamType))
            .Include(e => e.StudentExamResults)
            .OrderBy(e => e.ExamDate)
            .ToListAsync();

        return Ok(exams.Select(e => new
        {
            examId = e.Id,
            title = e.Title,
            examType = (int)e.ExamType,
            examDate = e.ExamDate,
            attendedCount = e.StudentExamResults.Count(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0),
            // Girmeyen öğrenci null döner (bileşen notu girilmemiş sayılır)
            scores = e.StudentExamResults
                .GroupBy(r => r.StudentNumber)
                .ToDictionary(
                    g => g.Key,
                    g => g.Where(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0).Select(r => (decimal?)r.FinalScore).FirstOrDefault())
        }));
    }

    private static decimal WeightedBaseScore(decimal raw, decimal? project, int projectWeight) =>
        GradeComponents.WeightedBaseScore(raw, project, projectWeight);
}
