import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import fs from 'node:fs/promises';
import { GpuInfo, HardwareProfile, RuntimeAvailability } from '../types.js';

const execAsync = promisify(exec);

async function tryCmd(cmd: string, timeoutMs = 4000): Promise<string | null> {
  try {
    const { stdout } = await execAsync(cmd, { timeout: timeoutMs });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function detectGpu(platform: NodeJS.Platform, totalRamGB: number): Promise<GpuInfo> {
  if (platform === 'darwin') {
    const sp = await tryCmd('system_profiler SPDisplaysDataType');
    const modelMatch = sp?.match(/Chipset Model:\s*(.+)/);
    const coresMatch = sp?.match(/Total Number of Cores:\s*(\d+)/);
    const metalMatch = sp?.match(/Metal Support:\s*(.+)/);
    const name = modelMatch?.[1]?.trim() || os.cpus()[0]?.model || 'Apple GPU';
    const isAppleSilicon = process.arch === 'arm64' || name.toLowerCase().includes('apple');
    return {
      vendor: isAppleSilicon ? 'apple' : 'unknown',
      name,
      vramGB: isAppleSilicon ? Math.round(totalRamGB * 0.75 * 10) / 10 : null,
      unifiedMemory: isAppleSilicon,
      cores: coresMatch ? Number(coresMatch[1]) : undefined,
      acceleration: metalMatch || isAppleSilicon ? ['metal', 'cpu'] : ['cpu'],
    };
  }

  const nvidia = await tryCmd('nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits');
  if (nvidia) {
    const [name, vramMb] = nvidia.split('\n')[0].split(',').map((s) => s.trim());
    return {
      vendor: 'nvidia',
      name: name || 'NVIDIA GPU',
      vramGB: vramMb ? Math.round((Number(vramMb) / 1024) * 10) / 10 : null,
      unifiedMemory: false,
      acceleration: ['cuda', 'cpu'],
    };
  }

  const rocm = await tryCmd('rocm-smi --showproductname');
  if (rocm) {
    return {
      vendor: 'amd',
      name: 'AMD Radeon/Instinct GPU',
      vramGB: null,
      unifiedMemory: false,
      acceleration: ['rocm', 'cpu'],
    };
  }

  return {
    vendor: 'unknown',
    name: 'CPU Fallback',
    vramGB: null,
    unifiedMemory: false,
    acceleration: ['cpu'],
  };
}

async function detectDiskFreeGB(targetPath: string): Promise<number> {
  try {
    const stat = await fs.statfs(targetPath);
    const bytes = Number(stat.bavail) * Number(stat.bsize);
    return Math.round((bytes / 1024 ** 3) * 10) / 10;
  } catch {
    return 0;
  }
}

async function detectRuntimes(): Promise<RuntimeAvailability> {
  const [python, node, dotnet, git, docker, ollama, llamaCpp, mlx, playwrightCheck, vscode] =
    await Promise.all([
      tryCmd('python3 --version || python --version'),
      tryCmd('node --version'),
      tryCmd('dotnet --version'),
      tryCmd('git --version'),
      tryCmd('docker --version'),
      tryCmd('ollama --version'),
      tryCmd('llama-cli --version || llama-server --version'),
      tryCmd('python3 -c "import mlx_lm; print(mlx_lm.__version__)"'),
      tryCmd('npx --no-install playwright --version'),
      tryCmd('which code'),
    ]);

  return {
    python,
    node,
    dotnet,
    git,
    docker,
    ollama,
    llamaCpp,
    mlx,
    playwright: Boolean(playwrightCheck),
    vscode: Boolean(vscode),
  };
}

async function checkOllamaServer(): Promise<{ running: boolean; models: string[] }> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return { running: false, models: [] };
    const json = (await res.json()) as { models?: Array<{ name: string }> };
    return {
      running: true,
      models: (json.models || []).map((m) => m.name),
    };
  } catch {
    return { running: false, models: [] };
  }
}

async function checkOnline(): Promise<boolean> {
  try {
    const res = await fetch('https://huggingface.co', {
      method: 'HEAD',
      signal: AbortSignal.timeout(2500),
    });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

export async function analyzeHardware(workspacePath = process.cwd()): Promise<HardwareProfile> {
  const platform = os.platform();
  const totalRamGB = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const freeRamGB = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
  const cpus = os.cpus();

  let osVersion = os.release();
  if (platform === 'darwin') {
    const ver = await tryCmd('sw_vers -productVersion');
    if (ver) osVersion = `macOS ${ver}`;
  }

  const [gpu, diskFreeGB, runtimes, ollamaInfo, online] = await Promise.all([
    detectGpu(platform, totalRamGB),
    detectDiskFreeGB(workspacePath),
    detectRuntimes(),
    checkOllamaServer(),
    checkOnline(),
  ]);

  let recommendedTier: HardwareProfile['recommendedTier'] = 'compact';
  const effectiveMem = gpu.unifiedMemory ? totalRamGB : Math.max(totalRamGB, gpu.vramGB || 0);
  if (effectiveMem >= 64) recommendedTier = 'server';
  else if (effectiveMem >= 32) recommendedTier = 'workstation';
  else if (effectiveMem >= 16) recommendedTier = 'standard';

  return {
    os: platform,
    osVersion,
    arch: os.arch(),
    cpuModel: cpus[0]?.model || 'Unknown CPU',
    cpuCores: cpus.length,
    totalRamGB,
    freeRamGB,
    diskFreeGB,
    gpu,
    runtimes,
    online,
    ollamaRunning: ollamaInfo.running,
    installedOllamaModels: ollamaInfo.models,
    recommendedTier,
  };
}
