// Checks uploads before they're kept: size, type and a safe file name.
export const MAX_BYTES = 25 * 1024 * 1024;
export const ALLOWED = ['pdf', 'png', 'jpg', 'jpeg', 'heic', 'heif', 'gif', 'webp', 'tif', 'tiff', 'csv', 'xls', 'xlsx', 'ods', 'doc', 'docx', 'odt', 'txt', 'ofx', 'qbo', 'qfx', 'qif', 'zip'];

/** A file name that's safe to keep and show: no paths, no control characters, a sensible length. */
export function safeName(raw) {
  let name = String(raw ?? '').normalize('NFC').replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^\.+/, '').trim();
  if (!name) name = 'file';
  if (name.length > 120) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot) : '';
    name = name.slice(0, 120 - ext.length) + ext;
  }
  return name;
}

export function extensionOf(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** Throws a friendly message when a file can't be accepted. */
export function checkUpload(name, size) {
  const ext = extensionOf(name);
  if (!ALLOWED.includes(ext)) throw new Error(`"${name}" can't be uploaded. Send PDFs, photos, spreadsheets, Word files, bank export files (OFX, QBO, QFX) or a zip.`);
  if (!size) throw new Error(`"${name}" is empty.`);
  if (size > MAX_BYTES) throw new Error(`"${name}" is ${(size / 1048576).toFixed(1)} MB. Files can be up to ${MAX_BYTES / 1048576} MB; split it or send a zip.`);
}

/** The first bytes of files that can run in a browser are never accepted, whatever they're called. */
export function looksDangerous(buf) {
  const head = buf.subarray(0, 512).toString('latin1').trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<script') || head.startsWith('<svg') || head.startsWith('mz');
}
