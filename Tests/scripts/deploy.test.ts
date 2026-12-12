import { describe, expect, it } from 'vitest';
import { formatStep, planDeploy } from '../../scripts/deploy-test-instance.mjs';

describe('planDeploy', () => {
  it('fresh instance → core steps before trip steps', () => {
    expect(planDeploy({ installed: {} })).toEqual([
      'upload-core', 'activate-core', 'config-core', 'upload-trip', 'activate-trip', 'config-trip',
    ]);
  });

  it('redeploy keeps both plugins active and the secret set', () => {
    const steps = planDeploy({ installed: { 'trek-packlist': { active: true }, 'trek-packlist-trip': { active: true } } });
    expect(steps).toEqual([
      'upload-core', 'activate-core', 'config-core', 'upload-trip', 'activate-trip', 'config-trip',
    ]);
  });
});

describe('formatStep', () => {
  it('never logs the secret', () => {
    const line = formatStep('config-core', { bridgeSecret: 'super-secret-value' });
    expect(line).not.toContain('super-secret-value');
    expect(line).toContain('config-core');
  });
});
