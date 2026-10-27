/** Opaque application keys stay stable across storage adapters and never contain user filenames. */
export const STORAGE_EXTENSIONS = ['pdf', 'step', 'stp', 'dxf', 'xlsx', 'xls', 'png', 'jpg', 'jpeg', 'json'] as const
export type StorageExtension = typeof STORAGE_EXTENSIONS[number]

/** Call after business validation; only a normalized allowlisted suffix enters the storage key. */
export function storageExtension(filename: string): StorageExtension {
  const suffix = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()
  if (!filename.includes('.') || !STORAGE_EXTENSIONS.includes(suffix as StorageExtension)) throw new Error('Invalid private file extension.')
  return suffix as StorageExtension
}

export interface PrivateFileStorage {
  readonly provider: string
  put(key: string, data: Buffer): Promise<void>
  get(key: string): Promise<Buffer>
  /** Deletes an object; one that is already gone is not an error. */
  remove(key: string): Promise<void>
  check(): Promise<void>
}

export function assertStorageKey(key: string): void {
  // Extensionless keys are retained only for reading existing records.
  if (!/^(imports|attachments)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.(pdf|step|stp|dxf|xlsx|xls|png|jpg|jpeg|json))?$/.test(key)) throw new Error('Invalid private file key.')
}
