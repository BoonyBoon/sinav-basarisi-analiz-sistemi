using Microsoft.EntityFrameworkCore;
using SDS.API.Entities;

namespace SDS.API.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Course> Courses => Set<Course>();
    public DbSet<Exam> Exams => Set<Exam>();
    public DbSet<OpticalFormatSetting> OpticalFormatSettings => Set<OpticalFormatSetting>();
    public DbSet<GradingRule> GradingRules => Set<GradingRule>();
    public DbSet<AnswerKey> AnswerKeys => Set<AnswerKey>();
    public DbSet<StudentExamResult> StudentExamResults => Set<StudentExamResult>();
    public DbSet<StudentAnswer> StudentAnswers => Set<StudentAnswer>();
    public DbSet<LearningOutcome> LearningOutcomes => Set<LearningOutcome>();
    public DbSet<OutcomeQuestionMapping> OutcomeQuestionMappings => Set<OutcomeQuestionMapping>();
    public DbSet<PasswordResetRequest> PasswordResetRequests => Set<PasswordResetRequest>();
    public DbSet<DepartmentEntity> Departments => Set<DepartmentEntity>();
    public DbSet<GradingRegulationEntity> GradingRegulations => Set<GradingRegulationEntity>();
    public DbSet<ScoreChange> ScoreChanges => Set<ScoreChange>();
    public DbSet<ExamArchiveSnapshot> ExamArchiveSnapshots => Set<ExamArchiveSnapshot>();
    public DbSet<AiImprovementRecommendationEntity> AiImprovementRecommendations => Set<AiImprovementRecommendationEntity>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<AcademicTerm> AcademicTerms => Set<AcademicTerm>();
    public DbSet<ExamDocument> ExamDocuments => Set<ExamDocument>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // --- User Configuration ---
        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(u => u.Id);
            entity.HasIndex(u => u.Username).IsUnique();
            entity.HasIndex(u => u.Email).IsUnique();
            entity.Property(u => u.Username).HasMaxLength(50).IsRequired();
            entity.Property(u => u.Email).HasMaxLength(150).IsRequired();
            entity.Property(u => u.FullName).HasMaxLength(150).IsRequired();
            entity.Property(u => u.Role).HasConversion<int>().IsRequired();
        });

        // --- Course Configuration ---
        modelBuilder.Entity<Course>(entity =>
        {
            entity.HasKey(c => c.Id);
            entity.Property(c => c.Code).HasMaxLength(50).IsRequired();
            entity.Property(c => c.Name).HasMaxLength(200).IsRequired();
            entity.Property(c => c.Department).HasMaxLength(150).IsRequired();
            entity.Property(c => c.Semester).HasMaxLength(50).IsRequired();
            entity.Property(c => c.AcademicYear).HasMaxLength(20).IsRequired();

            entity.HasOne(c => c.Instructor)
                  .WithMany(u => u.InstructedCourses)
                  .HasForeignKey(c => c.InstructorId)
                  .IsRequired(false)
                  .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(c => c.AssistantInstructor)
                  .WithMany()
                  .HasForeignKey(c => c.AssistantInstructorId)
                  .OnDelete(DeleteBehavior.NoAction);
        });

        // --- OpticalFormatSetting Configuration ---
        modelBuilder.Entity<OpticalFormatSetting>(entity =>
        {
            entity.HasKey(o => o.Id);
            entity.Property(o => o.Name).HasMaxLength(100).IsRequired();
            entity.Property(o => o.Description).HasMaxLength(500);
        });

        // --- GradingRule Configuration ---
        modelBuilder.Entity<GradingRule>(entity =>
        {
            entity.HasKey(g => g.Id);
            entity.Property(g => g.Name).HasMaxLength(100).IsRequired();
            entity.Property(g => g.WrongAnswerPenalty).HasPrecision(5, 4);
            entity.Property(g => g.DefaultQuestionPoint).HasPrecision(6, 2);
            entity.Property(g => g.PassingScore).HasPrecision(6, 2);
        });

        // --- Exam Configuration ---
        modelBuilder.Entity<Exam>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Title).HasMaxLength(250).IsRequired();
            entity.Property(e => e.ExamType).HasConversion<int>().IsRequired();
            entity.Property(e => e.ExamFormat).HasConversion<int>().IsRequired();
            entity.Property(e => e.MaxScore).HasPrecision(6, 2);
            entity.Property(e => e.AnswerKeySource).HasMaxLength(30);
            entity.Property(e => e.AnswerKeyApprovedByUserName).HasMaxLength(150);
            entity.Property(e => e.GeneralEvaluationSource).HasMaxLength(30);
            entity.Property(e => e.GeneralEvaluationAiModel).HasMaxLength(100);
            entity.Property(e => e.GeneralEvaluationUpdatedByUserName).HasMaxLength(150);
            entity.Property(e => e.SampleCountsJson).HasMaxLength(200);
            entity.Property(e => e.ReportStatus).HasMaxLength(30).IsRequired();
            entity.Property(e => e.ReportSubmittedByUserName).HasMaxLength(150);
            entity.Property(e => e.ReportReviewedByUserName).HasMaxLength(150);
            entity.Property(e => e.ReportReviewNote).HasMaxLength(2000);

            entity.HasOne(e => e.Course)
                  .WithMany(c => c.Exams)
                  .HasForeignKey(e => e.CourseId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.CreatedBy)
                  .WithMany(u => u.CreatedExams)
                  .HasForeignKey(e => e.CreatedById)
                  .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.OpticalFormatSetting)
                  .WithMany(o => o.Exams)
                  .HasForeignKey(e => e.OpticalFormatSettingId)
                  .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(e => e.GradingRule)
                  .WithMany(g => g.Exams)
                  .HasForeignKey(e => e.GradingRuleId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        // --- AnswerKey Configuration ---
        modelBuilder.Entity<AnswerKey>(entity =>
        {
            entity.HasKey(a => a.Id);
            entity.Property(a => a.BookletType).HasMaxLength(10).IsRequired();
            entity.Property(a => a.Answers).HasMaxLength(500).IsRequired();

            entity.HasIndex(a => new { a.ExamId, a.BookletType }).IsUnique();

            entity.HasOne(a => a.Exam)
                  .WithMany(e => e.AnswerKeys)
                  .HasForeignKey(a => a.ExamId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // --- LearningOutcome Configuration ---
        modelBuilder.Entity<LearningOutcome>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.Code).HasMaxLength(30).IsRequired();
            entity.Property(l => l.Description).HasMaxLength(1000).IsRequired();

            entity.HasOne(l => l.Course)
                  .WithMany(c => c.LearningOutcomes)
                  .HasForeignKey(l => l.CourseId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // --- OutcomeQuestionMapping Configuration ---
        modelBuilder.Entity<OutcomeQuestionMapping>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.Property(m => m.MaxPoint).HasPrecision(6, 2);
            entity.Property(m => m.WeightPercentage).HasPrecision(5, 2);

            entity.HasIndex(m => new { m.ExamId, m.QuestionNumber, m.LearningOutcomeId }).IsUnique();

            entity.HasOne(m => m.Exam)
                  .WithMany(e => e.OutcomeQuestionMappings)
                  .HasForeignKey(m => m.ExamId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(m => m.LearningOutcome)
                  .WithMany(l => l.OutcomeQuestionMappings)
                  .HasForeignKey(m => m.LearningOutcomeId)
                  .OnDelete(DeleteBehavior.NoAction);
        });

        // --- StudentExamResult Configuration ---
        modelBuilder.Entity<StudentExamResult>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.Property(r => r.StudentNumber).HasMaxLength(50).IsRequired();
            entity.Property(r => r.StudentFullName).HasMaxLength(150).IsRequired();
            entity.Property(r => r.BookletType).HasMaxLength(10).IsRequired();
            entity.Property(r => r.NetScore).HasPrecision(6, 2);
            entity.Property(r => r.RawScore).HasPrecision(6, 2);
            entity.Property(r => r.FinalScore).HasPrecision(6, 2);
            entity.Property(r => r.ProjectScore).HasPrecision(6, 2);
            entity.Property(r => r.LetterGrade).HasMaxLength(5);

            entity.HasIndex(r => new { r.ExamId, r.StudentNumber }).IsUnique();

            entity.HasOne(r => r.Exam)
                  .WithMany(e => e.StudentExamResults)
                  .HasForeignKey(r => r.ExamId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // --- StudentAnswer Configuration ---
        modelBuilder.Entity<StudentAnswer>(entity =>
        {
            entity.HasKey(sa => sa.Id);
            entity.Property(sa => sa.GivenAnswer).HasMaxLength(1000).IsRequired();
            entity.Property(sa => sa.CorrectAnswer).HasMaxLength(1000);
            entity.Property(sa => sa.EarnedScore).HasPrecision(6, 2);

            entity.HasIndex(sa => new { sa.StudentExamResultId, sa.QuestionNumber }).IsUnique();

            entity.HasOne(sa => sa.StudentExamResult)
                  .WithMany(r => r.StudentAnswers)
                  .HasForeignKey(sa => sa.StudentExamResultId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // --- PasswordResetRequest Configuration ---
        modelBuilder.Entity<PasswordResetRequest>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Token).HasMaxLength(100).IsRequired();
            entity.Property(r => r.Status).HasMaxLength(50).IsRequired();
            entity.Property(r => r.NewPasswordHash).HasMaxLength(500);

            entity.HasOne(r => r.User)
                  .WithMany()
                  .HasForeignKey(r => r.UserId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(r => r.ApprovedByUser)
                  .WithMany()
                  .HasForeignKey(r => r.ApprovedByUserId)
                  .OnDelete(DeleteBehavior.NoAction);
        });

        // --- DepartmentEntity Configuration ---
        modelBuilder.Entity<DepartmentEntity>(entity =>
        {
            entity.ToTable("Departments");
            entity.HasKey(d => d.Id);
            entity.Property(d => d.Code).HasMaxLength(30).IsRequired();
            entity.Property(d => d.Name).HasMaxLength(150).IsRequired();
            entity.Property(d => d.Faculty).HasMaxLength(150).IsRequired();
        });

        // --- GradingRegulationEntity Configuration ---
        modelBuilder.Entity<GradingRegulationEntity>(entity =>
        {
            entity.ToTable("GradingRegulations");
            entity.HasKey(g => g.Id);
            entity.Property(g => g.Name).HasMaxLength(200).IsRequired();
            entity.Property(g => g.ScalesJson).IsRequired();
            entity.Property(g => g.ResitPolicy).HasMaxLength(20).IsRequired();
        });

        // --- ScoreChange (Audit Log) Configuration ---
        modelBuilder.Entity<ScoreChange>(entity =>
        {
            entity.ToTable("ScoreChanges");
            entity.HasKey(s => s.Id);
            entity.Property(s => s.CourseCode).HasMaxLength(50);
            entity.Property(s => s.ExamTitle).HasMaxLength(250);
            entity.Property(s => s.StudentNumber).HasMaxLength(50).IsRequired();
            entity.Property(s => s.StudentFullName).HasMaxLength(150).IsRequired();
            entity.Property(s => s.OldScore).HasPrecision(6, 2);
            entity.Property(s => s.NewScore).HasPrecision(6, 2);
            entity.Property(s => s.OldLetterGrade).HasMaxLength(10);
            entity.Property(s => s.NewLetterGrade).HasMaxLength(10);
            entity.Property(s => s.Reason).HasMaxLength(1000).IsRequired();
            entity.Property(s => s.ChangedByUserName).HasMaxLength(150).IsRequired();
            entity.Property(s => s.ChangedByRole).HasMaxLength(50);
        });

        // --- ExamArchiveSnapshot Configuration ---
        modelBuilder.Entity<ExamArchiveSnapshot>(entity =>
        {
            entity.ToTable("ExamArchiveSnapshots");
            entity.HasKey(a => a.Id);
            entity.Property(a => a.CourseCode).HasMaxLength(50).IsRequired();
            entity.Property(a => a.CourseName).HasMaxLength(200).IsRequired();
            entity.Property(a => a.Department).HasMaxLength(150);
            entity.Property(a => a.AcademicYear).HasMaxLength(30);
            entity.Property(a => a.Semester).HasMaxLength(30);
            entity.Property(a => a.ExamType).HasMaxLength(50);
            entity.Property(a => a.VersionTag).HasMaxLength(150);
            entity.Property(a => a.ArchivedByUserName).HasMaxLength(150);
        });

        // --- AiImprovementRecommendationEntity Configuration ---
        modelBuilder.Entity<AiImprovementRecommendationEntity>(entity =>
        {
            entity.ToTable("AiImprovementRecommendations");
            entity.HasKey(r => r.Id);
            entity.Property(r => r.CourseCode).HasMaxLength(50);
            entity.Property(r => r.ExamTitle).HasMaxLength(250);
            entity.Property(r => r.QuestionReference).HasMaxLength(100);
            entity.Property(r => r.OutcomeCode).HasMaxLength(50);
            entity.Property(r => r.SuccessRate).HasPrecision(6, 2);
            entity.Property(r => r.RecommendationText).HasMaxLength(2000).IsRequired();
            entity.Property(r => r.InstructorActionNote).HasMaxLength(2000);
            entity.Property(r => r.Status).HasMaxLength(50);
            entity.Property(r => r.AiModelVersion).HasMaxLength(100);
            entity.Property(r => r.UpdatedByUserName).HasMaxLength(150);
        });

        // --- AuditLog Configuration ---
        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.ToTable("AuditLogs");
            entity.HasKey(a => a.Id);
            entity.Property(a => a.UserName).HasMaxLength(150).IsRequired();
            entity.Property(a => a.UserRole).HasMaxLength(50).IsRequired();
            entity.Property(a => a.Action).HasMaxLength(100).IsRequired();
            entity.Property(a => a.EntityType).HasMaxLength(100).IsRequired();
            entity.Property(a => a.EntityId).HasMaxLength(100);
            entity.Property(a => a.CourseCode).HasMaxLength(50);
            entity.Property(a => a.Department).HasMaxLength(150);
            entity.Property(a => a.OldValue).HasMaxLength(4000);
            entity.Property(a => a.NewValue).HasMaxLength(4000);
            entity.Property(a => a.Reason).HasMaxLength(1000);
            entity.Property(a => a.IpAddress).HasMaxLength(64);
            entity.HasIndex(a => a.CreatedAt);
        });

        // --- AcademicTerm Configuration ---
        modelBuilder.Entity<AcademicTerm>(entity =>
        {
            entity.ToTable("AcademicTerms");
            entity.HasKey(t => t.Id);
            entity.Property(t => t.AcademicYear).HasMaxLength(20).IsRequired();
            entity.Property(t => t.Semester).HasMaxLength(30).IsRequired();
            entity.Property(t => t.Status).HasMaxLength(20).IsRequired();
            entity.Property(t => t.EffectiveDate).HasMaxLength(20);
            entity.Property(t => t.VersionTag).HasMaxLength(150);
            entity.Property(t => t.Faculty).HasMaxLength(150);
            entity.HasIndex(t => new { t.AcademicYear, t.Semester, t.Faculty }).IsUnique();
        });

        // --- Notification Configuration ---
        modelBuilder.Entity<Notification>(entity =>
        {
            entity.ToTable("Notifications");
            entity.HasKey(n => n.Id);
            entity.Property(n => n.Title).HasMaxLength(200).IsRequired();
            entity.Property(n => n.Message).HasMaxLength(1000).IsRequired();
            entity.Property(n => n.Type).HasMaxLength(50).IsRequired();
            entity.Property(n => n.RelatedUrl).HasMaxLength(300);

            entity.HasOne(n => n.User)
                  .WithMany()
                  .HasForeignKey(n => n.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });
    
        // --- ExamDocument (soru kitapçığı) ---
        modelBuilder.Entity<ExamDocument>(entity =>
        {
            entity.ToTable("ExamDocuments");
            entity.HasKey(d => d.Id);
            entity.Property(d => d.Kind).HasMaxLength(30).IsRequired();
            entity.Property(d => d.BookletType).HasMaxLength(5).IsRequired();
            entity.Property(d => d.FileName).HasMaxLength(255).IsRequired();
            entity.Property(d => d.ContentType).HasMaxLength(150).IsRequired();
            entity.Property(d => d.UploadedByUserName).HasMaxLength(150).IsRequired();
            entity.HasIndex(d => d.ExamId);
            entity.HasOne(d => d.Exam)
                  .WithMany()
                  .HasForeignKey(d => d.ExamId)
                  .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
