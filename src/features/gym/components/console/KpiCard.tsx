export function KpiCard({
  label,
  value,
  sublabel,
  progress,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  progress?: number;
}) {
  return (
    <div className="gym-kpi">
      <div className="gym-kpi-label">{label}</div>
      <div className="gym-kpi-value">{value}</div>
      {sublabel && <div className="gym-kpi-sub">{sublabel}</div>}
      {progress !== undefined && (
        <div className="gym-meter" aria-hidden="true">
          <div
            className="gym-meter-fill"
            style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
          />
        </div>
      )}
    </div>
  );
}