import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../utils/errors.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB strict upload limit
const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_UPLOADS_BASE_DIR = resolve(__dirname, '../../uploads');

export function getProductUploadsDir(): string {
  // Vercel serverless filesystems are read-only outside `/tmp`.
  const base = process.env.SSOMA_UPLOAD_DIR?.trim()
    ? resolve(process.env.SSOMA_UPLOAD_DIR.trim())
    : process.env.VERCEL
      ? join(tmpdir(), 'ssoma-uploads')
      : DEFAULT_UPLOADS_BASE_DIR;
  const productsDir = join(base, 'products');
  if (!existsSync(productsDir)) {
    mkdirSync(productsDir, { recursive: true });
  }
  return productsDir;
}

export function detectImageTypeFromMagicBytes(
  buf: Buffer,
): { ext: 'png' | 'jpg' | 'webp'; mimeType: string } | null {
  if (buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }

  return null;
}

export function saveUploadedProductImage(input: {
  dataUrl: string;
  filename?: string;
}): {
  filename: string;
  urlPath: string;
  mimeType: string;
  sizeBytes: number;
} {
  const raw = input.dataUrl.trim();
  const dataUriMatch = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  const base64Payload = dataUriMatch ? dataUriMatch[2]! : raw;

  if (!/^[A-Za-z0-9+/=]+$/.test(base64Payload)) {
    throw AppError.badRequest(
      'Invalid image payload. Upload a PNG, JPEG, or WEBP image file.',
      'INVALID_IMAGE_UPLOAD',
    );
  }

  const buffer = Buffer.from(base64Payload, 'base64');
  if (buffer.length === 0) {
    throw AppError.badRequest('Uploaded image is empty.', 'INVALID_IMAGE_UPLOAD');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw AppError.badRequest(
      'Image exceeds the 2 MB maximum upload limit.',
      'IMAGE_TOO_LARGE',
    );
  }

  const detected = detectImageTypeFromMagicBytes(buffer);
  if (!detected) {
    throw AppError.badRequest(
      'Unsupported file format. Only verified PNG, JPEG, and WEBP images are allowed.',
      'UNSUPPORTED_IMAGE_FORMAT',
    );
  }

  const dir = getProductUploadsDir();
  const safeName = `prod-${Date.now().toString(36)}-${randomBytes(8).toString('hex')}.${detected.ext}`;
  const destPath = resolve(dir, safeName);
  if (!destPath.startsWith(resolve(dir))) {
    throw AppError.badRequest('Invalid destination path');
  }

  writeFileSync(destPath, buffer);

  return {
    filename: safeName,
    urlPath: `/uploads/products/${safeName}`,
    mimeType: detected.mimeType,
    sizeBytes: buffer.length,
  };
}

export function readUploadedProductImage(rawFilename: string): {
  buffer: Buffer;
  mimeType: string;
  filename: string;
} {
  const safeName = basename(rawFilename.trim());
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/i.test(safeName)) {
    throw AppError.notFound('Image not found');
  }
  const dir = getProductUploadsDir();
  const filePath = resolve(dir, safeName);
  if (!filePath.startsWith(resolve(dir)) || !existsSync(filePath)) {
    throw AppError.notFound('Image not found');
  }

  const buffer = readFileSync(filePath);
  const ext = safeName.split('.').pop()?.toLowerCase();
  const mimeType =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

  return { buffer, mimeType, filename: safeName };
}

/**
 * Checks whether a cached supplier asset (`prefixWithoutExt.{webp,png,jpg}`) already exists
 * in the validated uploads directory and returns its public `/uploads/products/...` path.
 */
export function findCachedSupplierAssetUrl(safeStem: string): string | null {
  const cleanStem = basename(safeStem.trim()).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanStem) return null;
  const dir = getProductUploadsDir();
  for (const ext of ['webp', 'png', 'jpg'] as const) {
    const filename = `${cleanStem}.${ext}`;
    const candidatePath = resolve(dir, filename);
    if (candidatePath.startsWith(resolve(dir)) && existsSync(candidatePath)) {
      return `/uploads/products/${filename}`;
    }
  }
  return null;
}

/**
 * Saves validated supplier media bytes deterministically under `/uploads/products/<safeStem>.<ext>`
 * after strictly verifying PNG, JPEG, or WEBP magic bytes and file size bounds.
 */
export function saveSupplierAssetImage(
  safeStem: string,
  buffer: Buffer,
): { urlPath: string; filename: string; mimeType: string } | null {
  const cleanStem = basename(safeStem.trim()).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanStem || buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    return null;
  }
  const detected = detectImageTypeFromMagicBytes(buffer);
  if (!detected) return null;

  const dir = getProductUploadsDir();
  const filename = `${cleanStem}.${detected.ext}`;
  const destPath = resolve(dir, filename);
  if (!destPath.startsWith(resolve(dir))) return null;

  writeFileSync(destPath, buffer);
  return {
    filename,
    urlPath: `/uploads/products/${filename}`,
    mimeType: detected.mimeType,
  };
}
