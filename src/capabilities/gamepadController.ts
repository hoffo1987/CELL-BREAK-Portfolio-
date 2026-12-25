import { detectCapabilities } from './detectCapabilities';

export type PadAction = 'previous' | 'next' | 'details' | 'back' | 'mode' | 'overlay' | 'index' | 'mute' | 'up' | 'down';

export interface PadHandlers {
  onAction(action: PadAction): void;
  /** Croce / A: preme il comando principale dell'oggetto, o la voce scelta nella plancia. */
  onPrimary(phase: 'down' | 'up'): void;
  /** Stick destro, già ripulito dalla zona morta: -1..1. */
  onSteer(x: number, y: number): void;
  /** Grilletto destro, 0..1. */
  onTrigger(value: number): void;
  /** Nome del pad collegato, null quando non ce n'è nessuno. */
  onConnection(name: string | null): void;
}

export interface GamepadController {
  readonly isSupported: boolean;
  start(): void;
  stop(): void;
  /** Vibrazione a due motori: intensità 0-1, durata in ms. */
  rumble(strong: number, weak: number, ms: number): void;
}

/** Mappatura "standard": vale per DualSense, Xbox e Switch Pro. */
const ACTIONS: Record<number, PadAction> = {
  1: 'back',
  2: 'details',
  3: 'mode',
  4: 'previous',
  5: 'next',
  6: 'index',
  8: 'overlay',
  9: 'mute',
  12: 'up',
  13: 'down',
  14: 'previous',
  15: 'next',
};
const PRIMARY = 0;
const TRIGGER = 7;
const DEAD_ZONE = 0.16;

const shapeAxis = (value: number): number => {
  const amount = Math.abs(value);
  return amount < DEAD_ZONE ? 0 : Math.sign(value) * ((amount - DEAD_ZONE) / (1 - DEAD_ZONE)) ** 1.4;
};

/** "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)" -> "DualSense Wireless Controller" */
const cleanName = (id: string): string => id.replace(/\s*\(.*\)\s*$/, '').replace(/^[\da-f]{4}-[\da-f]{4}-/i, '').trim() || 'Gamepad';

/** Volanti, joystick e pad sconosciuti numerano assi e tasti a modo loro: comandarci il sito farebbe solo danni. */
const isUsable = (pad: Gamepad | null): pad is Gamepad => pad?.connected === true && pad.mapping === 'standard';

/** Legge il pad solo mentre ce n'è uno collegato: senza pad non resta nessun loop acceso. */
export function createGamepadController(handlers: PadHandlers): GamepadController {
  const isSupported = detectCapabilities().gamepad;
  let index: number | null = null;
  let raf = 0;
  let pressed: boolean[] = [];
  let lastTrigger = 0;
  let wasSteering = false;

  const read = (): Gamepad | null => {
    try {
      const pads = navigator.getGamepads();
      return (index === null ? null : pads[index]) ?? null;
    } catch {
      return null;
    }
  };

  const release = (): void => {
    if (pressed[PRIMARY]) handlers.onPrimary('up');
    if (lastTrigger > 0) handlers.onTrigger(0);
    if (wasSteering) handlers.onSteer(0, 0);
    pressed = [];
    lastTrigger = 0;
    wasSteering = false;
  };

  const poll = (): void => {
    const pad = read();
    if (!pad?.connected) {
      detach();
      return;
    }
    raf = requestAnimationFrame(poll);
    pad.buttons.forEach((button, i) => {
      if (button.pressed === (pressed[i] ?? false)) return;
      pressed[i] = button.pressed;
      if (i === PRIMARY) handlers.onPrimary(button.pressed ? 'down' : 'up');
      else if (button.pressed && ACTIONS[i]) handlers.onAction(ACTIONS[i]);
    });
    const x = shapeAxis(pad.axes[2] ?? 0);
    const y = shapeAxis(pad.axes[3] ?? 0);
    const isSteering = x !== 0 || y !== 0;
    if (isSteering || wasSteering) handlers.onSteer(x, y);
    wasSteering = isSteering;
    const raw = pad.buttons[TRIGGER]?.value ?? 0;
    const trigger = raw < 0.05 ? 0 : raw;
    if (trigger !== lastTrigger) handlers.onTrigger(trigger);
    lastTrigger = trigger;
  };

  const attach = (pad: Gamepad): void => {
    if (index !== null || !isUsable(pad)) return;
    index = pad.index;
    // I pulsanti già premuti al collegamento non contano come pressioni nuove.
    pressed = pad.buttons.map((button) => button.pressed);
    handlers.onConnection(cleanName(pad.id));
    raf = requestAnimationFrame(poll);
  };
  const detach = (): void => {
    cancelAnimationFrame(raf);
    raf = 0;
    if (index === null) return;
    release();
    index = null;
    handlers.onConnection(null);
    // Un secondo pad già collegato prende il posto del primo.
    const next = navigator.getGamepads().find(isUsable);
    if (next) attach(next);
  };

  const onConnected = (event: GamepadEvent): void => attach(event.gamepad);
  const onDisconnected = (event: GamepadEvent): void => {
    if (event.gamepad.index === index) detach();
  };

  return {
    isSupported,
    start() {
      if (!isSupported) return;
      window.addEventListener('gamepadconnected', onConnected);
      window.addEventListener('gamepaddisconnected', onDisconnected);
      try {
        const already = navigator.getGamepads().find(isUsable);
        if (already) attach(already);
      } catch {
        // Bloccato dalla Permissions Policy: il sito resta comandabile da tastiera e mouse.
      }
    },
    stop() {
      window.removeEventListener('gamepadconnected', onConnected);
      window.removeEventListener('gamepaddisconnected', onDisconnected);
      cancelAnimationFrame(raf);
      if (index !== null) release();
      index = null;
    },
    rumble(strong, weak, ms) {
      if (index === null) return;
      try {
        const effect = read()?.vibrationActuator?.playEffect('dual-rumble', {
          duration: ms,
          strongMagnitude: Math.min(1, strong),
          weakMagnitude: Math.min(1, weak),
        });
        effect?.catch(() => undefined);
      } catch {
        // Pad senza motori.
      }
    },
  };
}
