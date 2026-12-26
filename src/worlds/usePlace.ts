import { type RefObject, useEffect, useState } from 'react';

/** Di quale posto si sta leggendo: l'ultima sezione `data-shot` che ha passato la metà della scheda. Vuoto finché si è in cima. */
export function usePlace(sheet: RefObject<HTMLElement | null>): string {
  const [place, setPlace] = useState('');
  useEffect(() => {
    const sections = [...sheet.current!.querySelectorAll<HTMLElement>('[data-shot]')];
    const passed = new Set<Element>();
    // Il margine in alto non finisce mai: chi è già passato conta ancora, anche dopo un salto.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) passed[isIntersecting ? 'add' : 'delete'](target);
        setPlace(sections.findLast((section) => passed.has(section))?.dataset.shot ?? '');
      },
      { root: sheet.current, rootMargin: '999999px 0px -50%' },
    );
    for (const section of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [sheet]);
  return place;
}
