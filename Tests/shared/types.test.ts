import { describe, expectTypeOf, it } from 'vitest';
import type { BridgeError, ExportApi, MemberOverview, PackViewResult } from '../../src/shared/types';

// Enforced by `npm run typecheck`: exports return errors as values, so callers must handle BridgeError.
describe('ExportApi contract', () => {
  it('every export resolves to its result or a BridgeError', () => {
    expectTypeOf<ReturnType<ExportApi['tripOverview']>>().toEqualTypeOf<
      Promise<{ members: MemberOverview[] } | BridgeError>
    >();
    expectTypeOf<ReturnType<ExportApi['packView']>>().toEqualTypeOf<Promise<PackViewResult | BridgeError>>();
    expectTypeOf<ReturnType<ExportApi['assignableLists']>>().toEqualTypeOf<
      Promise<Array<{ id: string; name: string; ownerName: string }> | BridgeError>
    >();
    expectTypeOf<ReturnType<ExportApi['assignList']>>().toEqualTypeOf<Promise<{ ok: true } | BridgeError>>();
    expectTypeOf<ReturnType<ExportApi['setPacked']>>().toEqualTypeOf<Promise<{ ok: true } | BridgeError>>();
  });
});
