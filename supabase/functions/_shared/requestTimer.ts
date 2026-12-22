export class RequestTimer {
  private marks: Array<{ label: string; ms: number }> = [];
  private lastAt: number;
  private startAt: number;

  constructor() {
    this.startAt = Date.now();
    this.lastAt = this.startAt;
  }

  mark(label: string): void {
    const now = Date.now();
    this.marks.push({ label, ms: now - this.lastAt });
    this.lastAt = now;
  }

  asObject(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of this.marks) out[m.label] = (out[m.label] ?? 0) + m.ms;
    out.total = Date.now() - this.startAt;
    return out;
  }
}