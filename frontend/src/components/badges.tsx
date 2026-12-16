import { shiftStatusLabel, stockLabel } from '../lib/format';
import type { Role, ShiftStatus, StockStatus } from '../lib/types';
import { Badge } from './ui';

export const StockBadge = ({ status }: { status: StockStatus }) => (
  <Badge tone={status === 'NORMAL' ? 'green' : status === 'LOW_STOCK' ? 'amber' : 'red'}>{stockLabel[status]}</Badge>
);

const shiftTone = { SCHEDULED: 'blue', ACTIVE: 'green', CLOSED: 'amber', RECONCILED: 'slate', CANCELLED: 'red' } as const;
export const ShiftBadge = ({ status }: { status: ShiftStatus }) => <Badge tone={shiftTone[status]}>{shiftStatusLabel[status]}</Badge>;

export const ActiveBadge = ({ active }: { active: boolean }) => <Badge tone={active ? 'green' : 'slate'}>{active ? 'Active' : 'Inactive'}</Badge>;

export const PumpBadge = ({ status }: { status: 'ACTIVE' | 'OUT_OF_SERVICE' }) => (
  <Badge tone={status === 'ACTIVE' ? 'green' : 'red'}>{status === 'ACTIVE' ? 'Active' : 'Out of service'}</Badge>
);

const roleTone = { OWNER: 'orange', MANAGER: 'blue', ATTENDANT: 'slate' } as const;
export const RoleBadge = ({ role }: { role: Role }) => <Badge tone={roleTone[role]}>{role.charAt(0) + role.slice(1).toLowerCase()}</Badge>;
