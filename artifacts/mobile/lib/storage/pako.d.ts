declare module 'pako' {
  const pako: {
    deflate(text: string | Uint8Array): Uint8Array;
    inflate(
      data: Uint8Array,
      options?: { to?: 'string'; windowBits?: number },
    ): string | Uint8Array;
    gzip(data: string | Uint8Array): Uint8Array;
    ungzip(
      data: Uint8Array,
      options?: { to?: 'string' },
    ): string | Uint8Array;
    Inflate: new (options?: {
      to?: 'string';
      chunkSize?: number;
      windowBits?: number;
    }) => {
      onData: ((chunk: string | Uint8Array) => void) | null;
      push(data: Uint8Array, end: boolean): boolean;
      err: number;
      msg: string;
      result: string | Uint8Array;
    };
  };
  export default pako;
}
