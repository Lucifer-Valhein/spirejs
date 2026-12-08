import type { LifecycleAware } from '@spire-ts/core';

export interface ScheduledCronJob {
  readonly name: string;
  readonly expression: string;
  readonly handler: () => void | Promise<void>;
}

function matchCronField(field: string, value: number): boolean {
  if (field === '*') return true;
  for (const part of field.split(',')) {
    if (part.startsWith('*/')) {
      const step = Number(part.slice(2));
      if (!Number.isNaN(step) && step > 0 && value % step === 0) return true;
    } else if (part.includes('-')) {
      const [loStr, hiStr] = part.split('-');
      const lo = Number(loStr);
      const hi = Number(hiStr);
      if (!Number.isNaN(lo) && !Number.isNaN(hi) && value >= lo && value <= hi) return true;
    } else {
      const exact = Number(part);
      if (!Number.isNaN(exact) && value === exact) return true;
    }
  }
  return false;
}

/**
 * Standard 5-field cron matcher: "minute hour dayOfMonth month dayOfWeek".
 */
export function matchesCron(expression: string, date: Date): boolean {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`[SpireJS Cron] Invalid 5-field cron expression "${expression}"`);
  }
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  return (
    matchCronField(min, date.getMinutes()) &&
    matchCronField(hour, date.getHours()) &&
    matchCronField(dom, date.getDate()) &&
    matchCronField(mon, date.getMonth() + 1) &&
    matchCronField(dow, date.getDay())
  );
}

/**
 * Lifecycle-aware cron scheduler wired automatically to @Cron() methods by spire-go.
 * Starts on app.init() and cleans up its timer cleanly on app.destroy().
 */
export class CronScheduler implements LifecycleAware {
  private readonly jobs: ScheduledCronJob[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastTickMinute = -1;

  schedule(name: string, expression: string, handler: () => void | Promise<void>): void {
    // Validate expression eagerly at startup
    matchesCron(expression, new Date());
    this.jobs.push({ name, expression, handler });
  }

  listJobs(): readonly ScheduledCronJob[] {
    return this.jobs;
  }

  /** Manually evaluate & trigger matching jobs for a given Date (great for deterministic tests). */
  async tick(now: Date = new Date()): Promise<string[]> {
    const ran: string[] = [];
    for (const job of this.jobs) {
      if (matchesCron(job.expression, now)) {
        ran.push(job.name);
        await job.handler();
      }
    }
    return ran;
  }

  onInit(): void {
    if (this.jobs.length === 0 || this.timer) return;
    this.timer = setInterval(() => {
      const now = new Date();
      const minuteKey = Math.floor(now.getTime() / 60_000);
      if (minuteKey === this.lastTickMinute) return;
      this.lastTickMinute = minuteKey;
      void this.tick(now).catch((err) => {
        console.error('[SpireJS Cron] Unhandled job error:', err);
      });
    }, 15_000);
    // Do not keep Node/Bun process alive solely because of cron timer during tests
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  onDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
