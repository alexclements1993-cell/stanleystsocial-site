import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFeed, tileOf, kindOf } from '../scripts/build.mjs';

const xml = await readFile(new URL('./fixtures/feed.xml', import.meta.url), 'utf8');
const eps = parseFeed(xml);

test('reads every episode in the feed', () => {
  assert.equal(eps.length, 6);
});

test('decodes CDATA and entities in titles', () => {
  assert.equal(eps[0].title, 'Social Club: Tour Down Under preview & the summer of racing');
  assert.equal(eps[3].title, 'Vuelta Stage 21 – Madrid wrap');
});

test('sorts episodes into shows', () => {
  assert.deepEqual(eps.map((e) => e.kind), ['Social Club', 'Interview', 'Interview', 'Race Daily', 'Interview', 'Social Club']);
});

test('pulls the guest name for the tile', () => {
  assert.equal(eps[0].tile, 'Social Club');
  assert.equal(eps[1].tile, 'Wyn Masters');
  assert.equal(eps[2].tile, 'Sam Gaze');
  assert.equal(eps[3].tile, 'Race Daily');
  assert.equal(eps[4].tile, 'Interview');
});

test('falls back to the audio link when an episode has no page link', () => {
  assert.equal(eps[2].url, 'https://example.com/gaze.mp3');
  assert.equal(eps[1].url, 'https://example.com/ep/wyn');
});

test('dates are ISO, bad dates are blank', () => {
  assert.equal(eps[1].date, '2026-12-09');
  assert.equal(eps[5].date, '');
});

test('helpers on their own', () => {
  assert.equal(kindOf('Giro Stage 3 recap'), 'Race Daily');
  assert.equal(tileOf('Brodie Chapman - the season that was', 'Interview'), 'Brodie Chapman');
});

import { youtubeId } from '../scripts/build.mjs';
test('reads YouTube links in every common form', () => {
  for (const v of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?feature=x&v=dQw4w9WgXcQ']) {
    assert.equal(youtubeId(v), 'dQw4w9WgXcQ', v);
  }
  assert.equal(youtubeId('not a link'), '');
});

test('Monday shows count as Social Club, recaps as Race Daily', () => {
  assert.equal(kindOf('Picnic PostNL lose their licence and cycling\'s big reform', new Date('Mon, 14 Dec 2026 18:57:23 GMT')), 'Social Club');
  assert.equal(kindOf('Del Toro Nearly Went Over the Edge | Stage 2 Recap | TDF 2026', new Date('Mon, 06 Jul 2026 10:00:00 GMT')), 'Race Daily');
  assert.equal(kindOf('Adam Hansen on GPS trackers, WADA and fixing cycling', new Date('Wed, 14 Oct 2026 10:00:00 GMT')), 'Interview');
  assert.equal(kindOf('Trek Are a Watch: Max’s Top Five Transfers | Ciccone, Ganna', new Date('Wed, 14 Oct 2026 10:00:00 GMT')), 'Social Club');
});

test('YouTube feed parsing and matching a write-up to its video', async () => {
  const { parseYouTubeFeed, videoFor } = await import('../scripts/build.mjs');
  const xml = `<feed><entry><yt:videoId>AAAAAAAAAAA</yt:videoId><title>Koen de Kort #shorts</title><link href="https://www.youtube.com/shorts/AAAAAAAAAAA"/><published>2026-04-20T00:00:00+00:00</published></entry>
<entry><yt:videoId>BBBBBBBBBBB</yt:videoId><title>Koen de Kort | Which gap? Lead-outs and aero</title><link href="https://www.youtube.com/watch?v=BBBBBBBBBBB"/><published>2026-04-19T00:00:00+00:00</published></entry></feed>`;
  const vids = parseYouTubeFeed(xml);
  assert.equal(vids.length, 2);
  assert.equal(vids[0].short, true);
  assert.equal(videoFor({ guest: 'Koen de Kort' }, vids).id, 'BBBBBBBBBBB');
  assert.equal(videoFor({ guest: 'Nobody' }, vids), undefined);
});

test('guest names found in real episode titles, hosts and topics ignored', async () => {
  const { guestOf } = await import('../scripts/build.mjs');
  assert.equal(guestOf("Koen de Kort | Lidl-Trek tech and innovation"), 'Koen de Kort');
  assert.equal(guestOf('A Sports Director Has Never Crossed the Line First | Sam Bewley'), 'Sam Bewley');
  assert.equal(guestOf('Athlete Psychology | Dr. David Spindler'), 'David Spindler');
  assert.equal(guestOf('Sorry Bling | Tour de France 2026 Preview w/ Matthew Keenan'), '');
  assert.equal(guestOf('Tokyo to Ineos | Luke Plapp'), '');
  assert.equal(guestOf('Keeno\'s Home | Tour Wash-Up, Vuelta Preview'), '');
});
