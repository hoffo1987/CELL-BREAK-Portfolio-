/** I segni delle sette categorie, gli stessi dei tasti della consolle (griglia 24 x 24), nell'ordine in cui il testo le nomina. */
const MARKS: readonly { strokes?: string; fill?: string; ring?: number; dot?: readonly [x: number, y: number] }[] = [
  {
    strokes:
      'M7.5 11V8a1.6 1.6 0 0 1 3.2 0v3M10.7 10.6V6.9a1.6 1.6 0 0 1 3.2 0v3.9M13.9 10.8V7.6a1.6 1.6 0 0 1 3.2 0v3.6M17.1 10.4a1.6 1.6 0 0 1 3.2 0v3.1c0 4-2.9 7-6.8 7h-2.3c-3.3 0-5.8-2.6-5.8-5.8v-2.3c0-1 .8-1.9 1.9-1.9h2.4a1.9 1.9 0 0 1 0 3.8H8.8',
  },
  { fill: 'M13.6 2.2 4.4 13.6h6.1l-1.2 8.2 9.3-11.6h-6.2l1.2-8Z' },
  { strokes: 'M2.2 12s3.6-6.6 9.8-6.6S21.8 12 21.8 12s-3.6 6.6-9.8 6.6S2.2 12 2.2 12Z', ring: 3.2, dot: [12, 12] },
  { strokes: 'M12 2.6 19.6 5.4V11c0 5-3.3 8.7-7.6 10.4C7.7 19.7 4.4 16 4.4 11V5.4L12 2.6ZM12 7v10' },
  { strokes: 'M6 21h12M8.2 21v-1.2c0-2.3 1.2-3.8 3.1-5.2l-3.3-1.5a1.5 1.5 0 0 1-.6-2.1l2.9-4.6-.6-3 2.7 1.6c3.6.8 5.8 4.3 5.8 8.6V21', dot: [12.6, 8.9] },
  { strokes: 'M3.5 3.5 14 14M12 16.2l4.2-4.2M14 14l5.6 5.6M20.5 3.5 10 14M7.8 12l4.2 4.2M10 14l-5.6 5.6' },
  { strokes: 'M3 7.5l4.6 4.2L12 4.6l4.4 7.1L21 7.5l-1.8 9.8H4.8L3 7.5ZM5 20.4h14' },
];

export function SeatMark({ index }: { index: number }) {
  const { strokes, fill, ring, dot } = MARKS[index]!;
  return (
    <svg className="vs-mark" viewBox="0 0 24 24" aria-hidden="true">
      {strokes && <path d={strokes} />}
      {ring && <circle cx="12" cy="12" r={ring} />}
      {fill && <path className="is-full" d={fill} />}
      {dot && <circle className="is-full" cx={dot[0]} cy={dot[1]} r="1.1" />}
    </svg>
  );
}
