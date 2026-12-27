// Photo files use Chromium's decoder (including EXIF orientation) and lossy WebP encoder.
// The host keeps the original when decoding fails, the result is not smaller, or 15s expires.
export async function webPhoto(dataUrl: string, name: string): Promise<string | undefined> {
  if (/\.hei[cf]$/i.test(name) || /^data:image\/hei[cf][;,]/i.test(dataUrl)) return;
  let bitmap: ImageBitmap | undefined;
  try {
    const comma = dataUrl.indexOf(',');
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? '';
    bitmap = await createImageBitmap(new Blob([bytes], { type }), { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.8));
    if (!blob || blob.type !== 'image/webp' || !blob.size || blob.size >= bytes.length) return;
    return await new Promise<string | undefined>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result.split(',')[1] : undefined);
      reader.onerror = reader.onabort = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  } finally {
    bitmap?.close();
  }
}
