export interface PreparedEvidenceImage {
  /** data:image/jpeg;base64,... 只用于本地预览，不发给服务器。 */
  readonly dataUrl: string;
  readonly mime: 'image/jpeg';
  /** 压缩后的 JPEG 原始字节，走二进制上传。 */
  readonly bytes: ArrayBuffer;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
  readonly originalName: string;
}

export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;
const TARGET_MAX_EDGE = 1600;
const TARGET_MAX_BYTES = 1_900_000;

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('截图压缩失败，请换一张 PNG / JPG 截图再试。'));
      },
      'image/jpeg',
      quality,
    );
  });
}

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Safari 对部分 HEIC 或选项不支持，退到 <img> 解码。
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('这张图片浏览器打不开。请换成相册里的 PNG / JPG 截图再试。'));
      element.src = objectUrl;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

/**
 * 截图在浏览器本地缩放、铺白底并压成 JPEG，去掉 EXIF 等元数据。
 * 上限 1600px（长边）足够看清屏幕使用时间柱状图，同时把单张压到约 150–600KB。
 */
export async function prepareEvidenceImage(file: File): Promise<PreparedEvidenceImage> {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    throw new Error('请选择一张屏幕使用时间截图（PNG、JPG、WebP 或 HEIC）。');
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('这张截图太大了（超过 20MB）。请重新截一张，或在相册里压缩后再选。');
  }
  if (file.size === 0) {
    throw new Error('这张图片是空的，请重新选择。');
  }

  const decoded = await decodeImage(file);
  try {
    if (!decoded.width || !decoded.height) {
      throw new Error('读不到这张截图的尺寸，请重新截一张再试。');
    }
    const scale = Math.min(1, TARGET_MAX_EDGE / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('这个浏览器无法处理截图，请更新系统或换一个浏览器再试。');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(decoded.source, 0, 0, width, height);

    let quality = 0.84;
    let blob = await toBlob(canvas, quality);
    while (blob.size > TARGET_MAX_BYTES && quality > 0.55) {
      quality -= 0.1;
      blob = await toBlob(canvas, quality);
    }
    if (blob.size > 2_700_000) {
      throw new Error('截图压缩后仍然太大，请换一张更小的截图。');
    }
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const bytes = await blob.arrayBuffer();
    return {
      dataUrl,
      mime: 'image/jpeg',
      bytes,
      byteLength: blob.size,
      width,
      height,
      originalName: file.name,
    };
  } finally {
    decoded.cleanup();
  }
}
