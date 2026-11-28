const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const introSeconds = 4;
const outroSeconds = 4;
const transitionSeconds = 0.35;

function filterPath(value) {
  return path.resolve(value).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function filterTextFile(filePath, text) {
  fs.writeFileSync(filePath, String(text || '').replace(/\r/g, ''), 'utf8');
  return `textfile='${filterPath(filePath)}':expansion=none`;
}

function drawText(source, textOption, options = {}) {
  if (!textOption) return source;
  const font = process.env.FFMPEG_FONT_PATH || (process.platform === 'win32' ? path.join(process.env.WINDIR || 'C:/Windows', 'Fonts', 'arial.ttf') : '');
  const fontOption = font && fs.existsSync(font) ? `fontfile='${filterPath(font)}':` : '';
  const size = options.size || 28;
  const y = options.y || 'h-text_h-58';
  const separator = source.endsWith(']') ? '' : ',';
  return `${source}${separator}drawtext=${fontOption}${textOption}:fontcolor=${options.color || 'white'}:fontsize=${size}:x=(w-text_w)/2:y=${y}:box=1:boxcolor=black@0.42:boxborderw=12:shadowcolor=black@0.6:shadowx=1:shadowy=1`;
}

function validateManifest(manifest, manifestPath, outputPath) {
  if (!manifest || !Array.isArray(manifest.timeline) || manifest.timeline.length < 1 || manifest.timeline.length > 50) {
    throw new Error('Manifest timeline must contain between 1 and 50 clips.');
  }
  const baseDirectory = path.dirname(manifestPath);
  const output = path.resolve(outputPath);
  const timeline = manifest.timeline.map((item, index) => {
    if (!item || typeof item.localFile !== 'string' || !['image', 'video'].includes(item.resourceType)) {
      throw new Error(`Timeline clip ${index + 1} needs a localFile and an image/video resourceType.`);
    }
    const file = path.resolve(baseDirectory, item.localFile);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Timeline clip ${index + 1} does not exist: ${item.localFile}`);
    if (file.toLowerCase() === output.toLowerCase()) throw new Error('Output path cannot overwrite an input clip.');
    const duration = Number(item.durationSeconds);
    if (!Number.isFinite(duration) || duration < 1 || duration > 120) throw new Error(`Timeline clip ${index + 1} duration must be between 1 and 120 seconds.`);
    if (item.transition && !['fade', 'cut'].includes(item.transition)) throw new Error(`Timeline clip ${index + 1} transition must be fade or cut.`);
    return { ...item, file, duration };
  });
  let musicFile;
  if (manifest.musicFile) {
    musicFile = path.resolve(baseDirectory, manifest.musicFile);
    if (!fs.existsSync(musicFile) || !fs.statSync(musicFile).isFile()) throw new Error(`Background music does not exist: ${manifest.musicFile}`);
    if (musicFile.toLowerCase() === output.toLowerCase()) throw new Error('Output path cannot overwrite the background music.');
  }
  return { timeline, musicFile, output };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited with code ${code}`)));
  });
}

async function render(manifestFile, outputFile) {
  const manifestPath = path.resolve(manifestFile);
  const outputPath = path.resolve(outputFile);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const { timeline, musicFile, output } = validateManifest(manifest, manifestPath, outputPath);
  const outputDirectory = path.dirname(output);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-journey-film-'));
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const args = ['-hide_banner', '-y', '-filter_complex_threads', '2'];
  const totalSeconds = introSeconds + outroSeconds + timeline.reduce((sum, item) => sum + item.duration, 0);

  args.push('-f', 'lavfi', '-i', `color=c=0x18131b:s=1280x720:r=30:d=${introSeconds}`);
  for (const clip of timeline) {
    if (clip.resourceType === 'image') args.push('-loop', '1', '-framerate', '30', '-t', String(clip.duration));
    args.push('-i', clip.file);
  }
  args.push('-f', 'lavfi', '-i', `color=c=0x18131b:s=1280x720:r=30:d=${outroSeconds}`);
  const musicIndex = timeline.length + 2;
  if (musicFile) args.push('-stream_loop', '-1', '-i', musicFile);

  const filters = [];
  const introTitle = filterTextFile(path.join(tempDirectory, 'intro-title.txt'), manifest.title || 'Our Beautiful Journey');
  const openingMessage = filterTextFile(path.join(tempDirectory, 'opening-message.txt'), manifest.openingMessage || '');
  let introChain = drawText('[0:v]', introTitle, { size: 48, y: '(h-text_h)/2-34', color: '0xF2DFB6' });
  introChain = drawText(introChain, openingMessage, { size: 25, y: '(h-text_h)/2+42' });
  filters.push(`${introChain},fade=t=out:st=${introSeconds - transitionSeconds}:d=${transitionSeconds},format=yuv420p[vintro]`);

  const outputs = ['[vintro]'];
  timeline.forEach((clip, index) => {
    const inputIndex = index + 1;
    const outputLabel = `vclip${index}`;
    const scale = `fps=30,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=${clip.duration},trim=duration=${clip.duration},setpts=PTS-STARTPTS`;
    const caption = clip.caption || clip.title || '';
    const captionOption = caption ? filterTextFile(path.join(tempDirectory, `clip-${index}.txt`), caption) : '';
    let chain = `[${inputIndex}:v]${scale}`;
    if (captionOption) chain = drawText(chain, captionOption, { size: 25, y: 'h-text_h-55' });
    if (clip.transition !== 'cut') {
      chain += `,fade=t=in:st=0:d=${transitionSeconds},fade=t=out:st=${Math.max(0, clip.duration - transitionSeconds)}:d=${transitionSeconds}`;
    }
    filters.push(`${chain},format=yuv420p[${outputLabel}]`);
    outputs.push(`[${outputLabel}]`);
  });

  const outroInput = timeline.length + 1;
  const endingMessage = filterTextFile(path.join(tempDirectory, 'ending-message.txt'), manifest.endingMessage || 'Every chapter brought us here.');
  const outroChain = drawText(`[${outroInput}:v]`, endingMessage, { size: 32, y: '(h-text_h)/2', color: '0xF2DFB6' });
  filters.push(`${outroChain},format=yuv420p[voutro]`);
  outputs.push('[voutro]');
  filters.push(`${outputs.join('')}concat=n=${outputs.length}:v=1:a=0[vfilm]`);
  if (musicFile) filters.push(`[${musicIndex}:a]atrim=duration=${totalSeconds},asetpts=PTS-STARTPTS,volume=0.16[aout]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[vfilm]');
  if (musicFile) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output);

  try {
    await run(ffmpeg, args);
    if (!fs.existsSync(output) || fs.statSync(output).size < 1024) throw new Error('FFmpeg completed but did not produce a valid output file.');
    const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
    await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'default=noprint_wrappers=1', output]);
    console.log(`Rendered private film: ${output}`);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const [, , manifestFile, outputFile] = process.argv;
  if (!manifestFile || !outputFile) {
    console.error('Usage: node server/scripts/render-final-film.js <manifest.json> <output.mp4>');
    process.exitCode = 2;
  } else {
    render(manifestFile, outputFile).catch(error => {
      console.error(`Film render failed: ${error.message}`);
      process.exitCode = 1;
    });
  }
}

module.exports = { render, validateManifest };
