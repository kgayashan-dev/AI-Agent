import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('nexoraDesktop', {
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
