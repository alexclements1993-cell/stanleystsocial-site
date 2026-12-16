import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const dir = new URL('../data/interviews/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));

test('there are interview write-ups', () => assert.ok(files.length > 0));

for (const f of files) {
  test(`${f} is complete`, async () => {
    const it = JSON.parse(await readFile(new URL(f, dir), 'utf8'));
    for (const k of ['guest', 'headline', 'dek', 'description', 'sections', 'recorded']) assert.ok(it[k], `missing ${k}`);
    assert.ok(it.description.length <= 170, 'meta description should stay short for Google');
    assert.ok(it.sections.length >= 3, 'needs at least three sections');
    for (const s of it.sections) {
      assert.ok(s.heading && s.paragraphs?.length, 'each section needs a heading and text');
      if (s.quote) assert.ok(s.quote.text && s.quote.by, 'quotes need text and a speaker');
    }
    assert.doesNotMatch(JSON.stringify(it), /\{\{|\[YOUR|TODO/i, 'no placeholders left in');
  });
}
