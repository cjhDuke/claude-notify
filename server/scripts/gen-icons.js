import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Minimal valid PNG generator (solid or gradient background with a simple shape or text block)
function createSimplePng(width, height) {
  // We can write a minimal valid PNG file structure
  // Signature
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type (RGBA)
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = createChunk('IHDR', ihdrData);

  // IDAT chunk (pixel data: deep blue #0b0f17 with some lighter pixels for icon)
  const rowSize = width * 4 + 1;
  const rawData = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    rawData[y * rowSize] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const idx = y * rowSize + 1 + x * 4;
      // Draw a nice rounded bell / star pattern in center
      const dx = x - width / 2;
      const dy = y - height / 2;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < width * 0.3) {
        // Accent color (cyan / purple gradient)
        rawData[idx] = 99;     // R
        rawData[idx + 1] = 102; // G
        rawData[idx + 2] = 241; // B
        rawData[idx + 3] = 255; // A
      } else {
        // Background #0b0f17
        rawData[idx] = 11;
        rawData[idx + 1] = 15;
        rawData[idx + 2] = 23;
        rawData[idx + 3] = 255;
      }
    }
  }

  const compressed = zlib.deflateSync(rawData);
  const idatChunk = createChunk('IDAT', compressed);
  const iendChunk = createChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

function createChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcData = Buffer.concat([typeBuf, data]);
  const crc = crc32(crcData);
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([length, typeBuf, data, crcBuf]);
}

// Simple CRC32 implementation
function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  }
  return ~crc >>> 0;
}

const crcTable = [];
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[i] = c;
}

export function generateIcons(publicDir) {
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  fs.writeFileSync(path.join(publicDir, 'icon-192.png'), createSimplePng(192, 192));
  fs.writeFileSync(path.join(publicDir, 'icon-512.png'), createSimplePng(512, 512));
  fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), createSimplePng(180, 180));
  console.log('[Claude Notify] Generated PWA icons.');
}
