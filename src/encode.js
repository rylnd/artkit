// Where captured frames go: a single file, a numbered folder, or ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sanitize = (s) => String(s).replace(/[^\w.-]+/g, '_').slice(0, 60);

export function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}

/** Numbered files in a folder: frame-00001.png, 00002-label.png, ... */
export function sequenceSink(dir, ext) {
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  return {
    kind: 'sequence',
    path: dir,
    async write(data, label) {
      n++;
      const name = label ? `${String(n).padStart(5, '0')}-${sanitize(label)}.${ext}` : `frame-${String(n).padStart(5, '0')}.${ext}`;
      await fs.promises.writeFile(path.join(dir, name), data);
    },
    async close() {
      return { count: n };
    },
    async abort() {},
    get count() {
      return n;
    },
  };
}

/** ffmpeg arguments for each video format. Frames arrive as PNGs (or JPEGs with --fast) on stdin. */
function videoArgs({ format, fps, crf, transparent, loop }) {
  const even = 'crop=trunc(iw/2)*2:trunc(ih/2)*2';
  switch (format) {
    case 'mp4':
      return [
        '-vf', `${even},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf ?? 18),
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        '-movflags', '+faststart',
      ];
    case 'webm':
      return [
        '-vf', `${even},format=${transparent ? 'yuva420p' : 'yuv420p'}`,
        '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf ?? 30), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2',
        ...(transparent ? ['-auto-alt-ref', '0'] : []),
      ];
    case 'mov':
      return transparent
        ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0']
        : ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0'];
    case 'gif':
      return [
        '-filter_complex',
        `[0:v]split[a][b];[a]palettegen=stats_mode=diff${transparent ? ':reserve_transparent=1' : ''}[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
        '-loop', loop ? '0' : '-1',
      ];
    default:
      throw new Error(`no video encoder for ${format}`);
  }
}

export function videoSink(file, { format, fps, crf, transparent, loop, input = 'png' }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', input === 'jpg' ? 'mjpeg' : 'png', '-i', '-',
    ...videoArgs({ format, fps, crf, transparent, loop }),
    '-r', String(fps),
    file,
  ];
  const proc = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-4000);
  });
  let exitErr = null;
  const exited = new Promise((resolve) => {
    proc.on('error', (err) => {
      exitErr = err;
      resolve();
    });
    proc.on('close', (code) => {
      if (code !== 0 && !exitErr) exitErr = new Error(`ffmpeg exited with ${code}:\n${stderr.trim()}`);
      resolve();
    });
  });
  proc.stdin.on('error', () => {}); // surfaced through exitErr
  let n = 0;
  return {
    kind: 'video',
    path: file,
    async write(data) {
      if (exitErr) throw exitErr;
      n++;
      if (!proc.stdin.write(data)) {
        await Promise.race([new Promise((resolve) => proc.stdin.once('drain', resolve)), exited]);
      }
    },
    async close() {
      proc.stdin.end();
      await exited;
      if (exitErr) throw exitErr;
      return { count: n };
    },
    async abort() {
      proc.stdin.destroy();
      proc.kill('SIGKILL');
      await exited;
      fs.rmSync(file, { force: true });
    },
    get count() {
      return n;
    },
  };
}
