const fs = require('node:fs');
const path = require('node:path');

const size = 256;
const rgba = Buffer.alloc(size * size * 4);
for (let i = 0; i < size * size; i += 1) {
  rgba[i * 4] = 8;
  rgba[i * 4 + 1] = 8;
  rgba[i * 4 + 2] = 8;
  rgba[i * 4 + 3] = 255;
}

function stroke(x1, y1, x2, y2, width = 15) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  const radiusSquared = (width / 2) ** 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const t = lengthSquared ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSquared)) : 0;
      const distanceSquared = (x - (x1 + t * dx)) ** 2 + (y - (y1 + t * dy)) ** 2;
      if (distanceSquared <= radiusSquared) {
        const offset = ((size - 1 - y) * size + x) * 4;
        rgba[offset] = 247;
        rgba[offset + 1] = 247;
        rgba[offset + 2] = 247;
      }
    }
  }
}

for (const segment of [
  [65, 58, 65, 191], [65, 124, 111, 124], [111, 58, 111, 191],
  [151, 191, 151, 58], [151, 58, 207, 58], [151, 105, 197, 105]
]) stroke(...segment);

const mask = Buffer.alloc(size * size / 8);
const dib = Buffer.alloc(40);
dib.writeUInt32LE(40, 0);
dib.writeInt32LE(size, 4);
dib.writeInt32LE(size * 2, 8);
dib.writeUInt16LE(1, 12);
dib.writeUInt16LE(32, 14);
dib.writeUInt32LE(rgba.length + mask.length, 20);
const image = Buffer.concat([dib, rgba, mask]);
const directory = Buffer.alloc(22);
directory.writeUInt16LE(0, 0);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(1, 4);
directory.writeUInt8(0, 6);
directory.writeUInt8(0, 7);
directory.writeUInt8(0, 8);
directory.writeUInt8(0, 9);
directory.writeUInt16LE(1, 10);
directory.writeUInt16LE(32, 12);
directory.writeUInt32LE(image.length, 14);
directory.writeUInt32LE(22, 18);

const output = path.join(__dirname, '..', 'build', 'harshaforge.ico');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, Buffer.concat([directory, image]));
