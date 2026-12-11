import { normalizePhone } from '../common/phone.js';
import type { Tx } from '../database/prisma.service.js';

/**
 * Find-or-create a customer by normalized phone inside an organization.
 * Without a phone we can't dedupe safely, so we don't create one.
 */
export async function resolveCustomer(
  tx: Tx,
  organizationId: string,
  input: { name: string; phone: string | null; email: string | null },
): Promise<string | null> {
  const phone = normalizePhone(input.phone);
  if (!phone) return null;
  const existing = await tx.customer.findUnique({ where: { organizationId_phone: { organizationId, phone } } });
  if (existing) {
    if (!existing.email && input.email) await tx.customer.update({ where: { id: existing.id }, data: { email: input.email } });
    return existing.id;
  }
  const created = await tx.customer.upsert({
    where: { organizationId_phone: { organizationId, phone } },
    create: { organizationId, phone, name: input.name, email: input.email },
    update: {},
  });
  return created.id;
}
