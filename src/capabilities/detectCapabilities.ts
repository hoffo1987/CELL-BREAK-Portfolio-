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

function detectWebGl2(): boolean {
  return probe(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  });
}

let cached: Capabilities | null = null;

export function detectCapabilities(): Capabilities {
  cached ??= {
    webgpu: probe(() => 'gpu' in navigator && navigator.gpu !== undefined),
    webgl2: detectWebGl2(),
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
