/**
 * Stable entity id → pool slot for pooled world renderers (#139).
 *
 * Orb/pickup pools compact their survivors to the front when one is collected, so a list index is
 * not an identity: keying a slot by index rewrites the survivor's sprite frame, tint and halo on
 * every collection. This allocator hands an id one slot and keeps it for as long as the id is
 * present, returning freed slots to a free list for the pool to reuse.
 */
export class StableSlots {
  private readonly capacity: number;
  private readonly slotById = new Map<number, number>();
  private readonly freeSlots: number[] = [];
  /** Slots in use by the last `sync`, in the order the ids were given. */
  private readonly activeSlotIndexes: number[] = [];
  /** Slots released by the last `sync` — the views hide exactly these nodes. */
  private readonly releasedSlotIndexes: number[] = [];
  private nextNewSlot = 0;

  constructor(capacity: number) {
    this.capacity = Math.max(0, Math.floor(capacity));
  }

  /**
   * Keep a slot for every id, release the slots of ids that are gone, and remember both results
   * for `slotOf` / `activeSlots` / `released`. Ids past `capacity` are skipped, never allocated.
   */
  sync(ids: readonly number[]): void {
    this.releasedSlotIndexes.length = 0;
    this.activeSlotIndexes.length = 0;

    // Release first, so a slot freed this sync can be reused by a new id in the same sync.
    for (const [id, slot] of this.slotById) {
      if (ids.indexOf(id) >= 0) continue;
      this.slotById.delete(id);
      this.freeSlots.push(slot);
      this.releasedSlotIndexes.push(slot);
    }

    for (const id of ids) {
      let slot = this.slotById.get(id);
      if (slot === undefined) {
        const free = this.freeSlots.pop();
        if (free === undefined) {
          if (this.nextNewSlot >= this.capacity) continue;
          slot = this.nextNewSlot;
          this.nextNewSlot += 1;
        } else {
          slot = free;
        }
        this.slotById.set(id, slot);
      }
      this.activeSlotIndexes.push(slot);
    }
  }

  /** Slot owned by `id`, or `undefined` when the id is not active (or over capacity). */
  slotOf(id: number): number | undefined {
    return this.slotById.get(id);
  }

  /** Slots active after the last `sync`, in the given order (duplicates included). */
  get activeSlots(): readonly number[] {
    return this.activeSlotIndexes;
  }

  /** Slots freed by the last `sync` (the views hide these nodes). */
  get releasedSlots(): readonly number[] {
    return this.releasedSlotIndexes;
  }

  /** Slots handed out so far — the pool size that covers every id seen. */
  get allocated(): number {
    return this.nextNewSlot;
  }

  clear(): void {
    this.slotById.clear();
    this.freeSlots.length = 0;
    this.activeSlotIndexes.length = 0;
    this.releasedSlotIndexes.length = 0;
    this.nextNewSlot = 0;
  }
}
