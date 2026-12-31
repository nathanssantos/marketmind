import type { Details, RenderProcessGoneDetails } from 'electron';
import * as electron from 'electron';
import { DEBUG_STARTUP } from './debugLog';

const { app } = electron;

const SEPARATOR = '[Main] ═══════════════════════════════════════════════════════════';
const GPU_OR_DEBUGGER_CRASH_EXIT_CODE = 5;

export const logRendererCrash = (details: RenderProcessGoneDetails): void => {
  const crashDumpsDir = app.getPath('crashDumps');
  console.error(SEPARATOR);
  console.error('[Main] RENDERER PROCESS CRASH DETECTED');
  console.error(SEPARATOR);
  console.error('[Main] Reason:', details.reason);
  console.error('[Main] Exit Code:', details.exitCode);
  console.error('[Main] Timestamp:', new Date().toISOString());
  console.error('[Main] Platform:', process.platform);
  console.error('[Main] Electron:', process.versions.electron);
  console.error('[Main] Chrome:', process.versions.chrome);
  console.error('[Main] Node:', process.versions.node);
  console.error('[Main] V8:', process.versions.v8);
  console.error('[Main] Crash Dumps Dir:', crashDumpsDir);
  console.error('[Main] Memory Usage:', JSON.stringify(process.memoryUsage(), null, 2));
  console.error('[Main] Process Uptime:', process.uptime().toFixed(2), 'seconds');
  console.error(SEPARATOR);

  if (details.exitCode !== GPU_OR_DEBUGGER_CRASH_EXIT_CODE) return;
  console.error('[Main] Exit code 5 typically indicates:');
  console.error('[Main]   - SIGTRAP on macOS (debugger/GPU issues)');
  console.error('[Main]   - Access violation or GPU driver crash');
  console.error('[Main]   - WebGL context lost or corrupted');
  console.error('[Main] Check crash dumps at:', crashDumpsDir);
};

export const logChildProcessGone = (details: Details): void => {
  console.error(SEPARATOR);
  console.error('[Main] CHILD PROCESS GONE');
  console.error(SEPARATOR);
  console.error('[Main] Type:', details.type);
  console.error('[Main] Reason:', details.reason);
  console.error('[Main] Exit Code:', details.exitCode);
  if (details.serviceName) console.error('[Main] Service Name:', details.serviceName);
  if (details.name) console.error('[Main] Name:', details.name);
  console.error(SEPARATOR);
};

export const logGpuInfo = (): void => {
  if (!DEBUG_STARTUP) return;
  console.log(SEPARATOR);
  console.log('[Main] GPU FEATURE STATUS');
  console.log(SEPARATOR);
  Object.entries(app.getGPUFeatureStatus()).forEach(([feature, status]) => {
    console.log(`[Main] ${feature}: ${status}`);
  });
  console.log(SEPARATOR);
};
