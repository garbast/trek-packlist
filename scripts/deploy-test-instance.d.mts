export type DeployStep =
  | 'upload-core' | 'activate-core' | 'config-core'
  | 'upload-trip' | 'activate-trip' | 'config-trip';

export function planDeploy(state?: unknown): DeployStep[];
export function formatStep(step: DeployStep, config?: Record<string, unknown>): string;
