// Downloads the models of the label reader and of the bottle finder into public/models/ (not in Git). Revisions and checksums are pinned.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import yaml from 'js-yaml';

const host = 'https://huggingface.co/PaddlePaddle/';
const detector = `${host}PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/`;
const recognizer = `${host}latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f/`;
const folder = new URL('../public/models/', import.meta.url);

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function download(url, checksum) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== checksum) throw new Error(`Checksum mismatch: ${url}`);
  return bytes;
}

async function ensure(file, checksum, produce) {
  const target = new URL(file, folder);
  const current = await readFile(target).catch(() => undefined);
  if (current && sha256(current) === checksum) return console.log(`${file}: up to date`);
  const bytes = await produce();
  if (sha256(bytes) !== checksum) throw new Error(`Checksum mismatch: ${file}`);
  await writeFile(target, bytes);
  console.log(`${file}: ${bytes.length} bytes`);
}

await mkdir(folder, { recursive: true });
await ensure('det.onnx', 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d',
  () => download(`${detector}inference.onnx`, 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d'));
await ensure('rec.onnx', '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498',
  () => download(`${recognizer}inference.onnx`, '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498'));
const bottle = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8';
await ensure('bottle.onnx', bottle, () => download('https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx', bottle));
// The character list is derived from the recognizer's configuration.
await ensure('dict.json', '705592cc40b955ac82cdfdb049ec75f0a9041824d524eeb946a913a34d285409', async () => {
  const config = yaml.load(String(await download(`${recognizer}inference.yml`,
    '0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84')));
  return Buffer.from(JSON.stringify(config.PostProcess.character_dict));
});
