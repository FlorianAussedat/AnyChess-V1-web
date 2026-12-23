import { register } from 'node:module';

register('./load-metro-sqlite.mjs', {
  parentURL: import.meta.url,
});
