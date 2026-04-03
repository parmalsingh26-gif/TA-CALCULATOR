import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(root, '.env.local') });
dotenv.config({ path: path.join(root, '.env') });

const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
if (!apiKey) {
  console.error('Missing GEMINI_API_KEY (or API_KEY). Put it in .env.local');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey });

async function main() {
  // The SDK exposes model listing; we keep output minimal and copy-paste friendly.
  const models: any[] = [];

  // Prefer streaming/paged list if available; fall back to direct list.
  const anyModels = (ai as any).models;
  if (!anyModels?.list) {
    console.error('This @google/genai SDK build does not expose models.list().');
    process.exit(2);
  }

  const res = await anyModels.list();
  // SDK sometimes returns an internal pager-like object.
  const items =
    (res as any)?.models ??
    (res as any)?.data?.models ??
    (res as any)?.data ??
    (res as any)?.pageInternal ??
    res;

  if (Array.isArray(items)) {
    for (const m of items) models.push(m);
  } else {
    console.error('Unexpected list() response shape.');
    console.error(JSON.stringify(res, null, 2));
    process.exit(3);
  }

  const printable = models
    .map((m) => ({
      name: m.name,
      displayName: m.displayName,
      version: m.version,
      supportedGenerationMethods: m.supportedGenerationMethods,
    }))
    .filter((m) => typeof m.name === 'string')
    .sort((a, b) => a.name.localeCompare(b.name));

  console.log(JSON.stringify(printable, null, 2));
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
