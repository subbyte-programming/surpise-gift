const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateManifest } = require('../scripts/render-final-film');

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-journey-render-test-'));
const manifestPath = path.join(tempDirectory, 'manifest.json');
const clipPath = path.join(tempDirectory, 'clip.mp4');
const musicPath = path.join(tempDirectory, 'music.wav');
fs.writeFileSync(clipPath, 'synthetic clip');
fs.writeFileSync(musicPath, 'synthetic music');

test.after(() => fs.rmSync(tempDirectory, { recursive: true, force: true }));

test('validates local video clips and optional music for a render manifest', () => {
  const result = validateManifest({
    musicFile: './music.wav',
    timeline: [{ localFile: './clip.mp4', resourceType: 'video', durationSeconds: 8, transition: 'fade' }]
  }, manifestPath, path.join(tempDirectory, 'output.mp4'));

  assert.equal(result.timeline[0].file, clipPath);
  assert.equal(result.timeline[0].duration, 8);
  assert.equal(result.musicFile, musicPath);
});

test('rejects missing clips and durations outside the supported render range', () => {
  assert.throws(() => validateManifest({
    timeline: [{ localFile: './missing.mp4', resourceType: 'video', durationSeconds: 8 }]
  }, manifestPath, path.join(tempDirectory, 'output.mp4')), /does not exist/);
  assert.throws(() => validateManifest({
    timeline: [{ localFile: './clip.mp4', resourceType: 'video', durationSeconds: 0.5 }]
  }, manifestPath, path.join(tempDirectory, 'output.mp4')), /duration must be between/);
});
