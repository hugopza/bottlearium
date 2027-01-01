import assert from 'node:assert/strict';
import test from 'node:test';
import { analyse, analyseBack } from '../src/appearance/analyse.ts';
import { suggestCategory } from '../src/appearance/category.ts';
import { evenLight, trim } from '../src/appearance/label.ts';

const PAPER = [236, 232, 220], INK = [40, 30, 60], GLASS = [24, 34, 20], CAPSULE = [120, 24, 30], WALL = [176, 170, 160], SKIN = [214, 160, 130];
const BOTTLE = { radius: 80, x: 300, top: 60, base: 740 };
const LABEL = { top: 340, bottom: 560, half: 1.05 }; // Half its width, in radians around the bottle.

/** Half width of the made-up bottle, `y` pixels down the photo. */
function halfWidth(y, shoulder) {
  const { radius, top, base } = BOTTLE;
  if (y < top || y > base) return 0;
  if (y < 220) return radius * 0.38;
  // Round, or sloping down almost to the label.
  const t = Math.min(1, (y - 220) / (shoulder === 'sloping' ? 160 : 70));
  if (t < 1) return radius * (0.38 + 0.62 * (shoulder === 'sloping' ? (1 - Math.cos(t * Math.PI)) / 2 : Math.sin(t * Math.PI / 2)));
  return radius;
}

/** The drawing of the label: unlike in every direction, so that a mirrored or shifted copy is noticed. */
function print(across, down) {
  if (across < 0.06 || across > 0.94 || down < 0.05 || down > 0.95) return PAPER;
  if (down > 0.15 && down < 0.3 && across > 0.2 && across < 0.8 && Math.floor(across * 24) % 2) return INK;
  if (down > 0.5 && down < 0.75 && across > 0.15 && across < 0.4) return [170, 60, 40];
  if (down > 0.82 && down < 0.88 && across > 0.5 && across < 0.85) return INK;
  return PAPER;
}

function photograph({ label = true, oval = false, blank = false, capsule = CAPSULE, hand = false, shoulder = 'round', turned = false, scale = 1, left = 0, top = 0, width = 600, height = 800 } = {}) {
  const photo = { data: new Uint8ClampedArray(width * height * 4), width, height }, mask = { data: new Float32Array(width * height), width, height };
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const x = left + i / scale, y = top + j / scale, u = (x - BOTTLE.x) / BOTTLE.radius, half = halfWidth(y, shoulder), noise = ((i * 7919 + j * 104729) % 7) - 3;
    let color = WALL;
    if (Math.abs(x - BOTTLE.x) < half) {
      const angle = Math.asin(Math.max(-1, Math.min(1, u)));
      const down = (y - LABEL.top) / (LABEL.bottom - LABEL.top);
      const inside = label && y > LABEL.top && y < LABEL.bottom && Math.abs(angle) < LABEL.half && (!oval || (angle / LABEL.half) ** 2 + (2 * down - 1) ** 2 < 1);
      color = y < 190 ? capsule : !inside ? GLASS : blank ? PAPER : print(...(turned ? [(1 - angle / LABEL.half) / 2, 1 - down] : [(angle / LABEL.half + 1) / 2, down]));
      mask.data[j * width + i] = 1;
    }
    if (hand && x > BOTTLE.x + 0.93 * BOTTLE.radius && x < 460 && y > 420 && y < 520) { color = SKIN; if (x < 400) mask.data[j * width + i] = 1; }
    for (let k = 0; k < 3; k++) photo.data[(j * width + i) * 4 + k] = color[k] + noise;
    photo.data[(j * width + i) * 4 + 3] = 255;
  }
  return { photo, mask };
}
const at = ({ data, width, height }, x, y) => [...data.subarray((Math.round(y * height) * width + Math.round(x * width)) * 4).subarray(0, 3)];
const near = (color, wanted, reach = 45) => assert.ok(Math.hypot(...color.map((value, k) => value - wanted[k])) < reach, `${color} is not ${wanted}`);
const share = (value, wanted, reach = 0.03) => assert.ok(Math.abs(value - wanted) < reach, `${value} is not ${wanted}`);
const tall = BOTTLE.base - BOTTLE.top;

function checkLabel({ label, image }) {
  assert.ok(label && image, 'No label');
  near(at(image, 0.27, 0.62), [170, 60, 40]);
  near(at(image, 0.7, 0.62), PAPER);
  near(at(image, 0.68, 0.85), INK, 70);
  near(at(image, 0.3, 0.85), PAPER);
  share(label.width, Math.sin(LABEL.half), 0.06);
}

test('reads the label, the shape and the colours of a bottle', async () => {
  const { photo, mask } = photograph();
  const look = await analyse({ whole: photo }, async () => mask);
  checkLabel(look);
  share(look.label.top, (BOTTLE.base - LABEL.top) / tall);
  share(look.label.bottom, (BOTTLE.base - LABEL.bottom) / tall);
  share(look.capsuleFrom, (BOTTLE.base - 190) / tall);
  share(Math.max(...look.profile.map(([, radius]) => radius)), BOTTLE.radius / tall, 0.006);
  assert.equal(look.profile[0][0], 0);
  assert.equal(look.profile.at(-1)[0], 1);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(look.glass.slice(i, i + 2), 16));
  assert.ok(g >= r && g > b && g < 70, look.glass);
});

test('follows the real shoulder, round or sloping', async () => {
  for (const shoulder of ['round', 'sloping']) {
    const { photo, mask } = photograph({ shoulder, label: false }), { profile } = await analyse({ whole: photo }, async () => mask);
    for (let y = 230; y < 700; y += 10) {
      const height = (BOTTLE.base - y) / tall, i = profile.findIndex(([h]) => h >= height), [a, b] = [profile[i - 1], profile[i]];
      const radius = a[1] + (b[1] - a[1]) * (height - a[0]) / (b[0] - a[0]);
      assert.ok(Math.abs(radius * tall - halfWidth(y, shoulder)) < BOTTLE.radius * 0.04, `${shoulder} at ${y}: ${radius * tall} is not ${halfWidth(y, shoulder)}`);
    }
  }
});

test('fingers do not change the shape nor reach the label', async () => {
  const { photo, mask } = photograph({ hand: true });
  const look = await analyse({ whole: photo }, async () => mask);
  share(Math.max(...look.profile.map(([, radius]) => radius)), BOTTLE.radius / tall, 0.006);
  if (look.image) checkLabel(look);
});

test('takes the pixels of the label from its close photo', async () => {
  const whole = photograph(), close = photograph({ scale: 3, left: 190, top: 315, width: 660, height: 810 });
  const plain = await analyse({ whole: whole.photo }, async () => whole.mask);
  const look = await analyse({ whole: whole.photo, close: close.photo }, async (photo) => photo === whole.photo ? whole.mask : close.mask);
  checkLabel(look);
  assert.ok(look.image.width > plain.image.width, 'The close photo was not used');
  checkLabel(await analyse({ close: close.photo }, async () => close.mask));
});

test('a shine that breaks the mask does not break the shape', async () => {
  const { photo, mask } = photograph();
  for (let y = 80; y < 170; y++) for (let x = 294; x < 304; x++) mask.data[y * mask.width + x] = 0;
  const { profile } = await analyse({ whole: photo }, async () => mask);
  share(profile.find(([height]) => height > 0.85)[1], BOTTLE.radius * 0.38 / tall, 0.008);
});

test('leaves out what is not there', async () => {
  const { photo, mask } = photograph({ label: false });
  const look = await analyse({ whole: photo }, async () => mask);
  assert.equal(look.label, undefined);
  assert.equal(look.image, undefined);
  assert.ok(look.profile);
  assert.deepEqual(await analyse({ whole: photo }, async () => ({ ...mask, data: new Float32Array(mask.data.length) })), {});
});

test('evens the light of the paper and cuts glass, not text', () => {
  const width = 300, height = 200, label = { data: new Uint8ClampedArray(width * height * 4).fill(255), width, height };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dark = y < 5, ink = y > 14 && y < 24 && x % 6 < 3, side = Math.max(0, x / width - 0.7);
    const color = dark ? GLASS : ink ? INK : PAPER.map((value, k) => value * (1 - side * (0.4 + 0.5 * k)));
    label.data.set(color, (y * width + x) * 4);
  }
  const cut = trim(label);
  assert.equal(cut.height, height - 5);
  evenLight(cut);
  near(at(cut, 0.97, 0.6), at(cut, 0.4, 0.6), 14);
  near(at(cut, 0.5, 0.6), PAPER, 14);
});

test('proposes a category only with reasons', () => {
  const lines = (...texts) => texts.map((text) => ({ text, score: 0.95, x: 0, y: 0, width: 1, height: 1 }));
  const suggest = (texts, look, fields = {}) => suggestCategory({ fields, lines: lines(...texts) }, look);
  const profile = [[0, 0.11], [0.6, 0.11], [1, 0.04]];
  assert.deepEqual(suggest(['Verdejo', 'Rueda']), { value: 'white', confidence: 0.85, review: true });
  assert.equal(suggest(['Tempranillo']).value, 'red');
  assert.equal(suggest(['Garnatxa']), undefined);
  assert.equal(suggest(['Garnatxa blanca']).value, 'white');
  assert.equal(suggest(['Verdejo', 'Tempranillo']), undefined);
  assert.equal(suggest(['Tempranillo', 'Rosado']), undefined);
  assert.equal(suggest(['Some name'], { glass: '#0a0a08', profile }), undefined);
  assert.equal(suggest(['Vino', 'Some name'], { glass: '#0a0a08', profile }).value, 'red');
  assert.equal(suggest(['Vino', 'Some name'], { glass: '#0a0a08', profile: [[0, 0.14], [1, 0.05]] }), undefined);
  assert.equal(suggest(['Vino', 'Some name'], { glass: '#7a6200', profile }).value, 'white');
  assert.equal(suggest(['Verdejo'], undefined, { category: { value: 'other', confidence: 1, review: false } }), undefined);
});

test('an oval label keeps its shape, with no glass in its corners', async () => {
  const { photo, mask } = photograph({ oval: true });
  const { label, image } = await analyse({ whole: photo }, async () => mask);
  assert.ok(label?.outline?.length && image, 'No outline');
  const [outline] = label.outline, xs = outline.map(([x]) => x), ys = outline.map(([, y]) => y);
  for (const side of [xs, ys]) { share(Math.min(...side), 0, 0.05); share(Math.max(...side), 1, 0.05); }
  assert.ok(outline.every(([x, y]) => Math.abs(Math.hypot(2 * x - 1, 2 * y - 1) - 1) < 0.12), 'Not an oval');
  // Who ignores the outline sees paper there.
  for (const [x, y] of [[0.03, 0.03], [0.97, 0.03], [0.03, 0.97]]) near(at(image, x, y), PAPER);
});

test('a four-sided label has no outline', async () => {
  const { photo, mask } = photograph();
  assert.equal((await analyse({ whole: photo }, async () => mask)).label.outline, undefined);
});

test('a plain patch with a shape is a reflection, not a label', async () => {
  const { photo, mask } = photograph({ oval: true, blank: true });
  assert.equal((await analyse({ whole: photo }, async () => mask)).label, undefined);
});

test('with its top out of the photo, the capsule is read from what is seen of the neck', async () => {
  const { photo, mask } = photograph({ top: 100, height: 700 });
  const { capsule, capsuleFrom } = await analyse({ whole: photo }, async () => mask);
  near([1, 3, 5].map((i) => parseInt(capsule.slice(i, i + 2), 16)), CAPSULE);
  assert.equal(capsuleFrom, undefined);
});

test('the label behind keeps its size and is level with the one in front', async () => {
  const whole = photograph(), back = photograph({ scale: 3, left: 190, top: 315, width: 660, height: 810, turned: true });
  const seen = await analyse({ whole: whole.photo }, async () => whole.mask), known = { ...seen, label: { ...seen.label } };
  const { label, image } = await analyseBack(back.photo, async () => back.mask, known);
  near(at(image, 0.73, 0.38), [170, 60, 40]);
  near(at(image, 0.27, 0.38), PAPER);
  share(label.width, Math.sin(LABEL.half), 0.06);
  share((label.top + label.bottom) / 2, (seen.label.top + seen.label.bottom) / 2, 0.02);
  share(label.top - label.bottom, seen.label.top - seen.label.bottom, 0.05);
  const alone = await analyseBack(back.photo, async () => back.mask);
  assert.ok(alone.image && alone.label.bottom > 0 && alone.label.top < 0.7);
});

test('no label behind is made up', async () => {
  const views = { scale: 3, left: 190, top: 315, width: 660, height: 810 }, whole = photograph(), seen = await analyse({ whole: whole.photo }, async () => whole.mask);
  for (const other of [{ label: false }, { blank: true }, {}]) {
    const { photo, mask } = photograph({ ...views, ...other });
    assert.equal((await analyseBack(photo, async () => mask, seen)).label, undefined, JSON.stringify(other)); // The last one is the front again.
  }
  const lost = ({ photo, mask }) => analyseBack(photo, async () => ({ ...mask, data: new Float32Array(mask.data.length) }), seen);
  assert.equal((await lost(photograph({ ...views, label: false }))).label, undefined);
  assert.ok((await lost(photograph({ ...views, turned: true }))).label, 'What is in the guide is shown even if the bottle is not found');
});

test('a box printed inside the label behind is not the label', async () => {
  const view = { scale: 3, left: 190, top: 315, width: 660, height: 810 }, { photo, mask } = photograph({ ...view, turned: true }), { data, width } = photo;
  // A line from side to side, as the boxes of a bar code have.
  const line = Math.round((LABEL.top + 70 - view.top) * view.scale);
  for (let y = line; y < line + 7; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4] > 200) data.set(INK, (y * width + x) * 4);
  const { label } = await analyseBack(photo, async () => mask);
  share(label.top - label.bottom, (LABEL.bottom - LABEL.top) / 80 / 8.2, 0.02);
});

/** Paints a second label on the straight bottle of `photograph`: dark on its left, as the seals of a denomination are. */
function addSeal({ photo, mask }, { scale, left, top }, from, to, { plain = false, glued = false } = {}) {
  const { data, width, height } = photo;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const x = left + i / scale, y = top + j / scale, angle = Math.asin(Math.max(-1, Math.min(1, (x - BOTTLE.x) / BOTTLE.radius)));
    if (!mask.data[j * width + i]) continue;
    const down = (y - from) / (to - from), across = (angle / LABEL.half + 1) / 2;
    if (glued && y > LABEL.bottom - 2 && y < from + 1 && Math.abs(angle) < LABEL.half) data.set(PAPER, (j * width + i) * 4);
    if (down < 0 || down > 1 || across < 0 || across > 1) continue;
    const color = plain ? PAPER : across < 0.25 ? [30, 50, 110] : down > 0.25 && down < 0.7 && across > 0.35 && across < 0.9 && Math.floor(across * 60) % 2 ? INK : PAPER;
    data.set(color, (j * width + i) * 4);
  }
}

test('two labels behind come together, each with its outline and at its height', async () => {
  const view = { scale: 2, left: 130, top: 190, width: 700, height: 1100 }, whole = photograph(), back = photograph({ ...view, turned: true });
  const from = LABEL.bottom + 25, to = from + 45;
  addSeal(back, view, from, to);
  const seen = await analyse({ whole: whole.photo }, async () => whole.mask);
  const { label, image } = await analyseBack(back.photo, async () => back.mask, { profile: seen.profile, label: seen.label, image: seen.image });
  assert.equal(label?.outline?.length, 2);
  share(label.top, (BOTTLE.base - LABEL.top) / tall, 0.04);
  share(label.bottom, (BOTTLE.base - to) / tall, 0.04);
  const [text, seal] = label.outline.map((shape) => shape.map(([, y]) => y));
  share(Math.max(...text), (LABEL.bottom - LABEL.top) / (to - LABEL.top));
  share(Math.min(...seal), (from - LABEL.top) / (to - LABEL.top));
  // Its dark side is not taken for glass.
  near(at(image, 0.1, 1 - (to - from) / (to - LABEL.top) / 2), [30, 50, 110], 60);
  // The database takes up to four outlines, of 3 to 96 points from 0 to 1.
  assert.ok(label.outline.flat(2).every((value) => value >= 0 && value <= 1));
});

test('a second label behind is not made up', async () => {
  const view = { scale: 2, left: 130, top: 190, width: 700, height: 1100 };
  for (const options of [{ plain: true }, { glued: true }]) {
    const back = photograph({ ...view, turned: true });
    addSeal(back, view, LABEL.bottom + 25, LABEL.bottom + 70, options);
    const { label } = await analyseBack(back.photo, async () => back.mask);
    assert.ok(!label?.outline, JSON.stringify(options));
  }
});

test('a label behind is taken from as near as the camera asks for, without the one cut off below', async () => {
  const view = { scale: 4, left: 200, top: 325, width: 800, height: 1040 }, from = LABEL.bottom + 14;
  const back = photograph({ ...view, turned: true });
  addSeal(back, view, from, from + 45);
  const { label, image } = await analyseBack(back.photo, async () => back.mask);
  assert.ok(!label.outline);
  share(image.height / image.width, (LABEL.bottom - LABEL.top) / (2 * LABEL.half * BOTTLE.radius), 0.08);
  near(at(image, 0.73, 0.38), [170, 60, 40]);
});

test('half of a label behind may be in the shade', async () => {
  const view = { scale: 3, left: 190, top: 315, width: 660, height: 810 }, { photo, mask } = photograph({ ...view, turned: true });
  for (let p = Math.round(photo.height * 0.55) * photo.width * 4; p < photo.data.length; p++) if (p % 4 < 3) photo.data[p] *= 0.45;
  const { label } = await analyseBack(photo, async () => mask);
  share(label.top - label.bottom, (LABEL.bottom - LABEL.top) / 80 / 8.2, 0.05);
});

test('what is printed right on the glass behind is shown as it is', async () => {
  const view = { scale: 3, left: 190, top: 315, width: 660, height: 810 }, { photo, mask } = photograph({ ...view, label: false }), { data, width } = photo;
  for (let y = 200; y < 560; y++) for (let x = 200; x < 460; x++) if (y % 24 < 12 && x % 16 < 7) data.set(PAPER, (y * width + x) * 4);
  const { label, image } = await analyseBack(photo, async () => mask);
  share(image.height / image.width, 360 / 290, 0.35);
  assert.ok(label.top - label.bottom > 0.1 && !label.outline);
});
