/**
 * API browser 2025-2026 non ancora presenti in lib.dom.d.ts (verificato su TypeScript 7.1).
 * Scheduler, ViewTransition, DocumentPictureInPicture, CommandEvent e WebGPU sono già nella
 * lib ufficiale: qui NON vanno ridichiarati.
 */
export {};

declare global {
  // ---------------------------------------------------------------- Prompt API (LanguageModel)
  type LanguageModelAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

  interface LanguageModelPrompt {
    role: 'system' | 'user' | 'assistant';
    content: string;
  }

  interface LanguageModelExpected {
    type: 'text' | 'image' | 'audio';
    languages?: string[];
  }

  interface LanguageModelDownloadMonitor extends EventTarget {
    addEventListener(type: 'downloadprogress', listener: (event: ProgressEvent) => void): void;
  }

  interface LanguageModelCreateOptions {
    initialPrompts?: LanguageModelPrompt[];
    expectedInputs?: LanguageModelExpected[];
    expectedOutputs?: LanguageModelExpected[];
    signal?: AbortSignal;
    monitor?: (monitor: LanguageModelDownloadMonitor) => void;
  }

  interface LanguageModelSession extends EventTarget {
    prompt(input: string | LanguageModelPrompt[], options?: { signal?: AbortSignal }): Promise<string>;
    promptStreaming(
      input: string | LanguageModelPrompt[],
      options?: { signal?: AbortSignal },
    ): ReadableStream<string>;
    destroy(): void;
  }

  interface LanguageModelStatic {
    availability(
      options?: Pick<LanguageModelCreateOptions, 'expectedInputs' | 'expectedOutputs'>,
    ): Promise<LanguageModelAvailability>;
    create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
  }

  // ---------------------------------------------------------------- EyeDropper
  interface EyeDropper {
    open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
  }
  interface EyeDropperConstructor {
    new (): EyeDropper;
  }

  // ---------------------------------------------------------------- Compute Pressure
  type PressureSource = 'cpu';
  type PressureState = 'nominal' | 'fair' | 'serious' | 'critical';

  interface PressureRecord {
    readonly source: PressureSource;
    readonly state: PressureState;
    readonly time: DOMHighResTimeStamp;
  }
  interface PressureObserver {
    observe(source: PressureSource, options?: { sampleInterval?: number }): Promise<void>;
    unobserve(source: PressureSource): void;
    disconnect(): void;
  }
  interface PressureObserverConstructor {
    new (callback: (records: PressureRecord[], observer: PressureObserver) => void): PressureObserver;
    readonly knownSources?: readonly PressureSource[];
  }

  // ---------------------------------------------------------------- Window Management
  interface ScreenDetailed extends Screen {
    readonly availLeft: number;
    readonly availTop: number;
    readonly left: number;
    readonly top: number;
    readonly isPrimary: boolean;
    readonly isInternal: boolean;
    readonly devicePixelRatio: number;
    readonly label: string;
  }
  interface ScreenDetails extends EventTarget {
    readonly screens: readonly ScreenDetailed[];
    readonly currentScreen: ScreenDetailed;
  }

  // ---------------------------------------------------------------- WebHID
  interface HIDReportItem {
    readonly reportId?: number;
  }
  interface HIDCollectionInfo {
    readonly usagePage: number;
    readonly usage: number;
    readonly outputReports?: readonly HIDReportItem[];
  }
  interface HIDDevice extends EventTarget {
    readonly opened: boolean;
    readonly vendorId: number;
    readonly productId: number;
    readonly productName: string;
    readonly collections: readonly HIDCollectionInfo[];
    open(): Promise<void>;
    close(): Promise<void>;
    sendReport(reportId: number, data: BufferSource): Promise<void>;
  }
  interface HIDConnectionEvent extends Event {
    readonly device: HIDDevice;
  }
  interface HID extends EventTarget {
    getDevices(): Promise<HIDDevice[]>;
    requestDevice(options: {
      filters: { vendorId?: number; productId?: number; usagePage?: number; usage?: number }[];
    }): Promise<HIDDevice[]>;
    addEventListener(
      type: 'connect' | 'disconnect',
      listener: (event: HIDConnectionEvent) => void,
      options?: boolean | AddEventListenerOptions,
    ): void;
    removeEventListener(type: 'connect' | 'disconnect', listener: (event: HIDConnectionEvent) => void): void;
  }

  // ---------------------------------------------------------------- Superficie globale (sempre opzionale)
  interface Window {
    LanguageModel?: LanguageModelStatic;
    EyeDropper?: EyeDropperConstructor;
    PressureObserver?: PressureObserverConstructor;
    getScreenDetails?: () => Promise<ScreenDetails>;
  }
  interface Navigator {
    readonly hid?: HID;
  }
  interface Screen {
    readonly isExtended?: boolean;
  }

  namespace CSS {
    const paintWorklet: { addModule(url: string): Promise<void> } | undefined;
  }
}

/** Invoker Commands: attributi HTML non ancora tipizzati da @types/react. */
declare module 'react' {
  interface ButtonHTMLAttributes<T> {
    commandfor?: string;
    command?: string;
  }
}
