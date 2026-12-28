// What several jobs may not do at once.

const last = new Map<string, Promise<void>>();

/**
 * Do one thing after the other of those with the same `name`, in the order in which they are asked for.
 * If there is something to wait for, `wait` is given it, and has to wait for it.
 */
export async function inTurn<T>(name: string, work: () => Promise<T>, wait = (before: Promise<void>) => before): Promise<T> {
  const before = last.get(name);
  const { promise, resolve } = Promise.withResolvers<void>();
  last.set(name, promise);
  try {
    if (before) await wait(before);
    return await work();
  } finally {
    if (last.get(name) === promise) last.delete(name);
    resolve();
  }
}
