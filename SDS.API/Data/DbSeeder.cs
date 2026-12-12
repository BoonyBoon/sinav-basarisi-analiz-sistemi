using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Data;

public static class DbSeeder
{
    public static async Task SeedAsync(AppDbContext context, IConfiguration? configuration = null, ILogger? logger = null)
    {
        // 1. Varsayılan Selçuk Üniversitesi 7'li Harf Notu Yönetmeliğini Tohumla ve Aktifleştir
        var defaultScales = ExamEvaluationService.GetDefaultSelcukScales();
        var activeRegulation = await context.GradingRegulations.FirstOrDefaultAsync();
        if (activeRegulation == null)
        {
            activeRegulation = new GradingRegulationEntity
            {
                Name = "Selçuk Üniversitesi Resmi Notlandırma Yönetmeliği (7'li Harf Sistemi)",
                MidtermWeight = 40,
                FinalWeight = 60,
                ScalesJson = JsonSerializer.Serialize(defaultScales),
                UpdatedAt = DateTime.UtcNow
            };
            await context.GradingRegulations.AddAsync(activeRegulation);
            await context.SaveChangesAsync();
        }

        try
        {
            var loadedScales = JsonSerializer.Deserialize<List<GradeScaleItemModel>>(
                activeRegulation.ScalesJson,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            ExamEvaluationService.SetActiveGradingRegulation(
                activeRegulation.MidtermWeight,
                activeRegulation.FinalWeight,
                loadedScales ?? defaultScales);
            ExamEvaluationService.SetResitPolicy(activeRegulation.ResitPolicy);
        }
        catch
        {
            ExamEvaluationService.SetActiveGradingRegulation(40, 60, defaultScales);
        }

        // 2. Teknoloji Fakültesi bölümleri (Selçuk Üniversitesi): yalnızca BLM, EEM, MAK, MEK, MMM geçerlidir.
        //    - Bu beş bölüm her açılışta eksiksiz ve tutarlı (kod, ad, fakülte, aktif) hale getirilir.
        //    - Fakültede bulunmayan bölümler (örn. Endüstri, Yazılım, İnşaat Müh.) ilişkili ders/kullanıcı
        //      kaydı varsa PASİFE alınır, yoksa silinir. Geçmiş sınav ve dersler korunur.
        await ReconcileTechnologyFacultyDepartmentsAsync(context, logger);

        // 2b. Kalıcı akademik dönem: hiç dönem yoksa içinde bulunulan dönem aktif olarak açılır
        if (!await context.AcademicTerms.AnyAsync())
        {
            var now = DateTime.UtcNow;
            int startYear = now.Month >= 9 ? now.Year : now.Year - 1;
            string semester = (now.Month >= 9 || now.Month == 1) ? "Güz" : (now.Month <= 6 ? "Bahar" : "Yaz");
            await context.AcademicTerms.AddAsync(new AcademicTerm
            {
                AcademicYear = $"{startYear}-{startYear + 1}",
                Semester = semester,
                Status = "Active",
                EffectiveDate = now.ToString("yyyy-MM-dd"),
                VersionTag = $"v{startYear}-{startYear + 1}-{semester}",
                CreatedAt = now
            });
            await context.SaveChangesAsync();
        }

        // 3. Standart Optik Ayarını Kontrol Et ve Yeni Sabit Genişlikli Şablona Güncelle
        // (No: 0-9, Kitapçık: 20-21, AdSoyad: 21-42, Cevaplar: 42-67)
        var existingOptical = await context.OpticalFormatSettings.FirstOrDefaultAsync();
        if (existingOptical == null)
        {
            var defaultSetting = new OpticalFormatSetting
            {
                Name = "Selçuk Üniversitesi Standart 25-Soru Sabit Genişlikli Formu",
                Description = "Sabit genişlikli şablon: Öğrenci No (0-9), Sınav Kodu (18-19), Kitapçık (20-21), Ad-Soyad (21-42), Cevaplar (42-67).",
                StudentNoStart = 0,
                StudentNoLength = 9,
                BookletTypeStart = 20,
                BookletTypeLength = 1,
                StudentNameStart = 21,
                StudentNameLength = 21,
                AnswersStart = 42,
                AnswersLength = 25,
                CreatedAt = DateTime.UtcNow
            };

            await context.OpticalFormatSettings.AddAsync(defaultSetting);
            await context.SaveChangesAsync();
        }
        else if (existingOptical.StudentNoLength == 10 && existingOptical.StudentNameStart == 11 && existingOptical.BookletTypeStart == 37)
        {
            existingOptical.Name = "Selçuk Üniversitesi Standart 25-Soru Sabit Genişlikli Formu";
            existingOptical.Description = "Sabit genişlikli şablon: Öğrenci No (0-9), Sınav Kodu (18-19), Kitapçık (20-21), Ad-Soyad (21-42), Cevaplar (42-67).";
            existingOptical.StudentNoStart = 0;
            existingOptical.StudentNoLength = 9;
            existingOptical.BookletTypeStart = 20;
            existingOptical.BookletTypeLength = 1;
            existingOptical.StudentNameStart = 21;
            existingOptical.StudentNameLength = 21;
            existingOptical.AnswersStart = 42;
            existingOptical.AnswersLength = 25;
            await context.SaveChangesAsync();
        }

        // 4. Selçuk Üniversitesi Standart Değerlendirme Kuralı
        if (!await context.GradingRules.AnyAsync())
        {
            var defaultRule = new GradingRule
            {
                Name = "Selçuk Üniversitesi Resmi Notlandırma Baremleri",
                Description = "Selçuk Üniversitesi resmi yönetmeliği harf baremleri: AA (88-100), BA (80-87), BB (73-79), CB (66-72), CC (60-65), DC (50-59), FF (0-49).",
                WrongAnswerPenalty = 0.0m,
                DefaultQuestionPoint = 5.0m,
                PassingScore = 50.0m,
                ApplyRelativeGrading = false,
                CreatedAt = DateTime.UtcNow
            };

            await context.GradingRules.AddAsync(defaultRule);
            await context.SaveChangesAsync();
        }

        // 5. Örnek kullanıcılar YALNIZCA yoksa oluşturulur. Yönerge 6 gereği tahmin edilebilir ortak şifre kullanılmaz ve
        //    mevcut kullanıcıların şifreleri her açılışta SIFIRLANMAZ. İlk şifre yapılandırmadan (Seed:InitialPassword)
        //    okunur; yoksa her kullanıcı için rastgele üretilip yalnızca sunucu konsoluna bir kez yazılır.
        string? configuredInitialPassword = configuration?["Seed:InitialPassword"];
        string NewInitialPasswordHash(string username)
        {
            var pwd = !string.IsNullOrWhiteSpace(configuredInitialPassword)
                ? configuredInitialPassword!
                : PasswordHasher.GenerateTemporaryPassword();
            if (string.IsNullOrWhiteSpace(configuredInitialPassword))
            {
                logger?.LogWarning("[SDS Seed] '{Username}' için ilk geçici şifre: {Password} (ilk girişte değiştirilmesi zorunludur)", username, pwd);
            }
            return PasswordHasher.Hash(pwd);
        }

        var instructor = await context.Users.FirstOrDefaultAsync(u => u.Email == "sds@selcuk.edu.tr" || u.Username == "ahmet.yilmaz");
        if (instructor == null)
        {
            instructor = new User
            {
                Username = "ahmet.yilmaz",
                Email = "sds@selcuk.edu.tr",
                PasswordHash = NewInitialPasswordHash("ahmet.yilmaz"),
                FullName = "Ahmet Yılmaz",
                Title = "Prof. Dr.",
                Department = "Bilgisayar Mühendisliği",
                Role = UserRole.AdminInstructor,
                MustChangePassword = true,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };

            await context.Users.AddAsync(instructor);
            await context.SaveChangesAsync();
        }

        // Teslim Gereksinimleri "Temiz sistem": ilk kurulumda yalnızca başlangıç yönetici hesapları (Dekanlık ve Bölüm Başkanlığı) oluşturulur.
        // Demo öğretim elemanı / yardımcı hesapları yalnızca ayrı bir test ortamında Seed:CreateDemoUsers=true ile açılır.
        bool createDemoUsers = string.Equals(configuration?["Seed:CreateDemoUsers"], "true", StringComparison.OrdinalIgnoreCase);
        var pureInstructor = await context.Users.FirstOrDefaultAsync(u => u.Email == "mehmet.oz@selcuk.edu.tr" || u.Username == "mehmet.oz");
        if (pureInstructor == null && createDemoUsers)
        {
            pureInstructor = new User
            {
                Username = "mehmet.oz",
                Email = "mehmet.oz@selcuk.edu.tr",
                PasswordHash = NewInitialPasswordHash("mehmet.oz"),
                FullName = "Mehmet Öz",
                Title = "Dr. Öğr. Üyesi",
                Department = "Bilgisayar Mühendisliği",
                Role = UserRole.Instructor,
                MustChangePassword = true,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };

            await context.Users.AddAsync(pureInstructor);
            await context.SaveChangesAsync();
        }

        // 5.1 Dekanlık hesabı: kodda gerçek bir kişinin adı tutulmaz. Sistemde aktif hiçbir dekan yoksa
        // (yalnızca temiz kurulumda) kişisel olmayan "dekanlik" hesabı açılır; ilk girişte şifre değişikliği zorunludur.
        // Dekanlık "Dekanlık Yetkisini Devret" ile gerçek kişiye devredildikten sonra bu hesap pasife alınabilir.
        var personalDean = await context.Users
            .Where(u => u.Role == UserRole.Admin && u.IsActive &&
                        u.Username != "admin" && u.Email != "admin@selcuk.edu.tr" &&
                        u.Username != LegacyDeanUsername && u.Email != LegacyDeanEmail)
            .OrderBy(u => u.Id)
            .FirstOrDefaultAsync();

        if (personalDean == null)
        {
            personalDean = await context.Users.FirstOrDefaultAsync(u => u.Username == "dekanlik" || u.Email == "dekanlik@selcuk.edu.tr");
            if (personalDean == null)
            {
                personalDean = new User
                {
                    Username = "dekanlik",
                    Email = "dekanlik@selcuk.edu.tr",
                    PasswordHash = NewInitialPasswordHash("dekanlik"),
                    FullName = "Dekanlık Yöneticisi",
                    Title = null,
                    Department = "Makine Mühendisliği",
                    Role = UserRole.Admin,
                    MustChangePassword = true,
                    IsActive = true,
                    IsProtected = true,
                    CreatedAt = DateTime.UtcNow
                };
                await context.Users.AddAsync(personalDean);
            }
            else
            {
                personalDean.Role = UserRole.Admin;
                personalDean.IsActive = true;
                personalDean.IsProtected = true;
            }
            await context.SaveChangesAsync();
        }

        // 5.2 Önceki sürümlerde gerçek bir kişinin adıyla tohumlanan eski dekanlık hesabı kaldırılır.
        await RemoveLegacyDeanAsync(context, personalDean, logger);

        // Veritabanında önceden kalmış jenerik 'admin' / 'admin@selcuk.edu.tr' ortak hesabı varsa bağımlılıklarını aktarıp TAMAMEN SİL
        var genericAdmins = await context.Users
            .Where(u => u.Username == "admin" || u.Email == "admin@selcuk.edu.tr")
            .ToListAsync();

        if (genericAdmins.Count > 0)
        {
            foreach (var oldGeneric in genericAdmins)
            {
                var ownedCourses = await context.Courses.Where(c => c.InstructorId == oldGeneric.Id).ToListAsync();
                foreach (var c in ownedCourses)
                {
                    c.InstructorId = personalDean.Id;
                }

                var ownedExams = await context.Exams.Where(e => e.CreatedById == oldGeneric.Id).ToListAsync();
                foreach (var e in ownedExams)
                {
                    e.CreatedById = personalDean.Id;
                }

                var resetReqs = await context.PasswordResetRequests
                    .Where(r => r.UserId == oldGeneric.Id || r.ApprovedByUserId == oldGeneric.Id)
                    .ToListAsync();
                context.PasswordResetRequests.RemoveRange(resetReqs);

                await context.SaveChangesAsync();
                context.Users.Remove(oldGeneric);
                await context.SaveChangesAsync();
            }
        }

        var assistantInstructor = await context.Users.FirstOrDefaultAsync(u => u.Email == "ars.gor@selcuk.edu.tr" || u.Username == "zeynep.kaya");
        if (assistantInstructor == null && createDemoUsers)
        {
            assistantInstructor = new User
            {
                Username = "zeynep.kaya",
                Email = "ars.gor@selcuk.edu.tr",
                PasswordHash = NewInitialPasswordHash("zeynep.kaya"),
                FullName = "Zeynep Kaya",
                Title = "Arş. Gör.",
                Department = "Bilgisayar Mühendisliği",
                Role = UserRole.AssistantInstructor,
                MustChangePassword = true,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };

            await context.Users.AddAsync(assistantInstructor);
            await context.SaveChangesAsync();
        }

        // Not: Önceki sürümde tohumlanan sahte "onay bekleyen şifre sıfırlama talebi" artık oluşturulmaz.
        await context.SaveChangesAsync();
    }

    private const string LegacyDeanUsername = "mustafa.acaroglu";
    private const string LegacyDeanEmail = "mustafa.acaroglu@selcuk.edu.tr";
    private const string AnonymizedName = "Silinmiş kullanıcı (eski dekanlık hesabı)";

    /// <summary>
    /// Eski sürümlerde gerçek bir kişinin adıyla oluşturulan dekanlık hesabını bağımlılıklarıyla birlikte güvenle kaldırır.
    /// Ders atamaları boşaltılır, kişisel bildirim ve şifre talepleri silinir; işlem kayıtları korunur ancak
    /// kayıtlardaki ad anonimleştirilir. Hesap hâlâ tek dekansa hiçbir şey yapılmaz.
    /// </summary>
    private static async Task RemoveLegacyDeanAsync(AppDbContext context, User currentDean, ILogger? logger)
    {
        var legacy = await context.Users.FirstOrDefaultAsync(u => u.Username == LegacyDeanUsername || u.Email == LegacyDeanEmail);
        if (legacy == null || legacy.Id == currentDean.Id) return;

        var names = new[] { $"{legacy.Title} {legacy.FullName}".Trim(), legacy.FullName, legacy.Email, legacy.Username }
            .Where(n => !string.IsNullOrWhiteSpace(n)).Distinct().ToArray();
        string? Anon(string? text)
        {
            if (string.IsNullOrEmpty(text)) return text;
            foreach (var n in names) text = text.Replace(n, AnonymizedName, StringComparison.OrdinalIgnoreCase);
            return text;
        }
        bool Has(string? text) => !string.IsNullOrEmpty(text) && names.Any(n => text.Contains(n, StringComparison.OrdinalIgnoreCase));

        await using var tx = await context.Database.BeginTransactionAsync();
        int id = legacy.Id;

        foreach (var c in await context.Courses.Where(c => c.InstructorId == id || c.AssistantInstructorId == id).ToListAsync())
        {
            if (c.InstructorId == id) { c.InstructorId = null; c.IsInstructorAssigned = false; }
            if (c.AssistantInstructorId == id) c.AssistantInstructorId = null;
        }
        foreach (var c in (await context.Courses.Where(c => c.TermReportSentByUserName != null).ToListAsync()).Where(c => Has(c.TermReportSentByUserName)))
            c.TermReportSentByUserName = Anon(c.TermReportSentByUserName);

        foreach (var e in await context.Exams.Where(e => e.CreatedById == id).ToListAsync())
            e.CreatedById = currentDean.Id; // Sınavlar korunur; yalnızca silinen hesaba bağlılık kaldırılır
        foreach (var e in await context.Exams.ToListAsync())
        {
            e.AnswerKeyApprovedByUserName = Anon(e.AnswerKeyApprovedByUserName);
            e.GeneralEvaluationUpdatedByUserName = Anon(e.GeneralEvaluationUpdatedByUserName);
            e.ReportSubmittedByUserName = Anon(e.ReportSubmittedByUserName);
            e.ReportReviewedByUserName = Anon(e.ReportReviewedByUserName);
        }
        foreach (var sc in await context.ScoreChanges.ToListAsync())
        {
            if (sc.ChangedByUserId == id) sc.ChangedByUserId = currentDean.Id;
            sc.ChangedByUserName = Anon(sc.ChangedByUserName) ?? string.Empty;
        }
        foreach (var d in await context.ExamDocuments.ToListAsync())
        {
            if (d.UploadedByUserId == id) d.UploadedByUserId = null;
            d.UploadedByUserName = Anon(d.UploadedByUserName) ?? string.Empty;
        }
        foreach (var a in await context.ExamArchiveSnapshots.ToListAsync())
            a.ArchivedByUserName = Anon(a.ArchivedByUserName) ?? string.Empty;
        foreach (var r in await context.AiImprovementRecommendations.ToListAsync())
            r.UpdatedByUserName = Anon(r.UpdatedByUserName);

        context.Notifications.RemoveRange(await context.Notifications.Where(n => n.UserId == id).ToListAsync());
        foreach (var n in await context.Notifications.ToListAsync())
        {
            n.Title = Anon(n.Title) ?? string.Empty;
            n.Message = Anon(n.Message) ?? string.Empty;
        }

        context.PasswordResetRequests.RemoveRange(await context.PasswordResetRequests.Where(r => r.UserId == id).ToListAsync());
        foreach (var r in await context.PasswordResetRequests.Where(r => r.ApprovedByUserId == id).ToListAsync())
            r.ApprovedByUserId = null;

        foreach (var log in await context.AuditLogs.ToListAsync())
        {
            if (log.UserId == id) log.UserId = null;
            log.UserName = Anon(log.UserName) ?? string.Empty;
            log.OldValue = Anon(log.OldValue);
            log.NewValue = Anon(log.NewValue);
            log.Reason = Anon(log.Reason);
        }

        await context.SaveChangesAsync();
        context.Users.Remove(legacy);
        await context.SaveChangesAsync();

        await context.AuditLogs.AddAsync(new AuditLog
        {
            CreatedAt = DateTime.UtcNow,
            UserName = "Sistem",
            UserRole = "System",
            Action = "UserRemoved",
            EntityType = "User",
            EntityId = id.ToString(),
            Reason = "Gerçek bir kişiyi temsil eden eski dekanlık hesabı kaldırıldı; geçmiş kayıtlar korunarak ad anonimleştirildi."
        });
        await context.SaveChangesAsync();
        await tx.CommitAsync();
        logger?.LogInformation("[SDS Seed] Eski dekanlık hesabı (Id={Id}) kaldırıldı ve kayıtlarda anonimleştirildi.", id);
    }

    public static async Task ReconcileTechnologyFacultyDepartmentsAsync(AppDbContext context, ILogger? logger = null)
    {
        var all = await context.Departments.ToListAsync();

        foreach (var official in TechnologyFaculty.Departments)
        {
            var matches = all
                .Where(d => TechnologyFaculty.ResolveOfficialName(d.Name) == official.Name)
                .OrderByDescending(d => d.Name.Equals(official.Name, StringComparison.Ordinal))
                .ThenBy(d => d.Id)
                .ToList();

            var primary = matches.FirstOrDefault();
            if (primary == null)
            {
                await context.Departments.AddAsync(new DepartmentEntity
                {
                    Code = official.Code,
                    Name = official.Name,
                    Faculty = TechnologyFaculty.FacultyName,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow
                });
                logger?.LogInformation("Teknoloji Fakültesi bölümü eklendi: {Department}", official.Name);
                continue;
            }

            primary.Code = official.Code;
            primary.Name = official.Name;
            primary.Faculty = TechnologyFaculty.FacultyName;
            primary.IsActive = true;

            // Aynı bölümün yinelenen kayıtları (farklı yazım vb.) pasife alınır
            foreach (var duplicate in matches.Skip(1))
            {
                duplicate.IsActive = false;
            }
        }

        var nonFaculty = all.Where(d => TechnologyFaculty.ResolveOfficialName(d.Name) == null).ToList();
        foreach (var dept in nonFaculty)
        {
            bool hasRelations = await context.Courses.AnyAsync(c => c.Department == dept.Name)
                                || await context.Users.AnyAsync(u => u.Department == dept.Name);
            if (hasRelations)
            {
                if (dept.IsActive)
                {
                    dept.IsActive = false;
                    logger?.LogWarning("Teknoloji Fakültesi'nde bulunmayan '{Department}' bölümü ilişkili kayıtları olduğu için pasife alındı.", dept.Name);
                }
            }
            else
            {
                context.Departments.Remove(dept);
                logger?.LogWarning("Teknoloji Fakültesi'nde bulunmayan '{Department}' bölümü kaldırıldı.", dept.Name);
            }
        }

        await context.SaveChangesAsync();
    }

    /// <summary>Geriye dönük uyumluluk: tüm çağrılar PBKDF2 tabanlı PasswordHasher'a yönlendirilir.</summary>
    public static string HashPassword(string password) => PasswordHasher.Hash(password);

    public static bool VerifyPassword(string password, string storedHash) => PasswordHasher.Verify(password, storedHash);
}
