// CommonJS on purpose (.cts): a sandboxed preload script cannot be an ES module.
import { contextBridge, ipcRenderer } from 'electron';

const port = Number(process.argv.find((a) => a.startsWith('--nexora-port='))?.split('=')[1]) || 4242;

contextBridge.exposeInMainWorld('nexoraDesktop', {
  port,
  selectFolder: () => ipcRenderer.invoke('nexora:select-folder') as Promise<string | null>,
  saveArtifactAs: (sourcePath: string, defaultFilename: string) =>
    ipcRenderer.invoke('nexora:save-artifact-as', sourcePath, defaultFilename) as Promise<{
      saved: boolean;
      canceled?: boolean;
      destination?: string;
      error?: string;
    }>,
  revealInFinder: (targetPath: string) =>
    ipcRenderer.invoke('nexora:reveal-in-finder', targetPath) as Promise<boolean>,
  openPath: (targetPath: string) =>
    ipcRenderer.invoke('nexora:open-path', targetPath) as Promise<boolean>,
});
