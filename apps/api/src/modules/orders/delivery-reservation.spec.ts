import {
  OrderType as DbOrderType,
  Prisma,
  UserRole as DbUserRole,
} from '@prisma/client';
import { OrderType, UserRole } from '@snapdine/types';

// Module 13 (delivery) is not built yet, but its data model is reserved so
// it can be added without a breaking migration. These tests fail if someone
// removes the reservation. See docs/roadmap/module-13-delivery.md.
describe('Delivery reservation (Module 13)', () => {
  it('keeps DELIVERY in the order type enum, in the DB and the shared types', () => {
    expect(DbOrderType.DELIVERY).toBe('DELIVERY');
    expect(OrderType.DELIVERY).toBe('DELIVERY');
    expect(Object.values(DbOrderType).sort()).toEqual(
      Object.values(OrderType).sort(),
    );
  });

  it('keeps the delivery-address-shaped fields on Order', () => {
    const fields = Object.values(Prisma.OrderScalarFieldEnum);
    expect(fields).toEqual(
      expect.arrayContaining([
        'orderType',
        'tableId',
        'deliveryAddressLine1',
        'deliveryAddressLine2',
        'deliveryCity',
        'deliveryPostalCode',
        'deliveryLat',
        'deliveryLng',
        'deliveryFee',
      ]),
    );
  });

  it('keeps the CUSTOMER role reserved for named customer accounts', () => {
    expect(DbUserRole.CUSTOMER).toBe('CUSTOMER');
    expect(UserRole.CUSTOMER).toBe('CUSTOMER');
  });
});
