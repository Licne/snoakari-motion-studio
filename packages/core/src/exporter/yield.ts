/**
 * Unthrottled scheduler utilities for long-running background-tab exports.
 * Standard `setTimeout(fn, 0)` gets throttled to >=1000ms by Chromium when a tab is backgrounded.
 * `MessageChannel` yields immediately on the next macrotask, and an inline Web Worker timer
 * avoids background-tab clamping during encoder backpressure waits.
 */
export class UnthrottledYielder {
  private channel: MessageChannel | null = null;
  private resolvers: Array<() => void> = [];
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private timerCallbacks = new Map<number, () => void>();
  private nextTimerId = 1;

  constructor() {
    if (typeof MessageChannel !== 'undefined') {
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = () => {
        const fn = this.resolvers.shift();
        if (fn) fn();
      };
    }

    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const code = `self.onmessage = function(e) { var id = e.data.id; setTimeout(function() { self.postMessage(id); }, e.data.ms); };`;
        const blob = new Blob([code], { type: 'application/javascript' });
        this.workerUrl = URL.createObjectURL(blob);
        this.worker = new Worker(this.workerUrl);
        this.worker.onmessage = e => {
          const id = e.data as number;
          const cb = this.timerCallbacks.get(id);
          if (cb) {
            this.timerCallbacks.delete(id);
            cb();
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  /** Yields to the UI/event loop without Chromium's 1000ms background-tab setTimeout clamping. */
  yieldFrame(): Promise<void> {
    if (this.channel) {
      return new Promise(resolve => {
        this.resolvers.push(resolve);
        this.channel!.port2.postMessage(null);
      });
    }
    return new Promise(resolve => setTimeout(resolve, 0));
  }

  /** Short unthrottled wait used when encoder backpressure queue is full. */
  waitMs(ms: number): Promise<void> {
    if (this.worker) {
      return new Promise(resolve => {
        const id = this.nextTimerId++;
        this.timerCallbacks.set(id, resolve);
        this.worker!.postMessage({ id, ms: Math.max(1, ms) });
      });
    }
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  dispose(): void {
    if (this.channel) {
      this.channel.port1.close();
      this.channel.port2.close();
      this.channel = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    for (const r of this.resolvers) r();
    this.resolvers = [];
    for (const cb of this.timerCallbacks.values()) cb();
    this.timerCallbacks.clear();
  }
}
