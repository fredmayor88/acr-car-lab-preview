// A cooked UE 5.5 package as IoStore stores it ("zen"): the name map and the export map.
// Ported from acr-setup-engineer's tools/car-catalog/zen.py and acrpkg.py.

const EXPORT_ENTRY = 72;

export function parsePackage(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = o => dv.getUint32(o, true);
  const i32 = o => dv.getInt32(o, true);
  const headerSize = u32(4);
  // bHasVersioning, HeaderSize, Name (8), PackageFlags, CookedHeaderSize, then seven offsets:
  // ImportedPublicExportHashes, ImportMap, ExportMap, ExportBundleEntries, ...
  const exportMapOff = i32(32), exportBundleEntriesOff = i32(36);
  // UE 5.5 added CellImportMapOffset / CellExportMapOffset: the name map starts at 60, not 52.
  let o = 60;
  const num = u32(o);
  o += 8;
  const names = [];
  if (num) {
    o += 8 + 8 * num; // hash version, then one hash per name
    const hdrs = [];
    for (let i = 0; i < num; i++, o += 2) {
      const hi = u8[o], lo = u8[o + 1]; // big-endian: bit 15 = UTF-16, low 15 bits = length
      hdrs.push([(hi & 0x80) !== 0, ((hi & 0x7f) << 8) | lo]);
    }
    for (const [wide, len] of hdrs) {
      if (wide) {
        names.push(new TextDecoder('utf-16le').decode(u8.subarray(o, o + 2 * len)));
        o += 2 * len;
      } else {
        names.push(new TextDecoder('utf-8').decode(u8.subarray(o, o + len)));
        o += len;
      }
    }
  }
  const exports = [];
  for (let e = exportMapOff; e + EXPORT_ENTRY <= exportBundleEntriesOff; e += EXPORT_ENTRY) {
    const offset = Number(dv.getBigUint64(e, true));
    const size = Number(dv.getBigUint64(e + 8, true));
    exports.push({ offset: headerSize + offset, size, name: names[u32(e + 16)] });
  }
  return { u8, dv, names, exports };
}
