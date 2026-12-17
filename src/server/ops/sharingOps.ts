import { z } from 'zod';
import { defineOp } from '../http/ops';
import { createShareCode, leaveShare, listShares, redeemCode, revokeGrant } from '../sharing/sharingService';

export const sharingOps = [
  defineOp(
    'createShareCode',
    z.object({ resourceType: z.enum(['list', 'closet']), resourceId: z.string().min(1) }),
    (input, oc) => createShareCode(oc, input),
  ),
  defineOp('redeemCode', z.object({ code: z.string().max(100) }), (input, oc) => redeemCode(oc, input)),
  defineOp('listShares', z.object({}).optional(), (_input, oc) => listShares(oc)),
  defineOp(
    'leaveShare',
    z.object({ resourceType: z.enum(['list', 'closet']), resourceId: z.string().min(1) }),
    (input, oc) => leaveShare(oc, input),
  ),
  defineOp('revokeGrant', z.object({ grantId: z.string().min(1) }), (input, oc) => revokeGrant(oc, input)),
];
