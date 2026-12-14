/** Known SHA-256 UTF-8 vectors (identical across Node / web / Hermes+expo-crypto). */
export const SHA256_VECTORS: ReadonlyArray<{
  label: string;
  text: string;
  hex: string;
  utf8Bytes: number;
}> = [
  {
    label: 'empty',
    text: '',
    hex: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    utf8Bytes: 0,
  },
  {
    label: 'ascii',
    text: 'abc',
    hex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    utf8Bytes: 3,
  },
  {
    label: 'accents',
    text: 'été café',
    hex: '3606cea25eec06d6c1fe29157dc44722a9a652184067c1dae5896b5d32ea9701',
    utf8Bytes: 11,
  },
  {
    label: 'emoji',
    text: '♟️♕',
    hex: 'b7ebfd8b7535ea1adb24586dfeaa127035d422a1ea408e5fc4e11c2277439fc0',
    utf8Bytes: 9,
  },
  {
    label: 'unicode',
    text: '日本語チェス',
    hex: '591c27cacb5918929e71eea43ad93796f402431104432ae3008b5d8d20ee6663',
    utf8Bytes: 18,
  },
  {
    label: 'large_4k',
    text: 'x'.repeat(4096),
    hex: 'a2e659dacb4691e887ac0139f8893d04764ee197d70fb73d3190d56113d18e3e',
    utf8Bytes: 4096,
  },
];
