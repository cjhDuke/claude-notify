import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateIcons } from '../scripts/gen-icons.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, '../public');

generateIcons(publicDir);
