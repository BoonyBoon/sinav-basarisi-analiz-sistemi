namespace SDS.API.Entities;

public class GradingRegulationEntity
{
    public int Id { get; set; }
    public string Name { get; set; } = "Selçuk Üniversitesi Resmi Notlandırma Yönetmeliği";
    public int MidtermWeight { get; set; } = 40;
    public int FinalWeight { get; set; } = 60;
    public string ScalesJson { get; set; } = string.Empty;
    /// <summary>"Max": bütünleme ile final notundan yüksek olanı geçerli; "Replace": bütünleme notu finalin yerine geçer.</summary>
    /// <summary>"Replace": bütünleme notu finalin yerine geçer (final notu saklanır). "Max": yüksek olan geçerli.</summary>
    public string ResitPolicy { get; set; } = "Replace";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class GradeScaleItemModel
{
    public string Grade { get; set; } = string.Empty;
    public decimal Min { get; set; }
    public decimal Max { get; set; }
    public decimal Coefficient { get; set; }
    public string Description { get; set; } = string.Empty;
}
