/** Rilevamento una tantum di tutte le feature browser usate dal portfolio. Non lancia mai. */
export interface Capabilities {
  webgpu: boolean;
  webgl2: boolean;
  hdr: boolean;
  wideGamut: boolean;
  viewTransitions: boolean;
  coalescedEvents: boolean;
  gamepad: boolean;
  webHid: boolean;
  documentPip: boolean;
  windowManagement: boolean;
  multiScreen: boolean;
  eyeDropper: boolean;
  computePressure: boolean;
  builtInAi: boolean;
  opfs: boolean;
  schedulerYield: boolean;
  paintWorklet: boolean;
  invokerCommands: boolean;
  reducedMotion: boolean;
}

const probe = (test: () => boolean): boolean => {
  try {
    return test();
  } catch {
    return false;
  }
};

const media = (query: string): boolean => probe(() => window.matchMedia(query).matches);

let cached: Capabilities | null = null;

export function detectCapabilities(): Capabilities {
  cached ??= {
    webgpu: probe(() => 'gpu' in navigator && navigator.gpu !== undefined),
    // Niente contesto di prova: perderlo apposta può trascinare giù anche il device WebGPU.
    webgl2: probe(() => 'WebGL2RenderingContext' in window),
    hdr: media('(dynamic-range: high)'),
    wideGamut: media('(color-gamut: p3)'),
    viewTransitions: probe(() => typeof document.startViewTransition === 'function'),
    coalescedEvents: probe(() => 'getCoalescedEvents' in PointerEvent.prototype),
    gamepad: probe(() => typeof navigator.getGamepads === 'function'),
    webHid: probe(() => navigator.hid !== undefined),
    documentPip: probe(() => 'documentPictureInPicture' in window),
    windowManagement: probe(() => typeof window.getScreenDetails === 'function'),
    multiScreen: probe(() => window.screen.isExtended === true),
    eyeDropper: probe(() => typeof window.EyeDropper === 'function'),
    computePressure: probe(() => 'PressureObserver' in window),
    builtInAi: probe(() => 'LanguageModel' in window),
    opfs: probe(() => typeof navigator.storage.getDirectory === 'function'),
    schedulerYield: probe(() => typeof window.scheduler.yield === 'function'),
    paintWorklet: probe(() => 'paintWorklet' in CSS),
    invokerCommands: probe(() => 'commandForElement' in HTMLButtonElement.prototype),
    reducedMotion: media('(prefers-reduced-motion: reduce)'),
  };
  return cached;
}

/** Cede il main thread tra due blocchi di lavoro, con fallback per i browser senza scheduler. */
export function yieldToMain(): Promise<void> {
  if (detectCapabilities().schedulerYield) return window.scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Chi ha chiesto al browser di risparmiare dati scarica solo ciò che apre. */
export const savesData = (): boolean => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** Esegue un task non critico quando il main thread è libero. */
export function runInBackground(task: () => void): void {
  const guarded = (): void => {
    try {
      task();
    } catch (error) {
      console.warn('[cell-break] task in background fallito', error);
    }
  };
  if (probe(() => typeof window.scheduler.postTask === 'function')) {
    void window.scheduler.postTask(guarded, { priority: 'background' }).catch(() => undefined);
  } else {
    setTimeout(guarded, 32);
  }
}
