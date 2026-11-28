import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeUploadFilename } from '../src/modules/media/mediaServices.js';

test('sanitizeUploadFilename normalizes real-world filenames with spaces and parentheses', () => {
  assert.equal(
    sanitizeUploadFilename('Dance Again (Without Pitbull) (PenduJatt.dev).mp3'),
    'Dance-Again-Without-Pitbull-PenduJatt.dev.mp3'
  );
  assert.equal(
    sanitizeUploadFilename("Artist's Track [Official HD] & Friends.wav"),
    'Artist-s-Track-Official-HD-Friends.wav'
  );
  assert.equal(sanitizeUploadFilename('().mp3'), 'upload.mp3');
});

test('sanitizeUploadFilename rejects path traversal and control characters', () => {
  assert.throws(() => sanitizeUploadFilename('../secret.mp3'), /Invalid filename/);
  assert.throws(() => sanitizeUploadFilename('dir/track.mp3'), /Invalid filename/);
  assert.throws(() => sanitizeUploadFilename('dir\\track.mp3'), /Invalid filename/);
  assert.throws(() => sanitizeUploadFilename(''), /Invalid filename/);
});
