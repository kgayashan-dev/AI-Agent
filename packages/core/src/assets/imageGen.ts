import { HardwareProfile } from '../types.js';

export interface ImageGenerationRequest {
  prompt: string;
  width: number;
  height: number;
  outputPath: string;
  style?: string;
}

export interface ImageGenerationResult {
  ok: boolean;
  filePath?: string;
  provider: string;
  isPlaceholder: boolean;
  error?: string;
}

export interface ImageGenerationProvider {
  readonly id: string;
  readonly name: string;
  isAvailable(): Promise<boolean>;
  generate(req: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

export function evaluateImageGenHardware(hw: HardwareProfile): {
  canRunLocalDiffusion: boolean;
  recommendation: string;
} {
  if (hw.totalRamGB < 24) {
    return {
      canRunLocalDiffusion: false,
      recommendation: `Detected ${hw.totalRamGB} GB RAM (${hw.gpu.name}). Running local diffusion alongside a 7B coding LLM would exceed 16 GB unified memory; use local SVG illustrations or cached/approved stock assets.`,
    };
  }
  return {
    canRunLocalDiffusion: true,
    recommendation: `Hardware (${hw.totalRamGB} GB RAM) can run local image generation models when explicitly installed.`,
  };
}
