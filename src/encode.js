// Writes captured output to disk.
import fs from 'node:fs';
import path from 'node:path';

export function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}
