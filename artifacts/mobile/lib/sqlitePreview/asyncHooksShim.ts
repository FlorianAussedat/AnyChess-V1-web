/**
 * Metro no longer selects the owner through an asynchronous global store.
 * Owner context is passed explicitly with the session captured by the operation.
 * Importing this module fails closed so a leftover async hook cannot restore
 * the previous global current-store behaviour.
 */
export class AsyncLocalStorage<T> {
  getStore(): T | undefined {
    throw new Error('sqlitepreview_async_context_forbidden');
  }

  run<R>(_store: T, _fn: () => R): R {
    throw new Error('sqlitepreview_async_context_forbidden');
  }
}
