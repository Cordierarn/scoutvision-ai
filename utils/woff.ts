/**
 * Tessera - lecture d'un fichier WOFF 1.0 en mémoire
 *
 * Le moteur PDF (jsPDF) incorpore une police TrueType (sfnt) ; IBM ne publie IBM Plex qu'en WOFF et WOFF2. WOFF 1.0
 * est un conteneur : les tables de la police, compressées une à une (zlib). On rend ici le fichier sfnt d'origine,
 * table pour table, sans rien modifier de la police. Le fichier servi reste celui d'IBM, octet pour octet
 * (styles/fonts/pdf, voir brand/scripts/fonts.py).
 */

const WOFF_SIGNATURE = 0x774f4646;   // « wOFF »

/** Décompression zlib par le navigateur (ou Node 18+) : aucune dépendance */
export async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const canReadWoff = (): boolean => typeof DecompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function';

/** Fichier sfnt (TrueType) contenu dans un WOFF 1.0 ; lève si le fichier n'est pas un WOFF valide */
export async function woffToSfnt(woff: Uint8Array, unzip: (data: Uint8Array) => Promise<Uint8Array> = inflate): Promise<Uint8Array> {
  const view = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (woff.byteLength < 44 || view.getUint32(0) !== WOFF_SIGNATURE) throw new Error('Fichier WOFF attendu');
  const flavor = view.getUint32(4), count = view.getUint16(12);
  const tables = Array.from({ length: count }, (_, i) => {
    const o = 44 + i * 20;
    return { tag: view.getUint32(o), offset: view.getUint32(o + 4), compLength: view.getUint32(o + 8), origLength: view.getUint32(o + 12), checksum: view.getUint32(o + 16) };
  });
  // Tables alignées sur quatre octets, dans l'ordre du répertoire (trié par étiquette, comme l'exige sfnt)
  let size = 12 + 16 * count;
  const offsets = tables.map(t => { const o = size; size += (t.origLength + 3) & ~3; return o; });
  const out = new Uint8Array(size), w = new DataView(out.buffer);
  const pow = 2 ** Math.floor(Math.log2(count));
  w.setUint32(0, flavor); w.setUint16(4, count); w.setUint16(6, pow * 16); w.setUint16(8, Math.log2(pow)); w.setUint16(10, count * 16 - pow * 16);
  for (let i = 0; i < count; i++) {
    const t = tables[i], o = 12 + i * 16;
    if (t.offset + t.compLength > woff.byteLength) throw new Error('Fichier WOFF tronqué');
    w.setUint32(o, t.tag); w.setUint32(o + 4, t.checksum); w.setUint32(o + 8, offsets[i]); w.setUint32(o + 12, t.origLength);
    const raw = woff.subarray(t.offset, t.offset + t.compLength);
    const data = t.compLength < t.origLength ? await unzip(raw) : raw;
    if (data.byteLength !== t.origLength) throw new Error('Table WOFF de longueur inattendue');
    out.set(data, offsets[i]);
  }
  return out;
}

/** Chaîne binaire (un caractère par octet), le format des fichiers du système de fichiers virtuel de jsPDF */
export function binaryString(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
}
