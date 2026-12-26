import { type ReactNode, type RefObject, useEffect, useState } from 'react';

/** Chi ha chiesto meno movimento: la pagina non scorre da sola. */
export const isCalma = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Di quale posto si sta leggendo: l'ultima sezione che ha passato la metà della pagina. */
export function useLuogo(pagina: RefObject<HTMLElement | null>): string {
  const [luogo, setLuogo] = useState('');
  useEffect(() => {
    const sezioni = [...pagina.current!.querySelectorAll<HTMLElement>('[data-shot]')];
    const passate = new Set<Element>();
    // Il margine in alto non finisce mai: chi è già passato conta ancora, anche dopo un salto.
    const occhio = new IntersectionObserver(
      (voci) => {
        for (const { isIntersecting, target } of voci) passate[isIntersecting ? 'add' : 'delete'](target);
        setLuogo(sezioni.findLast((sezione) => passate.has(sezione))?.dataset.shot ?? '');
      },
      { root: pagina.current, rootMargin: '999999px 0px -50%' },
    );
    for (const sezione of sezioni) occhio.observe(sezione);
    return () => occhio.disconnect();
  }, [pagina]);
  return luogo;
}

/**
 * Anche la pagina cambia quando non la si guarda: un elemento `data-muta` che esce dalla vista dopo essere stato visto
 * prende `data-mutato`, e alla volta dopo lo perde. Con `data-muta="resta"` non torna più indietro.
 */
export function useMutazioni(pagina: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const visti = new WeakSet<Element>();
    const occhio = new IntersectionObserver(
      (voci) => {
        for (const { isIntersecting, target } of voci) {
          if (isIntersecting) visti.add(target);
          else if (visti.delete(target)) target.toggleAttribute('data-mutato', target.getAttribute('data-muta') === 'resta' || undefined);
        }
      },
      { root: pagina.current },
    );
    for (const element of pagina.current!.querySelectorAll('[data-muta]')) occhio.observe(element);
    return () => occhio.disconnect();
  }, [pagina]);
}

/**
 * Le parole segnate in rosso da qualcuno, voce per voce nell'ordine del testo: la frase e il nome della cosa che indica.
 * Passandoci sopra, o col fuoco, la scena risponde. Vedi `cue` in `scene.ts`.
 */
export const SEGNATE: readonly (readonly (readonly [frase: string, cosa: string])[])[] = [
  [['non fidarti di', 'fidarti'], ['guarda dietro di te', 'dietro']],
  [['impronte di cenere', 'orme']],
  [["lanterna dell'anima", 'faro']],
  [['Sguardo', 'sguardo'], ['Ombre', 'ombre'], ['Risonanza', 'risonanza']],
  [['Due occhi', 'occhi'], ['bocca verticale', 'denti'], ['sette anelli', 'anelli']],
  [["cicatrice d'argento", 'cicatrice']],
  [['finestre finte', 'finestre'], ['chiude tutto', 'chiudi']],
];

/** Un testo con le sue parole segnate. Una frase che non c'è più resta semplicemente senza segno. */
export function Segnato({ testo, parole = [] }: { testo: string; parole?: (typeof SEGNATE)[number] }) {
  const pezzi: ReactNode[] = [];
  let resto = testo;
  for (const [frase, cosa] of parole) {
    const dove = resto.indexOf(frase);
    if (dove < 0) continue;
    // Virgolette e punti attaccati alla frase restano con lei.
    const [apre] = /\S*$/.exec(resto.slice(0, dove))!;
    const [chiude] = /^\S*/.exec(resto.slice(dove + frase.length))!;
    pezzi.push(
      resto.slice(0, dove - apre.length),
      <span key={cosa} className="fg-intera">
        {apre}
        <Segno frase={frase} cosa={cosa} />
        {chiude}
      </span>,
    );
    resto = resto.slice(dove + frase.length + chiude.length);
  }
  pezzi.push(resto);
  return pezzi;
}

export function Segno({ frase, cosa }: { frase: string; cosa: string }) {
  return (
    <button type="button" className="fg-word" data-cue={cosa} aria-description="Si vede nella scena">
      <span>{frase}</span>
    </button>
  );
}

const PASSATO: Readonly<Record<string, string>> = { copia: 'ha copiato', prende: 'ha preso' };

/** La riga sotto il titolo, al passato: chi torna su trova che nel frattempo è già successo. */
export const alPassato = (riga: string): ReactNode[] =>
  riga.split(/\b(copia|prende)\b/).map((parola, i) => (PASSATO[parola] ? <b key={i}>{PASSATO[parola]}</b> : parola));
