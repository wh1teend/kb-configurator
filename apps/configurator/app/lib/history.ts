export class EditHistory<T> {
  private steps: T[] = []
  private cursor = 0

  constructor(private readonly limit = 200) {}

  get canUndo() { return this.cursor > 0 }
  get canRedo() { return this.cursor < this.steps.length }

  /** Entries on both sides of the cursor are still reachable by replay. */
  *reachableSteps(): IterableIterator<T> {
    yield* this.steps
  }

  record(step: T) {
    this.steps.splice(this.cursor, this.steps.length - this.cursor, step)
    if (this.steps.length > this.limit) this.steps.shift()
    this.cursor = this.steps.length
  }

  clear() {
    this.steps = []
    this.cursor = 0
  }

  // Only move the cursor after the caller has applied the step successfully.
  // The editor serializes its device writes before invoking this method.
  async replay(direction: 'undo' | 'redo', apply: (step: T) => Promise<void>): Promise<T | undefined> {
    const index = direction === 'undo' ? this.cursor - 1 : this.cursor
    if (index < 0 || index >= this.steps.length) return undefined
    const step = this.steps[index]!
    await apply(step)
    this.cursor = direction === 'undo' ? index : index + 1
    return step
  }
}
