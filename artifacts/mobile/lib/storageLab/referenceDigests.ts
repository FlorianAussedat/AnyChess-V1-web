// Synthetic fixtures only. Frozen with the engine at 3dabef8814a8af1e18f0409b27d60ad469de9651.
const vc12: Partial<Record<number, { source: string; target: string }>> = {
  '100': {
    source: '2946ca984f0ca2bd9abfc143c0f6d52b5b43e1c0c5bb1cf2f1abd29690fc3813',
    target: 'd1acb6cbca1c0f55c14b99617947f1adbc323711799fea6902ba889b37f7f18b',
  },
  '1000': {
    source: 'dba5023f720870d1401b04ba39d14b9b61a14ba0d4de37022553c352ffa5b553',
    target: '594c64c63731540c2bd0a2ceefb00a5c713f1b5c546744231d6afd272b881627',
  },
  '5000': {
    source: 'ce324f7b6aba80da4dfd0abd362d492045afdd28a8ed1fc8392207be52438686',
    target: '001947a0b956c088ed127818c9ee2dd7d1cab3d0ecb91f29517b27ef4cf495c5',
  },
  '10000': {
    source: 'a10df7fa367aae9a4133a8a8e9bb5f714969fdcf892698abed97cf46de13d406',
    target: 'd91c3562b1b34b37e12aec3adb4a5965a6954077c4c962f5986d16fed06744b7',
  },
};

export function assertLabReference(size: number, source: string, target: string) {
  const expected = vc12[size];
  if (expected && (expected.source !== source || expected.target !== target)) {
    throw Error('vc12_fixture_digest_mismatch');
  }
}
