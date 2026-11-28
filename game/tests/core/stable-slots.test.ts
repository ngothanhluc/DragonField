import { describe, expect, it } from 'vitest';
import { StableSlots } from '../../assets/scripts/core/view/stable-slots';

describe('StableSlots', () => {
  it('gives each id its own slot and keeps it while the id stays present', () => {
    const slots = new StableSlots(8);
    slots.sync([10, 11, 12]);

    expect(slots.slotOf(10)).toBe(0);
    expect(slots.slotOf(11)).toBe(1);
    expect(slots.slotOf(12)).toBe(2);

    slots.sync([12, 11, 10]);
    expect(slots.slotOf(10)).toBe(0);
    expect(slots.slotOf(11)).toBe(1);
    expect(slots.slotOf(12)).toBe(2);
    expect(slots.activeSlots).toEqual([2, 1, 0]);
  });

  it('compacting a collected item out of the front leaves the survivors on their slots', () => {
    const slots = new StableSlots(8);
    slots.sync([10, 11, 12]);
    slots.sync([11, 12]);

    expect(slots.slotOf(10)).toBeUndefined();
    expect(slots.slotOf(11)).toBe(1);
    expect(slots.slotOf(12)).toBe(2);
    expect(slots.releasedSlots).toEqual([0]);
  });

  it('reuses a released slot for a new id instead of growing the pool', () => {
    const slots = new StableSlots(8);
    slots.sync([10, 11, 12]);
    slots.sync([11, 12]);
    slots.sync([11, 12, 13]);

    expect(slots.slotOf(13)).toBe(0);
    expect(slots.allocated).toBe(3);
    expect(slots.activeSlots).toEqual([1, 2, 0]);
  });

  it('skips ids past capacity without allocating or stealing a slot', () => {
    const slots = new StableSlots(2);
    slots.sync([10, 11, 12]);

    expect(slots.slotOf(10)).toBe(0);
    expect(slots.slotOf(11)).toBe(1);
    expect(slots.slotOf(12)).toBeUndefined();
    expect(slots.allocated).toBe(2);
    expect(slots.activeSlots).toEqual([0, 1]);
  });

  it('reports nothing released on a repeat sync and forgets everything on clear', () => {
    const slots = new StableSlots(4);
    slots.sync([10, 11]);
    slots.sync([10, 11]);
    expect(slots.releasedSlots).toEqual([]);

    slots.clear();
    expect(slots.slotOf(10)).toBeUndefined();
    expect(slots.allocated).toBe(0);
    slots.sync([10]);
    expect(slots.slotOf(10)).toBe(0);
  });
});
