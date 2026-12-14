export type Listener<T> = (payload: T) => void

/** Minimal typed event emitter. `'*'` listeners receive every event. */
export class Emitter<T> {
  private listeners = new Map<string, Set<Listener<T>>>()

  on(event: string, cb: Listener<T>): () => void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(cb)
    return () => this.off(event, cb)
  }

  off(event: string, cb: Listener<T>): void {
    this.listeners.get(event)?.delete(cb)
  }

  emit(event: string, payload: T): void {
    for (const cb of [...(this.listeners.get(event) ?? [])]) cb(payload)
    for (const cb of [...(this.listeners.get('*') ?? [])]) cb(payload)
  }

  clear(): void {
    this.listeners.clear()
  }
}
