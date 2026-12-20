/**
 * Runs `task` for every item with at most `limit` running at once, and waits for all of them. The
 * results keep the items' order. A rejected task rejects the whole call only after the others have
 * finished, so pass tasks that handle their own errors when every item must run.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index] as T, index)
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, worker)
  const settled = await Promise.allSettled(workers)
  const failed = settled.find((result) => result.status === 'rejected')
  if (failed) {
    throw failed.reason
  }
  return results
}
