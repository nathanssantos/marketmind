import type { BrowserWindow as BrowserWindowType } from 'electron';
import * as electron from 'electron';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  setupAppHandlers,
  setupNotificationHandlers,
  setupUpdateIpcHandlers,
  setupWindowHandlers,
} from './ipcHandlers';
import { createChartWindow, getChartWindowIds } from './chartWindows';
import { debugLog } from './debugLog';
import { startDisplaySleepBlocker, stopDisplaySleepBlocker } from './displaySleepBlocker';
import { startMemoryMonitor, stopMemoryMonitor } from './memoryMonitor';
import { logChildProcessGone, logGpuInfo, logRendererCrash } from './processDiagnostics';
import { rendererUrl, rendererWebPreferences, setRendererTarget, toggleDevToolsOnShortcut } from './rendererTarget';
import { withoutTrailingSlashes } from './urls';
import { UpdateManager } from './services/UpdateManager';
import { windowStateManager } from './services/WindowStateManager';
import { resolveBootMode } from './embedded/bootMode';
import { discoverDevBackendUrl } from './embedded/devBackend';
import { BootWindow } from './embedded/BootWindow';
import { startEmbeddedStack, type EmbeddedStack } from './embedded/bootstrap';
import { resolveEmbeddedResources } from './embedded/resources';
import type { SecretCipher } from './embedded/secrets';

const { app, BrowserWindow, crashReporter, dialog, safeStorage, shell } = electron;

const userDataDirOverride = process.env['MM_USER_DATA_DIR'];
if (userDataDirOverride) app.setPath('userData', userDataDirOverride);

const DEV_BACKEND_WAIT_MS = 30_000;
const RELOAD_AFTER_CRASH_DELAY_MS = 1000;
const RELOADABLE_CRASH_REASONS: ReadonlySet<string> = new Set(['crashed', 'oom', 'killed']);
const BOOT_FAILURE_BUTTONS = { openLogs: 0, retry: 1, quit: 2 } as const;

app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
app.commandLine.appendSwitch('disable-gpu-driver-bug-workarounds');
app.commandLine.appendSwitch('force-gpu-mem-available-mb', '1024');
app.commandLine.appendSwitch('gpu-rasterization-msaa-sample-count', '0');

crashReporter.start({
  productName: 'MarketMind',
  submitURL: '',
  uploadToServer: false,
  ignoreSystemCrashHandler: false,
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const getIconPath = (): string => {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'icon.png');
  }
  return join(__dirname, '../../build/icon.png');
};

const MIN_WINDOW_SIZE = { width: 320, height: 600 } as const;

let mainWindow: BrowserWindowType | null = null;
let updateManager: UpdateManager | null = null;
let embeddedStack: EmbeddedStack | null = null;
let embeddedStackStopped = false;

const createWindow = (): void => {
  debugLog('Creating main window...');

  const windowState = windowStateManager.getState();

  const windowOptions: electron.BrowserWindowConstructorOptions = {
    width: windowState.width,
    height: windowState.height,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    show: false,
    icon: getIconPath(),
    webPreferences: rendererWebPreferences(),
  };

  if (windowState.x !== undefined) windowOptions.x = windowState.x;
  if (windowState.y !== undefined) windowOptions.y = windowState.y;

  mainWindow = new BrowserWindow(windowOptions);
  debugLog('BrowserWindow created');

  windowStateManager.manage(mainWindow);

  mainWindow.once('ready-to-show', () => {
    debugLog('Window ready to show');
    mainWindow?.show();
  });

  debugLog('Renderer URL:', rendererUrl(''));
  void mainWindow.loadURL(rendererUrl(''));

  toggleDevToolsOnShortcut(mainWindow.webContents);

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logRendererCrash(details);
    if (!RELOADABLE_CRASH_REASONS.has(details.reason) || !mainWindow || mainWindow.isDestroyed()) return;
    console.log('[Main] Attempting to reload window after crash...');
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
    }, RELOAD_AFTER_CRASH_DELAY_MS);
  });

  mainWindow.webContents.on('unresponsive', () => {
    console.warn('[Main] Renderer process became unresponsive');
  });

  mainWindow.webContents.on('responsive', () => {
    console.log('[Main] Renderer process is responsive again');
  });

  mainWindow.webContents.on('console-message', (event) => {
    if (event.level === 'warning' || event.level === 'error') {
      console.log(`[Renderer ${event.level}] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[Main] Page failed to load:', { errorCode, errorDescription, validatedURL });
  });

  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('[Main] Preload script error:', { preloadPath, error });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    updateManager?.stopAutoCheckInterval();
    updateManager = null;
  });

  debugLog('Initializing UpdateManager...');
  try {
    updateManager = new UpdateManager(mainWindow);
    debugLog('UpdateManager initialized successfully');
    debugLog('Setting up update IPC handlers...');
    setupUpdateIpcHandlers(() => updateManager);
    debugLog('Update setup complete');
  } catch (error) {
    console.error('Error initializing UpdateManager:', error);
  }
};

const safeStorageCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (cipher) => safeStorage.decryptString(cipher),
};

const bootEmbeddedStack = async (): Promise<EmbeddedStack | null> => {
  const resources = resolveEmbeddedResources({
    resourcesPath: process.resourcesPath,
    appRoot: join(__dirname, '../..'),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    override: process.env['MM_RESOURCES_DIR'],
  });
  const bootWindow = BootWindow.open(app.getLocale());
  const logsDir = join(app.getPath('userData'), 'data', 'logs');
  for (;;) {
    try {
      const stack = await startEmbeddedStack({
        userDataDir: app.getPath('userData'),
        appVersion: app.getVersion(),
        resources,
        cipher: safeStorageCipher,
        onStatus: (status) => bootWindow.setStatus(status),
        log: (line) => console.log(`[Embedded] ${line}`),
      });
      bootWindow.close();
      return stack;
    } catch (error) {
      console.error('[Embedded] Boot failed:', error);
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: 'MarketMind',
        message: 'MarketMind could not start its local database or trading engine.',
        detail: error instanceof Error ? error.message : String(error),
        buttons: ['Open logs', 'Retry', 'Quit'],
        defaultId: BOOT_FAILURE_BUTTONS.retry,
        cancelId: BOOT_FAILURE_BUTTONS.quit,
      });
      if (response === BOOT_FAILURE_BUTTONS.openLogs) {
        await shell.openPath(logsDir);
        continue;
      }
      if (response === BOOT_FAILURE_BUTTONS.retry) continue;
      bootWindow.close();
      app.quit();
      return null;
    }
  }
};

const connectRenderer = async (): Promise<boolean> => {
  const mode = resolveBootMode(process.env, process.argv);
  if (mode.kind === 'dev-server') {
    const backendUrl = await discoverDevBackendUrl({
      timeoutMs: process.env['NODE_ENV'] === 'test' ? 0 : DEV_BACKEND_WAIT_MS,
    });
    console.log(`[Main] Backend: ${backendUrl}`);
    setRendererTarget({ baseUrl: withoutTrailingSlashes(mode.rendererUrl), backendUrl });
    return true;
  }
  if (mode.kind === 'external-backend') {
    setRendererTarget({ baseUrl: mode.backendUrl, backendUrl: mode.backendUrl });
    return true;
  }
  embeddedStack = await bootEmbeddedStack();
  if (!embeddedStack) return false;
  setRendererTarget({ baseUrl: embeddedStack.backendUrl, backendUrl: embeddedStack.backendUrl });
  return true;
};

const initializeApp = async (): Promise<void> => {
  try {
    await app.whenReady();
    debugLog('App ready, setting up IPC handlers...');
    logGpuInfo();
    startMemoryMonitor();
    startDisplaySleepBlocker();
    setupWindowHandlers(createChartWindow, getChartWindowIds);
    setupNotificationHandlers();
    setupAppHandlers(() => embeddedStack);
    if (!(await connectRenderer())) return;
    debugLog('IPC handlers set up, creating window...');
    createWindow();
    debugLog('Window created');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  } catch (error) {
    console.error('Error during app initialization:', error);
  }
};

void initializeApp();

app.on('child-process-gone', (_event, details) => {
  logChildProcessGone(details);
});

app.on('gpu-info-update', () => {
  debugLog('[Main] GPU info updated');
  logGpuInfo();
});

process.on('uncaughtException', (error) => {
  console.error('[Main] Uncaught exception in main process:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[Main] Unhandled rejection at:', promise, 'reason:', reason);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopMemoryMonitor();
    app.quit();
  }
});

app.on('before-quit', (event) => {
  stopMemoryMonitor();
  stopDisplaySleepBlocker();
  if (!embeddedStack || embeddedStackStopped) return;
  event.preventDefault();
  const stack = embeddedStack;
  embeddedStack = null;
  void stack.stop()
    .catch((error: unknown) => console.error('[Embedded] Shutdown failed:', error))
    .finally(() => {
      embeddedStackStopped = true;
      app.quit();
    });
});
