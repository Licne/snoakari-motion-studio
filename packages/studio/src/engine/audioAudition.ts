export interface AudioAuditionState {
  activeRef: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  error: string | null;
}

type AuditionListener = (state: AudioAuditionState) => void;

/**
 * Lightweight singleton audio audition player for ResourcesPanel and Inspector audio fields.
 * - Keeps a single HTMLAudioElement so audition tracks never overlap.
 * - Automatically coordinates mutual exclusion with the main Stage playback engine.
 * - Runs zero timers/rAF when idle.
 */
class AudioAuditionManager {
  private el: HTMLAudioElement | null = null;
  private listeners = new Set<AuditionListener>();
  private onBeforePlayCb: (() => void) | null = null;
  private rafId: number | null = null;
  private lastTickEmit = 0;

  private state: AudioAuditionState = {
    activeRef: null,
    playing: false,
    currentTime: 0,
    duration: 0,
    error: null
  };

  setOnBeforePlay(cb: () => void): void {
    this.onBeforePlayCb = cb;
  }

  getState(): AudioAuditionState {
    return this.state;
  }

  isActiveRef(ref: string): boolean {
    return Boolean(ref) && this.state.activeRef === ref;
  }

  subscribe(cb: AuditionListener): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit(): void {
    const snap: AudioAuditionState = { ...this.state };
    for (const cb of this.listeners) cb(snap);
  }

  private stopProgressLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private startProgressLoop(): void {
    if (this.rafId !== null) return;
    const tick = (now: number) => {
      if (!this.state.playing || !this.el) {
        this.rafId = null;
        return;
      }
      if (now - this.lastTickEmit >= 65) {
        this.lastTickEmit = now;
        const cur = Number.isFinite(this.el.currentTime) ? this.el.currentTime : 0;
        const dur = Number.isFinite(this.el.duration) ? this.el.duration : this.state.duration;
        if (Math.abs(cur - this.state.currentTime) > 0.01 || Math.abs(dur - this.state.duration) > 0.01) {
          this.state = { ...this.state, currentTime: cur, duration: dur };
          this.emit();
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private ensureAudioElement(): HTMLAudioElement {
    if (this.el) return this.el;
    const audio = new Audio();
    audio.preload = 'metadata';

    audio.addEventListener('loadedmetadata', () => {
      if (!this.state.activeRef) return;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      this.state = { ...this.state, duration: dur };
      this.emit();
    });

    audio.addEventListener('ended', () => {
      this.stopProgressLoop();
      this.state = {
        ...this.state,
        playing: false,
        currentTime: 0
      };
      this.emit();
    });

    audio.addEventListener('error', () => {
      this.stopProgressLoop();
      this.state = {
        ...this.state,
        playing: false,
        error: 'Failed to play audio'
      };
      this.emit();
    });

    this.el = audio;
    return audio;
  }

  toggle(ref: string, url: string): void {
    if (!ref || !url) return;
    const audio = this.ensureAudioElement();

    if (this.state.activeRef === ref) {
      if (this.state.playing) {
        audio.pause();
        this.stopProgressLoop();
        this.state = {
          ...this.state,
          playing: false,
          currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : this.state.currentTime
        };
        this.emit();
        return;
      }

      this.onBeforePlayCb?.();
      this.state = { ...this.state, playing: true, error: null };
      this.emit();
      void audio
        .play()
        .then(() => {
          if (this.state.activeRef === ref && this.state.playing) {
            this.startProgressLoop();
          }
        })
        .catch(() => {
          this.stopProgressLoop();
          this.state = { ...this.state, playing: false };
          this.emit();
        });
      return;
    }

    // Switching to a new audio source
    this.stopProgressLoop();
    audio.pause();
    audio.src = url;
    audio.currentTime = 0;

    this.onBeforePlayCb?.();
    this.state = {
      activeRef: ref,
      playing: true,
      currentTime: 0,
      duration: 0,
      error: null
    };
    this.emit();

    void audio
      .play()
      .then(() => {
        if (this.state.activeRef === ref && this.state.playing) {
          const dur = Number.isFinite(audio.duration) ? audio.duration : this.state.duration;
          this.state = { ...this.state, duration: dur };
          this.emit();
          this.startProgressLoop();
        }
      })
      .catch(() => {
        this.stopProgressLoop();
        this.state = { ...this.state, playing: false };
        this.emit();
      });
  }

  seek(ref: string, fraction: number): void {
    if (this.state.activeRef !== ref || !this.el) return;
    const dur = Number.isFinite(this.el.duration) && this.el.duration > 0 ? this.el.duration : this.state.duration;
    if (dur <= 0) return;
    const clamped = Math.max(0, Math.min(1, fraction));
    const target = clamped * dur;
    try {
      this.el.currentTime = target;
      this.state = { ...this.state, currentTime: target, duration: dur };
      this.emit();
    } catch {
      // ignore seek error before metadata loads
    }
  }

  stop(): void {
    this.stopProgressLoop();
    if (this.el) {
      try {
        this.el.pause();
      } catch {
        // ignore
      }
    }
    if (this.state.activeRef !== null || this.state.playing) {
      this.state = {
        activeRef: null,
        playing: false,
        currentTime: 0,
        duration: 0,
        error: null
      };
      this.emit();
    }
  }
}

export const audioAudition = new AudioAuditionManager();
