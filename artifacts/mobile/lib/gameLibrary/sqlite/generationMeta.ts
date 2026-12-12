/**
 * Generation control plane lives at generation = 0 (no game rows).
 * Data generations are >= 1.
 */
export const LIBRARY_CONTROL_GENERATION = 0;

export const META_ACTIVE_GENERATION = 'active_generation';
export const META_PREPARING_GENERATION = 'preparing_generation';
export const META_VALIDATED_GENERATION = 'validated_generation';

export type GenerationRole =
  | 'active'
  | 'preparing'
  | 'validated_unpublished'
  | 'historical';
