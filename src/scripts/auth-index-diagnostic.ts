export type AuthIndexStage =
  'connect' | 'createCollection' | 'listIndexes' | 'createIndex';

export function authIndexFailure(
  stage: AuthIndexStage,
  collection: string | undefined,
  index: string | undefined,
  error: unknown,
): string {
  const detail = error && typeof error === 'object' ? error : {};
  const name = 'name' in detail ? detail.name : undefined;
  const code = 'code' in detail ? detail.code : undefined;
  const codeName = 'codeName' in detail ? detail.codeName : undefined;
  const safeName =
    typeof name === 'string' && /^[A-Za-z]{1,64}$/.test(name)
      ? name
      : 'UnknownError';
  const safeCode =
    typeof code === 'number' && Number.isSafeInteger(code)
      ? String(code)
      : typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code)
        ? code
        : undefined;
  const safeCodeName =
    typeof codeName === 'string' && /^[A-Za-z]{1,64}$/.test(codeName)
      ? codeName
      : undefined;
  const location = [stage, collection, index].filter(Boolean).join('/');
  const metadata = [safeName, safeCode, safeCodeName]
    .filter(Boolean)
    .join(', ');
  const hint =
    code === 11000
      ? 'Ada nilai duplikat untuk index unik tersebut; periksa data tanpa menghapusnya otomatis.'
      : code === 85 || code === 86
        ? 'Ada definisi index yang bertentangan; audit index yang sudah ada.'
        : code === 13
          ? 'Akun MongoDB tidak memiliki izin untuk operasi tersebut.'
          : stage === 'connect'
            ? 'Periksa koneksi MongoDB dan MONGODB_URI.'
            : 'Periksa koneksi, izin, atau definisi index pada tahap ini.';
  return `Setup index auth gagal pada ${location} (${metadata}). ${hint} Tidak ada data atau index yang dihapus.`;
}
