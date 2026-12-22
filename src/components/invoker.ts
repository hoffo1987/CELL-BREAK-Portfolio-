import { type RefObject, useEffect, useRef } from 'react';
import { detectCapabilities } from '../capabilities/detectCapabilities';

/**
 * Invoker Commands: il pulsante dichiara bersaglio e comando in HTML, il bersaglio riceve un evento `command`.
 * Dove il browser non li conosce, lo stesso pulsante usa un normale onClick.
 */
export function invokerProps(target: string, command: `--${string}`, fallback: () => void): React.ButtonHTMLAttributes<HTMLButtonElement> {
  return detectCapabilities().invokerCommands ? { commandfor: target, command } : { onClick: fallback };
}

export function useInvokerTarget(ref: RefObject<HTMLElement | null>, handle: (command: string) => void): void {
  const latest = useRef(handle);
  useEffect(() => {
    latest.current = handle;
  });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listener = (event: Event): void => latest.current((event as CommandEvent).command);
    element.addEventListener('command', listener);
    return () => element.removeEventListener('command', listener);
  }, [ref]);
}
