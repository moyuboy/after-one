'use strict';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const WEBP_ALLOWED_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP', 'EXIF', 'XMP ']);

/** 解析 WebP（扩展或简单格式）的真实 RIFF chunk 边界，并校验图像/扩展块的关键头部。 */
function parseWebp(buffer) {
  if (buffer.length < 20) return false; // 12 字节 RIFF 头 + 8 字节 chunk 头 + 至少 1 字节数据
  if (buffer.readUInt32LE(4) + 8 !== buffer.length) return false;

  const chunks = [];
  let pos = 12;
  while (pos < buffer.length) {
    if (pos + 8 > buffer.length) return false; // chunk 头被截断
    const fourcc = buffer.subarray(pos, pos + 4).toString('ascii');
    const size = buffer.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    const paddedEnd = dataEnd + (size & 1);
    // 未知块、数据越界、缺少偶数对齐填充字节或尾部多余字节都拒绝。
    if (!WEBP_ALLOWED_CHUNKS.has(fourcc)) return false;
    if (dataEnd > buffer.length || paddedEnd > buffer.length) return false;
    chunks.push({ fourcc, data: buffer.subarray(dataStart, dataEnd) });
    pos = paddedEnd;
  }
  if (pos !== buffer.length || chunks.length === 0) return false;

  let images = 0;
  let extended = 0;
  for (const chunk of chunks) {
    if (chunk.fourcc === 'VP8X') {
      extended += 1;
      const data = chunk.data;
      if (data.length !== 10) return false;
      if ((data[0] & 0xc1) !== 0) return false; // flags 两端共 3 位保留，必须为 0
      if (data[1] !== 0 || data[2] !== 0 || data[3] !== 0) return false; // 3 字节保留区必须为 0
    } else if (chunk.fourcc === 'VP8 ') {
      images += 1;
      const data = chunk.data;
      if (data.length < 10) return false;
      const frameTag = data[0] | (data[1] << 8) | (data[2] << 16);
      if ((frameTag & 1) !== 0) return false; // 必须是关键帧
      if (((frameTag >>> 1) & 7) > 3) return false; // 版本号 0-3
      if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) return false; // VP8 起始码
      const width = data.readUInt16LE(6) & 0x3fff;
      const height = data.readUInt16LE(8) & 0x3fff;
      if (width < 1 || height < 1) return false;
      if (10 + (frameTag >>> 5) > data.length) return false; // 第一分区头长度越界
    } else if (chunk.fourcc === 'VP8L') {
      images += 1;
      const data = chunk.data;
      if (data.length < 5 || data[0] !== 0x2f) return false;
      const bits = data.readUInt32LE(1);
      const version = (bits >>> 29) & 7;
      if (version !== 0) return false;
    }
  }

  if (chunks[0].fourcc === 'VP8X') {
    // 扩展格式：VP8X 只能位于首块且仅一次；必须带有且仅有一份顶层 VP8/VP8L 图像数据。
    if (extended !== 1 || images !== 1) return false;
  } else {
    // 简单格式（VP8 / VP8L）：仅允许单个图像块，不允许携带元数据/额外块。
    if (extended !== 0 || images !== 1 || chunks.length !== 1) return false;
  }
  return true;
}

/**
 * 轻量容器校验（不引原生解码库、不占大内存）：识别完整 JPEG / PNG / WebP 文件的
 * 边界与必要结构块，拒绝只有假魔数、截断文件或 HTML 填充的伪造内容。
 * 浏览器上传前已统一压成 JPEG；PNG/WebP 仍接受，便于以后支持截图直传。
 */
function detectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;

  // JPEG：SOI 开始、EOI 结束，含有效段长度且出现 SOS 扫描段。
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[buffer.length - 2] === 0xff && buffer[buffer.length - 1] === 0xd9) {
    let pos = 2;
    let hasScan = false;
    let segments = 0;
    while (pos + 3 < buffer.length) {
      if (buffer[pos] !== 0xff) break;
      while (pos < buffer.length && buffer[pos] === 0xff) pos += 1;
      const marker = buffer[pos];
      pos += 1;
      if (marker === 0xda) {
        hasScan = true;
        break;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > buffer.length) break;
      const len = buffer.readUInt16BE(pos);
      if (len < 2 || pos + len > buffer.length - 2) break;
      segments += 1;
      pos += len;
    }
    return hasScan && segments >= 1 ? { mime: 'image/jpeg', ext: 'jpg' } : null;
  }

  // PNG：8 字节签名、首个块必须是合法 IHDR（长度 13、CRC 正确）、结尾是合法 IEND。
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.subarray(0, 8).equals(pngSig)) {
    if (buffer.length < 57 || buffer.readUInt32BE(8) !== 13 || buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
    if (crc32(buffer.subarray(12, 29)) !== buffer.readUInt32BE(29)) return null;
    let pos = 33;
    let sawIend = false;
    while (pos + 12 <= buffer.length) {
      const len = buffer.readUInt32BE(pos);
      if (len > 64 * 1024 * 1024 || pos + 12 + len > buffer.length) return null;
      const type = buffer.subarray(pos + 4, pos + 8).toString('ascii');
      const crcData = buffer.subarray(pos + 4, pos + 8 + len);
      if (crc32(crcData) !== buffer.readUInt32BE(pos + 8 + len)) return null;
      if (type === 'IEND') {
        if (len !== 0) return null;
        sawIend = pos + 12 === buffer.length;
        break;
      }
      pos += 12 + len;
    }
    return sawIend ? { mime: 'image/png', ext: 'png' } : null;
  }

  // WebP：RIFF 声明大小必须恰好等于文件长度 - 8，容器类型为 WEBP，且内部 chunk 边界/图像头合法。
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    if (!parseWebp(buffer)) return null;
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}

module.exports = { detectImage, crc32 };
