import { Schema } from 'mongoose';
import { tenantStorage } from '../../common/middleware/tenant.storage';

export function tenantPlugin(schema: Schema) {
  const addTenantFilter = function (this: any, next?: any) {
    const store = tenantStorage.getStore();
    if (store && store.companyId) {
      if (this.where) {
        this.where({ companyId: store.companyId });
      }
    }
    if (next) next();
  };

  // Query middlewares
  schema.pre('find', addTenantFilter);
  schema.pre('findOne', addTenantFilter);
  schema.pre('count', addTenantFilter);
  schema.pre('countDocuments' as any, addTenantFilter);
  schema.pre('update', addTenantFilter);
  schema.pre('updateOne', addTenantFilter);
  schema.pre('updateMany', addTenantFilter);
  schema.pre('findOneAndRemove', addTenantFilter);
  schema.pre('findOneAndDelete', addTenantFilter);
  schema.pre('findOneAndUpdate', addTenantFilter);

  // Aggregate middleware
  schema.pre('aggregate', function (this: any, next: any) {
    const store = tenantStorage.getStore();
    if (store && store.companyId) {
      this.pipeline().unshift({ $match: { companyId: store.companyId } });
    }
    if (next) next();
  });

  // Document middleware for save (to auto-inject companyId)
  schema.pre('save', function (this: any, next: any) {
    const store = tenantStorage.getStore();
    if (store && store.companyId && !this.companyId) {
      this.companyId = store.companyId;
    }
    next();
  });
}
