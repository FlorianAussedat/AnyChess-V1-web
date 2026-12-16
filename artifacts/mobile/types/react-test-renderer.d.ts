declare module 'react-test-renderer' {
  import type { ReactElement } from 'react';

  export type ReactTestInstance = {
    type: unknown;
    props: Record<string, any>;
    parent: ReactTestInstance | null;
    children: Array<ReactTestInstance | string>;
    findAll(predicate: (node: ReactTestInstance) => boolean): ReactTestInstance[];
    findByProps(props: Record<string, unknown>): ReactTestInstance;
    findAllByProps(props: Record<string, unknown>): ReactTestInstance[];
    findByType(type: unknown): ReactTestInstance;
  };

  export type ReactTestRenderer = {
    root: ReactTestInstance;
    update(element: ReactElement): void;
    unmount(): void;
    toJSON(): unknown;
  };

  export function create(element: ReactElement): ReactTestRenderer;
  export function act(callback: () => void | Promise<void>): Promise<void>;

  const TestRenderer: {
    create: typeof create;
    act: typeof act;
  };
  export default TestRenderer;
}

declare namespace TestRenderer {
  type ReactTestRenderer = import('react-test-renderer').ReactTestRenderer;
  type ReactTestInstance = import('react-test-renderer').ReactTestInstance;
}
