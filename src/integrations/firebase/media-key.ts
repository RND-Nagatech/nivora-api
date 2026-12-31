// Lokasi object di bucket Firebase Storage:
//   <FIREBASE_STORAGE_PREFIX>/<kind>/<workspaceId>/<filename>
// Default prefix adalah 'nivora'. Driver lokal (backend/uploads/) sudah
// memisahkan folder per kind dan tidak memakai prefix ini.
export type MediaKind = 'products' | 'stores' | 'workspaces';

const defaultStoragePrefix = 'nivora';
const prefixPattern = /^[A-Za-z0-9_-]{1,64}$/;

export function mediaPrefix(): string {
  const raw = process.env.FIREBASE_STORAGE_PREFIX?.trim() ?? '';
  if (raw && !prefixPattern.test(raw))
    throw new Error(
      'FIREBASE_STORAGE_PREFIX tidak valid; gunakan huruf/angka/garis (-_) maksimal 64 karakter.',
    );
  return raw || defaultStoragePrefix;
}

export function mediaKey(
  kind: MediaKind,
  workspaceId: string,
  filename: string,
): string {
  return `${mediaPrefix()}/${kind}/${workspaceId}/${filename}`;
}
