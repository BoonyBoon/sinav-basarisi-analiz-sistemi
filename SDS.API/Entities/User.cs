namespace SDS.API.Entities;

public class User
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Title { get; set; } // Prof. Dr., Doç. Dr., Öğr. Gör., vb.
    public string? Department { get; set; }
    public UserRole Role { get; set; } = UserRole.Instructor;
    public bool MustChangePassword { get; set; } = true;
    public string? PasswordResetToken { get; set; }
    public DateTime? PasswordResetTokenExpiresAt { get; set; }
    public bool IsActive { get; set; } = true;
    public bool IsProtected { get; set; } = false; // Dekanlık (Sistem Yöneticisi) hesabı koruması
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }

    // Navigation properties
    public ICollection<Course> InstructedCourses { get; set; } = new List<Course>();
    public ICollection<Exam> CreatedExams { get; set; } = new List<Exam>();
}
