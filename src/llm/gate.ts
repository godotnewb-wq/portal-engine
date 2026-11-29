/**
 * A limit on requests to one address at once (`maxConcurrent`), shared by every profile that sends there. Requests
 * over the limit wait in the order they came, and each one done lets the next go. One cancelled while it waits leaves
 * the line and fails with its signal's reason.
 */
class Gate {
  private active = 0
  private readonly queue: { go: () => void; signal?: AbortSignal; abandon: () => void }[] = []

  async enter(limit: number, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    if (this.active < limit) {
      this.active++
      return
    }
    await new Promise<void>((resolve, reject) => {
      const place = {
        go: () => {
          signal?.removeEventListener('abort', place.abandon)
          resolve()
        },
        abandon: () => {
          this.queue.splice(this.queue.indexOf(place), 1)
          reject(signal!.reason)
        },
        ...(signal && { signal })
      }
      this.queue.push(place)
      signal?.addEventListener('abort', place.abandon, { once: true })
    })
  }

  /** A request is done: the next in line goes in its place, or there is one fewer going. */
  leave(): void {
    const next = this.queue.shift()
    if (next) next.go()
    else this.active--
  }
}

const gates = new Map<string, Gate>()

/** Runs `request` within the address's limit; with no limit, at once. */
export async function throughGate<T>(
  address: string,
  limit: number | undefined,
  signal: AbortSignal | undefined,
  request: () => Promise<T>
): Promise<T> {
  if (limit === undefined) return request()
  let gate = gates.get(address)
  if (!gate) gates.set(address, (gate = new Gate()))
  await gate.enter(limit, signal)
  try {
    return await request()
  } finally {
    gate.leave()
  }
}
