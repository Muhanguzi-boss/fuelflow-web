// Decimal values arrive from the API as strings (exact); convert with Number() only for display.
export type Role = 'OWNER' | 'MANAGER' | 'ATTENDANT';
export type PaymentMethod = 'CASH' | 'MOBILE_MONEY' | 'CARD';
export type ShiftStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED' | 'RECONCILED' | 'CANCELLED';
export type StockStatus = 'NORMAL' | 'LOW_STOCK' | 'EMPTY';
export type NotificationType = 'LOW_STOCK' | 'FUEL_DELIVERY' | 'SHIFT_STARTED' | 'SHIFT_ENDED' | 'SHIFT_RECONCILIATION' | 'SALE_RECORDED';

export interface User {
  id: string;
  fullName: string;
  username: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}
export interface StaffLite {
  id: string;
  fullName: string;
  username: string;
  role: Role;
}
export interface FuelType {
  id: string;
  name: string;
  code: string;
  currentUnitPrice: string;
  isActive: boolean;
}
export interface Tank {
  id: string;
  name: string;
  fuelTypeId: string;
  fuelType: { id: string; name: string; code: string; isActive: boolean };
  capacityLitres: string;
  currentQuantityLitres: string;
  lowStockThresholdLitres: string;
  isActive: boolean;
  stockStatus: StockStatus;
  fillPercent: number;
}
export interface Pump {
  id: string;
  pumpNumber: number;
  tankId: string;
  tankName: string;
  fuelTypeId: string;
  status: 'ACTIVE' | 'OUT_OF_SERVICE';
  availableLitres: string;
  fuelType: { id: string; name: string; code: string; currentUnitPrice: string; isActive: boolean };
}
export interface Supplier {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  isActive: boolean;
}
export interface Delivery {
  id: string;
  quantityLitres: string;
  unitCost: string;
  totalCost: string;
  invoiceReference: string;
  deliveredAt: string;
  supplier: { id: string; name: string };
  tank: { id: string; name: string };
  fuelType: { id: string; name: string };
  recordedBy: { id: string; fullName: string };
}
export interface Sale {
  id: string;
  saleReference: string;
  shiftId: string;
  quantityLitres: string;
  unitPriceAtSale: string;
  totalAmount: string;
  paymentMethod: PaymentMethod;
  soldAt: string;
  pump: { id: string; pumpNumber: number };
  fuelType: { id: string; name: string; code: string };
  attendant: { id: string; fullName: string };
}
export interface Shift {
  id: string;
  status: ShiftStatus;
  scheduledStartAt: string;
  scheduledEndAt: string;
  startedAt: string | null;
  endedAt: string | null;
  openingMeterReading: string | null;
  closingMeterReading: string | null;
  totalLitresSold: string;
  totalSalesAmount: string;
  salesCount: number;
  meterLitres: string | null;
  litresDiscrepancy: string | null;
  attendant: { id: string; fullName: string; username: string };
  assignedBy: { id: string; fullName: string };
  reconciliation: null | {
    reconciledBy: { id: string; fullName: string };
    reconciledAt: string;
    reconciliationNote: string | null;
    meterLitres: string;
    recordedLitres: string;
    litresDiscrepancy: string;
    recordedAmount: string;
  };
}
export interface ShiftDetail extends Shift {
  sales: (Sale & { pump: { pumpNumber: number }; fuelType: { name: string } })[];
  breakdown: {
    byFuelType: { fuelType: string; litres: string; amount: string; count: number }[];
    byPaymentMethod: { paymentMethod: PaymentMethod; amount: string; count: number }[];
  };
}
export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  isRead: boolean;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: string;
  readAt: string | null;
}
export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface Paged<T, M = unknown> {
  data: T[];
  meta: PageMeta & M;
}
