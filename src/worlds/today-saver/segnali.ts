import { useEffect, useState } from 'react';

/** Un numero che arriva dal banco: la scena lo scrive su `#scheda`, qui lo si legge solo quando cambia. */
export function useSignal(name: `--${string}`, atFirst = 0): number {
  const [value, setValue] = useState(atFirst);
  useEffect(() => {
    const sheet = document.getElementById('scheda');
    if (!sheet) return;
    const read = (): void => {
      const text = sheet.style.getPropertyValue(name);
      setValue(text === '' ? atFirst : Number(text));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [name, atFirst]);
  return value;
}
