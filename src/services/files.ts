import type { FileItem } from './api/types.js';
import { verifyFileContent } from '../utils/validate.js';
import { extensionForMime, formatForExtension, isSupportedMime, kindForMime } from './formats.js';
import { clientConfig } from '../utils/config.js';

export const MAX_FILES = clientConfig.maxFiles;

/** Resolve MIME using the browser value first, then the file extension. */
export function resolveMimeType(file: File): string {
  if (file.type && isSupportedMime(file.type)) return file.type.toLowerCase();
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return formatForExtension(extension)?.mime ?? file.type ?? '';
}

export function validateFile(file: File): string | null {
  const mime = resolveMimeType(file);
  if (!isSupportedMime(mime)) {
    return `“${file.name}” is not a supported file type. Choose an image, PDF, Word, or PowerPoint file.`;
  }
  if (file.size === 0) {
    return `“${file.name}” is empty. Choose another file.`;
  }
  if (file.size > clientConfig.maxFileBytes) {
    return `“${file.name}” is larger than the 100 MiB limit. Choose a smaller file.`;
  }
  return null;
}

/** True for document formats, which bypass browser preview and rotation. */
export function isDocument(item: FileItem): boolean {
  return kindForMime(item.mimeType) === 'document';
}

/** True when the browser can render this input as a thumbnail. */
export function canPreview(mimeType: string): boolean {
  return kindForMime(mimeType) === 'image';
}

/** Read the leading bytes and verify content matches the declared MIME type. */
export async function validateFileContent(file: File, mimeType: string): Promise<void> {
  const bytes = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  verifyFileContent(bytes, mimeType, file.name, file.size);
}

interface ImageCache {
  decoded?: HTMLImageElement;
  prepared?: { rotation: number; upload: PreparedUpload };
}

const imageCaches = new WeakMap<FileItem, ImageCache>();

function imageCache(item: FileItem): ImageCache {
  let cache = imageCaches.get(item);
  if (!cache) {
    cache = {};
    imageCaches.set(item, cache);
  }
  return cache;
}

/** Decode and cache an image for canvas rotation. */
function loadDecodedImage(item: FileItem, cache: ImageCache): Promise<HTMLImageElement> {
  if (cache.decoded) return Promise.resolve(cache.decoded);

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(item.blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      cache.decoded = image;
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not open “${item.name}”. The file may be damaged.`));
    };
    image.src = url;
  });
}

export function forgetImage(item: FileItem): void {
  // In-flight work still has its old cache object, but cannot reattach it.
  imageCaches.delete(item);
}

export type PreparedUpload = {
  blob: Blob;
  filename: string;
};

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else
        reject(new Error('Could not rotate this image. Try a smaller image or another browser.'));
    }, 'image/png');
  });
}

/**
 * Prepare a file for upload without copying documents through base64 or
 * re-encoding images that need no rotation. Documents and unrotated images
 * keep their original Blob; only rotated images are redrawn as PNG.
 *
 * Cached per item and rotation so retries do not repeat the work.
 */
export async function prepareUpload(item: FileItem): Promise<PreparedUpload> {
  const rotation = item.rotation;
  const cache = imageCache(item);
  if (cache.prepared?.rotation === rotation) return cache.prepared.upload;

  let upload: PreparedUpload;
  if (isDocument(item) || rotation % 360 === 0) {
    upload = { blob: item.blob, filename: item.name };
  } else {
    const image = await loadDecodedImage(item, cache);
    const rotated = rotation % 180 !== 0;
    const width = rotated ? image.naturalHeight : image.naturalWidth;
    const height = rotated ? image.naturalWidth : image.naturalHeight;
    if (!width || !height)
      throw new Error(`Could not open “${item.name}”. The file may be damaged.`);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot rotate images. Try another browser.');

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.translate(width / 2, height / 2);
    context.rotate((rotation * Math.PI) / 180);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);

    const stem = item.name.replace(/\.[^.]+$/, '') || 'ocr-output';
    upload = {
      blob: await canvasToBlob(canvas),
      filename: `${stem}.${extensionForMime('image/png')}`,
    };
  }

  if (item.rotation === rotation) cache.prepared = { rotation, upload };
  return upload;
}

export function createItemId(): string {
  return `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
