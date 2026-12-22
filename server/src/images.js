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

  // WebP：RIFF 声明大小必须恰好等于文件长度 - 8，容器类型为 WEBP。
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    if (buffer.readUInt32LE(4) + 8 !== buffer.length) return null;
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}

module.exports = { detectImage, crc32 };
