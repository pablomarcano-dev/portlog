import { MantineProvider } from '@mantine/core';
import type { ServiceRequestListItem } from '@portlog/schemas';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ServiceRequestTable } from './ServiceRequestTable';

it('keeps the full service description, provider and status in each responsive row', () => {
  const request: ServiceRequestListItem = {
    id: '1917eca0-6df3-429a-85cd-874fa123ff52',
    correlative: 1,
    controlNumber: 'SN0001/26/ABC',
    branchCode: 'ABC',
    type: 'GENERAL',
    status: 'CANCELLED',
    serviceLabel: 'Transportation during the port call from the terminal to the crew hotel',
    supplierName: 'International Port Services and Logistics Company',
    vesselName: 'BLUE HORIZON',
    location: 'ANCHORAGE',
    scheduledAt: new Date('2026-11-20T22:00:00Z'),
    sentAt: null,
    physicalVoucherNo: null,
    actualCost: 1234,
    currency: 'USD',
    requestedBy: 'Operations',
  };
  const html = renderToStaticMarkup(
    <MantineProvider>
      <ServiceRequestTable items={[request]} isLoading={false} onRowClick={() => {}} />
    </MantineProvider>,
  );
  expect(html).toContain(request.serviceLabel);
  expect(html).toContain(request.supplierName);
  expect(html).toContain('Cancelled');
  expect(html).toContain('1234.00 USD');
  expect(html).not.toContain('data-line-clamp');
  expect(html).not.toContain('data-truncate');
});
