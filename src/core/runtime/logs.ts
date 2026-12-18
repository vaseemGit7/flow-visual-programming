/**
 * Append-only, bounded log with O(1) snapshots.
 *
 * Entries are only ever appended to the current backing array. When the log
 * exceeds its limit, the oldest entries are dropped by advancing `start`; once
 * the dead prefix is as large as the limit, the live part is copied into a NEW
 * array. A backing array is therefore never modified below its current length,
 * which makes a `(array, start, end)` triple a stable snapshot forever.
 */
export interface LogView<T> {
  readonly array: readonly T[];
  readonly start: number;
  readonly end: number;
  /** How many entries were dropped before `start` (cumulative). */
  readonly dropped: number;
}

export class BoundedLog<T> {
  private array: T[] = [];
  private start = 0;
  private droppedCount = 0;

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('log limit must be a positive integer');
  }

  push(entry: T): void {
    this.array.push(entry);
    if (this.array.length - this.start > this.limit) {
      this.start += 1;
      this.droppedCount += 1;
      if (this.start >= this.limit) {
        this.array = this.array.slice(this.start);
        this.start = 0;
      }
    }
  }

  get length(): number {
    return this.array.length - this.start;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  view(): LogView<T> {
    return { array: this.array, start: this.start, end: this.array.length, dropped: this.droppedCount };
  }
}

/** Materialize a view as a fresh array. */
export function viewToArray<T>(v: LogView<T>): T[] {
  return v.array.slice(v.start, v.end);
}
