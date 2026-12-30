import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startNexoraServer } from '@nexora/server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;

async function createWindow() {
  const port = Number(process.env.NEXORA_PORT || 4242);
  await startNexoraServer(port, process.cwd());

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    title: 'NEXORA AI ENGINEER',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

ipcMain.handle('nexora:select-folder', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('nexora:save-artifact-as', async (_event, sourcePath: string, defaultFilename: string) => {
  if (!mainWindow) return { saved: false, error: 'Window not ready' };
  try {
    await fs.access(sourcePath);
  } catch {
    return { saved: false, error: 'Source artifact file is missing on disk.' };
  }
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultFilename,
  });
  if (res.canceled || !res.filePath) return { saved: false, canceled: true };
  await fs.copyFile(sourcePath, res.filePath);
  return { saved: true, destination: res.filePath };
});

ipcMain.handle('nexora:reveal-in-finder', async (_event, targetPath: string) => {
  try {
    await fs.access(targetPath);
    shell.showItemInFolder(targetPath);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('nexora:open-path', async (_event, targetPath: string) => {
  try {
    await fs.access(targetPath);
    await shell.openPath(targetPath);
    return true;
  } catch {
    return false;
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
