import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/chromium-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

export function findChrome() {
  const hit = CANDIDATES.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('No Chromium found. Set CHROME_PATH to a Chrome/Chromium binary.');
  return hit;
}

/**
 * Headless shell (the headless-only Chromium build) runs in Chrome's older
 * headless mode; full Chrome/Chromium runs the new one. ARTKIT_HEADLESS=shell
 * or =new overrides the guess.
 */
function headlessMode(executablePath) {
  const forced = process.env.ARTKIT_HEADLESS;
  if (forced === 'shell') return 'shell';
  if (forced === 'new') return true;
  let real = executablePath;
  try {
    real = fs.realpathSync(executablePath);
  } catch {}
  return /headless/i.test(real) ? 'shell' : true;
}

export async function launchBrowser() {
  const executablePath = findChrome();
  return puppeteer.launch({
    executablePath,
    headless: headlessMode(executablePath),
    // The renderer sets the viewport itself, on its own DevTools session.
    defaultViewport: null,
    protocolTimeout: 600_000,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--mute-audio',
      '--force-color-profile=srgb',
      '--font-render-hinting=none',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--autoplay-policy=no-user-gesture-required',
      // Software WebGL (SwiftShader through ANGLE): there's no GPU in the container.
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
    ],
  });
}
