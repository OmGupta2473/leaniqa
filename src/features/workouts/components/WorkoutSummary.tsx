import type { WorkoutSummary as WorkoutSummaryData } from '../types';

export interface WorkoutSummaryProps {
  summary: WorkoutSummaryData;
}

export function WorkoutSummary({ summary }: WorkoutSummaryProps) {
  return (
    <div className="wk-summary" aria-label="Workout summary">
      <span>{summary.exerciseCount} {summary.exerciseCount === 1 ? 'exercise' : 'exercises'}</span>
      <span aria-hidden="true">·</span>
      <span>{summary.setCount} {summary.setCount === 1 ? 'set' : 'sets'}</span>
      <span aria-hidden="true">·</span>
      <strong>{summary.totalVolumeKg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg volume</strong>
    </div>
  );
}
