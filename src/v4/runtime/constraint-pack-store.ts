import {
  createDefaultConstraintPack,
  normalizeConstraintPack,
  type SceneConstraintPack,
} from '../domain/constraint-pack'

export const V4_CONSTRAINT_PACK_KEY = 'mystery-v4-scene-constraint-pack-v1'

function storage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

export function loadConstraintPack(): SceneConstraintPack {
  const store = storage()
  if (!store) return createDefaultConstraintPack()
  try {
    const raw = store.getItem(V4_CONSTRAINT_PACK_KEY)
    if (!raw) return createDefaultConstraintPack()
    return normalizeConstraintPack(JSON.parse(raw) as unknown)
  } catch {
    return createDefaultConstraintPack()
  }
}

export function saveConstraintPack(pack: SceneConstraintPack): SceneConstraintPack {
  const normalized = normalizeConstraintPack(pack)
  const store = storage()
  if (store) {
    try { store.setItem(V4_CONSTRAINT_PACK_KEY, JSON.stringify(normalized)) } catch { /* 存储不可用时静默 */ }
  }
  return normalized
}

export function importConstraintPack(raw: unknown): SceneConstraintPack {
  const pack = normalizeConstraintPack(raw)
  return saveConstraintPack(pack)
}
