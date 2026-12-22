/**
 * AsyncLocalStorage stand-in for Metro.
 * Node tests use the runtime implementation. This shim keeps one store for the
 * active owner operation when the native hook is unavailable.
 */
type Store = unknown;

export class AsyncLocalStorage<T> {
  private current: T | undefined;

  getStore(): T | undefined {
    return this.current;
  }

  run<R>(store: T, fn: () => R): R {
    const previous = this.current;
    this.current = store;
    try {
      const result = fn();
      if (result && typeof (result as { then?: unknown }).then === 'function') {
        return Promise.resolve(result).then(
          (value) => {
            this.current = previous;
            return value;
          },
          (error) => {
            this.current = previous;
            throw error;
          },
        ) as R;
      }
      this.current = previous;
      return result;
    } catch (error) {
      this.current = previous;
      throw error;
    }
  }
}

export type { Store };
