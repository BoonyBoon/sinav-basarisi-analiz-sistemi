using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.IdentityModel.Tokens;
using SDS.API.Data;
using SDS.API.Services;

var builder = WebApplication.CreateBuilder(args);
// Sunucu yazılımı bilgisini yanıt başlığında gösterme
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);

// Add services to the container.
builder.Services.AddHttpContextAccessor();
builder.Services.AddControllers(options =>
    {
        // Her yetkili istekte kullanıcının aktif ve token rolünün güncel olduğunu doğrula
        options.Filters.Add<ActiveUserAuthorizationFilter>();
    })
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
    });

// MS SQL Server (MSSQL) Bağlantı Yapılandırması ve Otomatik Sunucu Tespiti (localhost / SQLEXPRESS / LocalDB)
var configuredConnectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Server=localhost;Database=SelcukSDS_DB;Trusted_Connection=True;TrustServerCertificate=True;MultipleActiveResultSets=true";

// Yerel geliştirmede kurulu SQL Server örneği (localhost / SQLEXPRESS / LocalDB) otomatik bulunur.
// Canlı ortamda (Database:AutoDetectLocalSqlServer=false) bağlantı dizesi ortam değişkeninden olduğu gibi kullanılır:
//   ConnectionStrings__DefaultConnection="Server=...;Database=...;User Id=...;Password=...;TrustServerCertificate=True"
bool autoDetectSql = builder.Configuration.GetValue("Database:AutoDetectLocalSqlServer", builder.Environment.IsDevelopment());
var activeSqlConnectionString = autoDetectSql
    ? ResolveSqlServerConnectionString(configuredConnectionString)
    : configuredConnectionString;

builder.Services.AddDbContext<AppDbContext>(options =>
{
    options.UseSqlServer(activeSqlConnectionString);
    options.ConfigureWarnings(w => w.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.RelationalEventId.PendingModelChangesWarning));
});

// Authentication & Authorization configuration
// JWT imza anahtarı kaynak kodda/depoda tutulmaz (Teslim Gereksinimleri 4 ve GitHub teslimi):
//   Geliştirme: dotnet user-secrets set "JwtSettings:Secret" "<en az 32 karakter>"
//   Canlı ortam: JwtSettings__Secret ortam değişkeni
var jwtSecret = builder.Configuration["JwtSettings:Secret"];
if (string.IsNullOrWhiteSpace(jwtSecret) || jwtSecret.Length < 32)
{
    if (!builder.Environment.IsDevelopment())
    {
        throw new InvalidOperationException("JwtSettings:Secret yapılandırılmalı ve en az 32 karakter olmalıdır (JwtSettings__Secret ortam değişkeni).");
    }
    // Yalnızca geliştirme ortamında: geçici rastgele anahtar (sunucu yeniden başlayınca oturumlar düşer)
    jwtSecret = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(48));
    builder.Configuration["JwtSettings:Secret"] = jwtSecret;
    Console.WriteLine("[SDS] UYARI: JwtSettings:Secret tanımlı değil; geliştirme için geçici anahtar üretildi. Kalıcı anahtar için 'dotnet user-secrets set JwtSettings:Secret ...' kullanınız.");
}
var jwtIssuer = builder.Configuration["JwtSettings:Issuer"] ?? "SDS.API";
var jwtAudience = builder.Configuration["JwtSettings:Audience"] ?? "SDS.Client";

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = jwtIssuer,
        ValidAudience = jwtAudience,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret)),
        ClockSkew = TimeSpan.FromMinutes(1)
    };
});
// Yönerge 6 / Kabul 1: Varsayılan olarak TÜM uç noktalar kimlik doğrulaması ister; yalnızca [AllowAnonymous] olanlar açıktır.
builder.Services.AddAuthorization(options =>
{
    options.FallbackPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});

// Business Logic Services (SDS Scoped Services)
builder.Services.AddHttpClient();
builder.Services.AddScoped<IOpticalParserService, OpticalParserService>();
builder.Services.AddScoped<IExcelService, ExcelService>();
builder.Services.AddScoped<IExamEvaluationService, ExamEvaluationService>();
builder.Services.AddScoped<IStudentMatchingService, StudentMatchingService>();
builder.Services.AddScoped<IJwtService, JwtService>();
builder.Services.AddScoped<IAiOutcomeMappingService, AiOutcomeMappingService>();
builder.Services.AddScoped<IGeminiService, GeminiService>();
builder.Services.AddScoped<IEmailService, EmailService>();
builder.Services.AddScoped<IBolognaSyncService, BolognaSyncService>();
builder.Services.AddScoped<IBolognaScraperService, BolognaSyncService>();

// CORS configuration for frontend (sds-client)
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowClient", policy =>
    {
        // İzin verilen ön yüz adresleri yapılandırmadan okunur (canlı ortamda Cors__AllowedOrigins__0=https://... ).
        var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
            ?.Where(o => !string.IsNullOrWhiteSpace(o)).Select(o => o.Trim().TrimEnd('/')).ToArray();
        if (allowedOrigins == null || allowedOrigins.Length == 0)
        {
            allowedOrigins = new[] { "http://localhost:5173", "http://127.0.0.1:5173" };
        }
        policy.WithOrigins(allowedOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials()
              // Kimlikli Blob indirmelerinde dosya adının istemciye ulaşması için
              .WithExposedHeaders("Content-Disposition");
    });
});

// Hız sınırları, hesap kilidi, güvenlik başlıkları, ters vekil desteği (Services/SecurityHardening.cs)
builder.Services.AddSdsSecurity(builder.Configuration);

// Learn more about configuring OpenAPI at https://aka.ms/aspnet/openapi
builder.Services.AddOpenApi();

var app = builder.Build();

// Otomatik MS SQL Server Veritabanı Oluşturma ve Tohumlama (EnsureCreatedAsync & DbSeeder.SeedAsync)
using (var scope = app.Services.CreateScope())
{
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        // 1. SelcukSDS_DB veritabanını ve tüm tabloları MS SQL Server üzerinde otomatik oluştur
        await db.Database.EnsureCreatedAsync();

        // Eğer SelcukSDS_DB veritabanı önceden boş olarak oluşturulmuşsa şema tablolarını oluştur
        try
        {
            var databaseCreator = db.Database.GetService<Microsoft.EntityFrameworkCore.Storage.IRelationalDatabaseCreator>();
            if (!await databaseCreator.HasTablesAsync())
            {
                await databaseCreator.CreateTablesAsync();
            }
        }
        catch { }

        // 2. Mevcut veritabanında yeni eklenen tablolar eksikse idempotent olarak oluştur
        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.Departments', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[Departments] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [Code] NVARCHAR(30) NOT NULL,
                        [Name] NVARCHAR(150) NOT NULL,
                        [Faculty] NVARCHAR(150) NOT NULL DEFAULT N'Teknoloji / Mühendislik Fakültesi',
                        [IsActive] BIT NOT NULL DEFAULT 1,
                        [CreatedAt] DATETIME2 NOT NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.GradingRegulations', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[GradingRegulations] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [Name] NVARCHAR(200) NOT NULL,
                        [MidtermWeight] INT NOT NULL DEFAULT 40,
                        [FinalWeight] INT NOT NULL DEFAULT 60,
                        [ScalesJson] NVARCHAR(MAX) NOT NULL,
                        [UpdatedAt] DATETIME2 NOT NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.PasswordResetRequests', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[PasswordResetRequests] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [UserId] INT NOT NULL,
                        [Token] NVARCHAR(100) NOT NULL,
                        [NewPasswordHash] NVARCHAR(500) NULL,
                        [Status] NVARCHAR(50) NOT NULL DEFAULT N'Pending',
                        [CreatedAt] DATETIME2 NOT NULL,
                        [ExpiresAt] DATETIME2 NOT NULL,
                        [ApprovedByUserId] INT NULL,
                        [DecisionDate] DATETIME2 NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF COL_LENGTH('dbo.Courses', 'AssistantInstructorId') IS NULL
                BEGIN
                    ALTER TABLE [dbo].[Courses] ADD [AssistantInstructorId] INT NULL;
                END
                IF COL_LENGTH('dbo.Courses', 'IsInstructorAssigned') IS NULL
                BEGIN
                    ALTER TABLE [dbo].[Courses] ADD [IsInstructorAssigned] BIT NOT NULL DEFAULT 0;
                END
                IF EXISTS (
                    SELECT 1 FROM sys.columns
                    WHERE object_id = OBJECT_ID(N'dbo.Courses') AND name = N'InstructorId' AND is_nullable = 0
                )
                BEGIN
                    ALTER TABLE [dbo].[Courses] ALTER COLUMN [InstructorId] INT NULL;
                    -- Mevcut varsayılan/kalıntı atamaları temizle (sıfırdan atama akışı)
                    UPDATE [dbo].[Courses]
                    SET [InstructorId] = NULL,
                        [AssistantInstructorId] = NULL,
                        [IsInstructorAssigned] = 0;
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.ScoreChanges', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[ScoreChanges] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [ExamId] INT NULL,
                        [CourseCode] NVARCHAR(50) NOT NULL DEFAULT N'',
                        [ExamTitle] NVARCHAR(250) NOT NULL DEFAULT N'',
                        [StudentNumber] NVARCHAR(50) NOT NULL,
                        [StudentFullName] NVARCHAR(150) NOT NULL,
                        [QuestionNumber] INT NULL,
                        [OldScore] DECIMAL(6,2) NOT NULL,
                        [NewScore] DECIMAL(6,2) NOT NULL,
                        [OldLetterGrade] NVARCHAR(10) NULL,
                        [NewLetterGrade] NVARCHAR(10) NULL,
                        [Reason] NVARCHAR(1000) NOT NULL,
                        [ChangedByUserId] INT NOT NULL DEFAULT 0,
                        [ChangedByUserName] NVARCHAR(150) NOT NULL,
                        [ChangedByRole] NVARCHAR(50) NOT NULL DEFAULT N'',
                        [ChangedAt] DATETIME2 NOT NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.ExamArchiveSnapshots', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[ExamArchiveSnapshots] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [ExamId] INT NULL,
                        [CourseCode] NVARCHAR(50) NOT NULL,
                        [CourseName] NVARCHAR(200) NOT NULL,
                        [Department] NVARCHAR(150) NOT NULL DEFAULT N'',
                        [AcademicYear] NVARCHAR(30) NOT NULL DEFAULT N'2026-2027',
                        [Semester] NVARCHAR(30) NOT NULL DEFAULT N'Güz',
                        [ExamType] NVARCHAR(50) NOT NULL DEFAULT N'Vize',
                        [VersionTag] NVARCHAR(150) NOT NULL DEFAULT N'v1.0',
                        [FrozenOutcomesJson] NVARCHAR(MAX) NOT NULL,
                        [FrozenGradingScalesJson] NVARCHAR(MAX) NOT NULL,
                        [FrozenStatsJson] NVARCHAR(MAX) NOT NULL,
                        [IsLocked] BIT NOT NULL DEFAULT 1,
                        [ArchivedByUserName] NVARCHAR(150) NOT NULL DEFAULT N'',
                        [ArchivedAt] DATETIME2 NOT NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.AiImprovementRecommendations', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[AiImprovementRecommendations] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [CourseCode] NVARCHAR(50) NOT NULL DEFAULT N'',
                        [ExamTitle] NVARCHAR(250) NOT NULL DEFAULT N'',
                        [QuestionReference] NVARCHAR(100) NOT NULL DEFAULT N'',
                        [OutcomeCode] NVARCHAR(50) NOT NULL DEFAULT N'',
                        [SuccessRate] DECIMAL(6,2) NOT NULL DEFAULT 0,
                        [RecommendationText] NVARCHAR(2000) NOT NULL,
                        [InstructorActionNote] NVARCHAR(2000) NULL,
                        [Status] NVARCHAR(50) NOT NULL DEFAULT N'Suggested',
                        [AiModelVersion] NVARCHAR(100) NOT NULL DEFAULT N'gemini-2.5-flash',
                        [UpdatedByUserName] NVARCHAR(150) NULL,
                        [CreatedAt] DATETIME2 NOT NULL,
                        [UpdatedAt] DATETIME2 NULL
                    );
                END");
        }
        catch { }

        try
        {
            await db.Database.ExecuteSqlRawAsync(@"
                IF OBJECT_ID(N'dbo.Notifications', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[Notifications] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [UserId] INT NOT NULL,
                        [Title] NVARCHAR(200) NOT NULL,
                        [Message] NVARCHAR(1000) NOT NULL,
                        [Type] NVARCHAR(50) NOT NULL DEFAULT N'Info',
                        [IsRead] BIT NOT NULL DEFAULT 0,
                        [RelatedUrl] NVARCHAR(300) NULL,
                        [CreatedAt] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
                        CONSTRAINT [FK_Notifications_Users_UserId] FOREIGN KEY ([UserId]) REFERENCES [dbo].[Users]([Id]) ON DELETE CASCADE
                    );
                END");
        }
        catch { }

        // 2b. Yönerge uyum güncellemesi: denetim kaydı, kalıcı akademik dönemler, ÖÇ sürümleme ve dondurulmuş not kuralları
        var schemaPatches = new (string Name, string Sql)[]
        {
            ("AuditLogs", @"
                IF OBJECT_ID(N'dbo.AuditLogs', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[AuditLogs] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [CreatedAt] DATETIME2 NOT NULL,
                        [UserId] INT NULL,
                        [UserName] NVARCHAR(150) NOT NULL,
                        [UserRole] NVARCHAR(50) NOT NULL,
                        [Action] NVARCHAR(100) NOT NULL,
                        [EntityType] NVARCHAR(100) NOT NULL,
                        [EntityId] NVARCHAR(100) NULL,
                        [CourseCode] NVARCHAR(50) NULL,
                        [Department] NVARCHAR(150) NULL,
                        [OldValue] NVARCHAR(4000) NULL,
                        [NewValue] NVARCHAR(4000) NULL,
                        [Reason] NVARCHAR(1000) NULL,
                        [IpAddress] NVARCHAR(64) NULL
                    );
                    CREATE INDEX [IX_AuditLogs_CreatedAt] ON [dbo].[AuditLogs]([CreatedAt]);
                END"),
            ("AcademicTerms", @"
                IF OBJECT_ID(N'dbo.AcademicTerms', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[AcademicTerms] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [AcademicYear] NVARCHAR(20) NOT NULL,
                        [Semester] NVARCHAR(30) NOT NULL,
                        [Status] NVARCHAR(20) NOT NULL,
                        [EffectiveDate] NVARCHAR(20) NULL,
                        [VersionTag] NVARCHAR(150) NULL,
                        [Faculty] NVARCHAR(150) NULL,
                        [CreatedAt] DATETIME2 NOT NULL,
                        [ClosedAt] DATETIME2 NULL,
                        [ArchivedAt] DATETIME2 NULL
                    );
                    CREATE UNIQUE INDEX [IX_AcademicTerms_Year_Semester_Faculty] ON [dbo].[AcademicTerms]([AcademicYear], [Semester], [Faculty]);
                END"),
            ("LearningOutcomes.Versioning", @"
                IF COL_LENGTH('dbo.LearningOutcomes', 'Version') IS NULL
                    ALTER TABLE [dbo].[LearningOutcomes] ADD [Version] INT NOT NULL CONSTRAINT [DF_LearningOutcomes_Version] DEFAULT 1;
                IF COL_LENGTH('dbo.LearningOutcomes', 'IsActive') IS NULL
                    ALTER TABLE [dbo].[LearningOutcomes] ADD [IsActive] BIT NOT NULL CONSTRAINT [DF_LearningOutcomes_IsActive] DEFAULT 1;
                IF COL_LENGTH('dbo.LearningOutcomes', 'SupersededAt') IS NULL
                    ALTER TABLE [dbo].[LearningOutcomes] ADD [SupersededAt] DATETIME2 NULL;"),
            ("Exams.RegulationSnapshotJson", @"
                IF COL_LENGTH('dbo.Exams', 'RegulationSnapshotJson') IS NULL
                    ALTER TABLE [dbo].[Exams] ADD [RegulationSnapshotJson] NVARCHAR(MAX) NULL;"),
            // Sınav notunun bir kısmı ek projeden gelebilir (örn. proje %20, sınav %80).
            ("Exams.ProjectWeight", @"
                IF COL_LENGTH('dbo.Exams', 'ProjectWeight') IS NULL
                    ALTER TABLE [dbo].[Exams] ADD [ProjectWeight] INT NOT NULL CONSTRAINT [DF_Exams_ProjectWeight] DEFAULT 0;
                IF COL_LENGTH('dbo.StudentExamResults', 'ProjectScore') IS NULL
                    ALTER TABLE [dbo].[StudentExamResults] ADD [ProjectScore] DECIMAL(6,2) NULL;"),
            // Sınav notuna birden fazla ek bileşen (proje, quiz, ödev...) katılabilir.
            ("Exams.ComponentsJson", @"
                IF COL_LENGTH('dbo.Exams', 'ComponentsJson') IS NULL
                    ALTER TABLE [dbo].[Exams] ADD [ComponentsJson] NVARCHAR(MAX) NULL;
                IF COL_LENGTH('dbo.StudentExamResults', 'ComponentScoresJson') IS NULL
                    ALTER TABLE [dbo].[StudentExamResults] ADD [ComponentScoresJson] NVARCHAR(MAX) NULL;"),
            // Dönem raporu Dekanlığa yalnızca dersin öğretim elemanı gönderince açılır.
            ("Courses.TermReportSentToDean", @"
                IF COL_LENGTH('dbo.Courses', 'TermReportSentToDeanAt') IS NULL
                    ALTER TABLE [dbo].[Courses] ADD [TermReportSentToDeanAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Courses', 'TermReportSentByUserName') IS NULL
                    ALTER TABLE [dbo].[Courses] ADD [TermReportSentByUserName] NVARCHAR(150) NULL;"),
            ("GradingRegulations.ResitPolicy", @"
                IF COL_LENGTH('dbo.GradingRegulations', 'ResitPolicy') IS NULL
                    ALTER TABLE [dbo].[GradingRegulations] ADD [ResitPolicy] NVARCHAR(20) NOT NULL CONSTRAINT [DF_GradingRegulations_ResitPolicy] DEFAULT N'Replace';"),
            // Son kontroller (Aralık 2026): cevap anahtarı onayı, kitapçık eşleştirmesi, genel değerlendirme, rapor durumu
            ("Exams.ReportWorkflow", @"
                IF COL_LENGTH('dbo.Exams', 'AnswerKeySource') IS NULL ALTER TABLE [dbo].[Exams] ADD [AnswerKeySource] NVARCHAR(30) NULL;
                IF COL_LENGTH('dbo.Exams', 'AnswerKeyApprovedAt') IS NULL ALTER TABLE [dbo].[Exams] ADD [AnswerKeyApprovedAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Exams', 'AnswerKeyApprovedByUserName') IS NULL ALTER TABLE [dbo].[Exams] ADD [AnswerKeyApprovedByUserName] NVARCHAR(150) NULL;
                IF COL_LENGTH('dbo.Exams', 'BookletMappingsJson') IS NULL ALTER TABLE [dbo].[Exams] ADD [BookletMappingsJson] NVARCHAR(MAX) NULL;
                IF COL_LENGTH('dbo.Exams', 'BookletMappingsApprovedAt') IS NULL ALTER TABLE [dbo].[Exams] ADD [BookletMappingsApprovedAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Exams', 'GeneralEvaluationText') IS NULL ALTER TABLE [dbo].[Exams] ADD [GeneralEvaluationText] NVARCHAR(MAX) NULL;
                IF COL_LENGTH('dbo.Exams', 'GeneralEvaluationSource') IS NULL ALTER TABLE [dbo].[Exams] ADD [GeneralEvaluationSource] NVARCHAR(30) NULL;
                IF COL_LENGTH('dbo.Exams', 'GeneralEvaluationAiModel') IS NULL ALTER TABLE [dbo].[Exams] ADD [GeneralEvaluationAiModel] NVARCHAR(100) NULL;
                IF COL_LENGTH('dbo.Exams', 'GeneralEvaluationUpdatedAt') IS NULL ALTER TABLE [dbo].[Exams] ADD [GeneralEvaluationUpdatedAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Exams', 'GeneralEvaluationUpdatedByUserName') IS NULL ALTER TABLE [dbo].[Exams] ADD [GeneralEvaluationUpdatedByUserName] NVARCHAR(150) NULL;
                IF COL_LENGTH('dbo.Exams', 'SampleCountsJson') IS NULL ALTER TABLE [dbo].[Exams] ADD [SampleCountsJson] NVARCHAR(200) NULL;
                IF COL_LENGTH('dbo.Exams', 'ReportStatus') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportStatus] NVARCHAR(30) NOT NULL CONSTRAINT [DF_Exams_ReportStatus] DEFAULT N'Draft';
                IF COL_LENGTH('dbo.Exams', 'ReportSubmittedAt') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportSubmittedAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Exams', 'ReportSubmittedByUserName') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportSubmittedByUserName] NVARCHAR(150) NULL;
                IF COL_LENGTH('dbo.Exams', 'ReportReviewedAt') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportReviewedAt] DATETIME2 NULL;
                IF COL_LENGTH('dbo.Exams', 'ReportReviewedByUserName') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportReviewedByUserName] NVARCHAR(150) NULL;
                IF COL_LENGTH('dbo.Exams', 'ReportReviewNote') IS NULL ALTER TABLE [dbo].[Exams] ADD [ReportReviewNote] NVARCHAR(2000) NULL;"),
            ("ExamDocuments", @"
                IF OBJECT_ID(N'dbo.ExamDocuments', N'U') IS NULL
                BEGIN
                    CREATE TABLE [dbo].[ExamDocuments] (
                        [Id] INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
                        [ExamId] INT NOT NULL,
                        [Kind] NVARCHAR(30) NOT NULL,
                        [BookletType] NVARCHAR(5) NOT NULL,
                        [FileName] NVARCHAR(255) NOT NULL,
                        [ContentType] NVARCHAR(150) NOT NULL,
                        [Data] VARBINARY(MAX) NOT NULL,
                        [SizeBytes] BIGINT NOT NULL,
                        [UploadedByUserId] INT NULL,
                        [UploadedByUserName] NVARCHAR(150) NOT NULL,
                        [UploadedAt] DATETIME2 NOT NULL,
                        CONSTRAINT [FK_ExamDocuments_Exams_ExamId] FOREIGN KEY ([ExamId]) REFERENCES [dbo].[Exams]([Id]) ON DELETE CASCADE
                    );
                    CREATE INDEX [IX_ExamDocuments_ExamId] ON [dbo].[ExamDocuments]([ExamId]);
                END"),
            // Tek seferlik: önceki sürümde bütünleme kuralı arayüzde seçilemiyordu ve kod varsayılanı "Max" idi.
            // Selçuk kuralı uyarınca bütünleme finalin yerine geçer. Yalnızca aktif yönetmelik güncellenir;
            // kesinleşmiş sınavlar kendi dondurulmuş kurallarını korur (Yönerge 2 ve 6). İşlem denetim kaydına yazılır.
            ("GradingRegulations.ResitPolicy.ReplaceDefault", @"
                IF OBJECT_ID('dbo.AuditLogs') IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM [dbo].[AuditLogs] WHERE [Action] = N'SystemMigration' AND [EntityId] = N'ResitPolicyReplaceDefault')
                BEGIN
                    UPDATE [dbo].[GradingRegulations] SET [ResitPolicy] = N'Replace' WHERE [ResitPolicy] = N'Max';
                    INSERT INTO [dbo].[AuditLogs] ([CreatedAt], [UserName], [UserRole], [Action], [EntityType], [EntityId], [OldValue], [NewValue], [Reason])
                    VALUES (SYSUTCDATETIME(), N'Sistem', N'System', N'SystemMigration', N'GradingRegulation', N'ResitPolicyReplaceDefault',
                            N'Bütünleme: yüksek olan geçerli', N'Bütünleme: finalin yerine geçer',
                            N'Bütünleme notu finalin yerine geçer; final notu saklanır. Kesinleşmiş sınavlar dondurulmuş kurallarını korur.');
                END")
        };

        foreach (var (name, sql) in schemaPatches)
        {
            try
            {
                await db.Database.ExecuteSqlRawAsync(sql);
            }
            catch (Exception patchEx)
            {
                app.Logger.LogWarning(patchEx, "Şema güncellemesi uygulanamadı: {Patch}", name);
            }
        }

        // 3. Varsayılan Dekanlık, Bölüm, Ders ve 7'li Harf Yönetmeliği verilerini tohumla
        await DbSeeder.SeedAsync(db, app.Configuration, app.Logger);

        // 4. Not kuralları dondurulmamış eski sınavlar için mevcut kuralları bir kez dondur (bundan sonra yönetmelik
        //    değişiklikleri bu sınavların harf notlarını değiştirmez).
        var unfrozenExams = await db.Exams.Where(e => e.RegulationSnapshotJson == null).ToListAsync();
        if (unfrozenExams.Count > 0)
        {
            var snapshotJson = RegulationSnapshot.FromCurrent().ToJson();
            foreach (var exam in unfrozenExams)
            {
                exam.RegulationSnapshotJson = snapshotJson;
            }
            await db.SaveChangesAsync();
            app.Logger.LogInformation("{Count} eski sınavın not kuralları dondurularak sürümlendi.", unfrozenExams.Count);
        }
        app.Logger.LogInformation("MS SQL Server (SelcukSDS_DB) veritabanı ve başlangıç tohum verileri başarıyla hazırlandı.");
    }
    catch (Exception ex)
    {
        app.Logger.LogWarning(ex, "MS SQL Server başlatılırken uyarı oluştu: {Message}", ex.Message);
    }
}

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi().AllowAnonymous();
}

app.UseSdsSecurity();
app.UseCors("AllowClient");

app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();
app.UseMiddleware<SDS.API.Middleware.ErrorLoggingMiddleware>();

app.MapControllers();
// Barındırma platformlarının (Render, Koyeb...) sağlık kontrolü için kimlik gerektirmeyen uç nokta
app.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous().DisableRateLimiting();

app.Run();

static string ResolveSqlServerConnectionString(string defaultConnectionString)
{
    var candidateServers = new[]
    {
        @"localhost\SQLEXPRESS",
        @".\SQLEXPRESS",
        "localhost",
        @"(localdb)\MSSQLLocalDB"
    };

    try
    {
        foreach (var server in candidateServers)
        {
            try
            {
                var probeBuilder = new SqlConnectionStringBuilder(defaultConnectionString)
                {
                    DataSource = server,
                    InitialCatalog = "master",
                    ConnectTimeout = 1,
                    TrustServerCertificate = true
                };

                using var conn = new SqlConnection(probeBuilder.ConnectionString);
                conn.Open();

                var finalBuilder = new SqlConnectionStringBuilder(defaultConnectionString)
                {
                    DataSource = server,
                    TrustServerCertificate = true
                };
                return finalBuilder.ConnectionString;
            }
            catch
            {
                // Sonraki aday SQL Server örneğini dene
            }
        }
    }
    catch { }

    return defaultConnectionString;
}
