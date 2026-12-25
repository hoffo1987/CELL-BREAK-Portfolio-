import type { HubSet, SetContext } from './types';

/** Set provvisorio: cielo e terreno, in attesa di quello vero. */
export function create({ kit }: SetContext): HubSet {
  kit.sky({ stops: [{ at: -1, slot: 'accent', tone: -0.3 }, { at: 0.1, slot: 'accent' }], rough: 0.1 });
  kit.ground(-2.2, 'accent', { tone: -0.35 });
  return { air: { slot: 'accent', from: 10, to: 30, max: 0.6 } };
}
