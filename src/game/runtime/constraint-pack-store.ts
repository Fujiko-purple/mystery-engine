import {
  createDefaultConstraintPack,
  normalizeConstraintPack,
  type SceneConstraintPack,
} from '../domain/constraint-pack'
import { listContentFiles, readContentFile, writeContentFile } from './content-client'
import { loadActiveConstraintPackId, notifyConstraintPackChanged } from './constraint-pack-settings'
import { getBrowserStorage, readRaw, writeRaw } from './browser-storage'

export const CONSTRAINT_PACK_KEY = 'mystery-scene-constraint-pack-v1'

export function loadConstraintPack(): SceneConstraintPack {
  const store = getBrowserStorage()
  if (!store) return createDefaultConstraintPack()
  const raw = readRaw(CONSTRAINT_PACK_KEY, store)
  if (!raw) return createDefaultConstraintPack()
  try {
    return normalizeConstraintPack(JSON.parse(raw) as unknown)
  } catch {
    return createDefaultConstraintPack()
  }
}

export function saveConstraintPack(pack: SceneConstraintPack): SceneConstraintPack {
  const normalized = normalizeConstraintPack(pack)
  const store = getBrowserStorage()
  if (store) writeRaw(CONSTRAINT_PACK_KEY, JSON.stringify(normalized), store)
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
