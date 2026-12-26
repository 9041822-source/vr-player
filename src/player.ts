// Один <video> на всі ролики: дозвіл на звук, отриманий кнопкою «Старт», діє і для наступних.

const ERRORS: Record<number, string> = {
  1: 'завантаження перервано',
  2: 'помилка читання: можливо, флешку від\'єднано',
  3: 'помилка декодування відео',
  4: 'формат не підтримується або файл не читається',
};

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer = 0;
  const limit = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(`${what}: немає відповіді ${ms / 1000} с`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export class Player {
  /** Показані кадри відео, лічить сам браузер. */
  presentedFrames = 0;
  private url: string | null = null;

  constructor(readonly video: HTMLVideoElement) {
    const count = (_: number, meta: VideoFrameCallbackMetadata) => {
      this.presentedFrames = meta.presentedFrames;
      video.requestVideoFrameCallback(count);
    };
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(count);
  }

  errorText(): string {
    const e = this.video.error;
    return e ? `${ERRORS[e.code] ?? 'невідома помилка'} (код ${e.code})` : 'невідома помилка';
  }

  /** Синхронно ставить джерело й запускає відтворення: перший виклик має бути прямо з натискання. */
  open(file: File): { ready: Promise<void>; playing: Promise<void> } {
    const old = this.url;
    this.url = URL.createObjectURL(file);
    const ready = withTimeout(this.once('loadedmetadata'), 20000, 'Відкриття відео');
    this.video.src = this.url;
    if (old) URL.revokeObjectURL(old);
    const playing = this.video.play();
    // Обидва результати обробляє той, хто викликав; це лише запобігає «unhandled rejection».
    ready.catch(() => {});
    playing.catch(() => {});
    return { ready, playing };
  }

  close(): void {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  async seek(seconds: number): Promise<number> {
    const t = performance.now();
    const done = this.once('seeked');
    this.video.currentTime = seconds;
    await withTimeout(done, 20000, 'Перемотка');
    return performance.now() - t;
  }

  private once(event: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = new AbortController();
      const options = { signal: stop.signal };
      this.video.addEventListener(event, () => { stop.abort(); resolve(); }, options);
      this.video.addEventListener('error', () => { stop.abort(); reject(new Error(this.errorText())); }, options);
    });
  }
}
