import {
  createDefaultConstraintPack,
  normalizeConstraintPack,
  type SceneConstraintPack,
} from '../domain/constraint-pack'
import { listContentFiles, readContentFile, writeContentFile } from './content-client'
import { loadActiveConstraintPackId, notifyConstraintPackChanged } from './constraint-pack-settings'

export const CONSTRAINT_PACK_KEY = 'mystery-scene-constraint-pack-v1'

function storage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

export function loadConstraintPack(): SceneConstraintPack {
  const store = storage()
  if (!store) return createDefaultConstraintPack()
  try {
    const raw = store.getItem(CONSTRAINT_PACK_KEY)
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
    try { store.setItem(CONSTRAINT_PACK_KEY, JSON.stringify(normalized)) } catch { /* 存储不可用时静默 */ }
  }
  return normalized
}

export function importConstraintPack(raw: unknown): SceneConstraintPack {
  const pack = normalizeConstraintPack(raw)
  return saveConstraintPack(pack)
}

/** 从 content/constraint-packs 读取默认包；离线时回退 localStorage/内置。 */
export async function loadConstraintPackFromContent(packId?: string): Promise<SceneConstraintPack> {
  try {
    const files = await listContentFiles('constraint-packs')
    const wanted = packId ?? loadActiveConstraintPackId()
    const preferred = files.find((file) => file.id === wanted) ?? files.find((file) => file.id === 'default') ?? files[0]
    if (!preferred) return loadConstraintPack()
    const raw = await readContentFile('constraint-packs', preferred.id)
    if (!raw) return loadConstraintPack()
    return saveConstraintPack({ ...normalizeConstraintPack(JSON.parse(raw) as unknown), enabled: true })
  } catch {
    return loadConstraintPack()
  }
}

/** 把当前包写回 content/constraint-packs/default.json，供玩家直接编辑文件。 */
export async function saveConstraintPackToContent(pack: SceneConstraintPack, id = 'default'): Promise<boolean> {
  const normalized = saveConstraintPack(pack)
  const saved = await writeContentFile('constraint-packs', id, JSON.stringify(normalized, null, 2) + '\n')
  if (saved) notifyConstraintPackChanged()
  return saved
}
