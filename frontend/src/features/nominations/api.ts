import { apiRequest, apiRequestBlob } from '../../lib/api/client';
import {
  AdministrativeInstructionDiagnosticsSchema,
  NominationListResponseSchema,
  NominationSchema,
  NominationClientSchema,
  SofTimesheetResponseSchema,
  type NominationListSearch,
  type NominationListResponse,
  type NominationCreateInput,
  type NominationUpdateInput,
  type NominationStatusTransition,
  type NominationClient,
  type NominationClientCreate,
  type NominationClientUpdate,
  type Nomination,
  type SofTimesheetInput,
  type SofTimesheetResponse,
} from '@portlog/schemas';
import { z } from 'zod';
import { activeList } from './activeList';

export const nominationsApi = {
  list: async (q: Partial<NominationListSearch>): Promise<NominationListResponse> => {
    const params = new URLSearchParams();
    if (import.meta.env.VITE_BETA_REVISION && q.scope === 'active' && !q.status) {
      return activeList(q, nominationsApi.list);
    }
    if (q.scope && !import.meta.env.VITE_BETA_REVISION) params.set('scope', q.scope);
    if (q.status) params.set('status', q.status);
    if (q.portId) params.set('portId', q.portId);
    if (q.country) params.set('country', q.country);
    if (q.shipParticularId) params.set('shipParticularId', q.shipParticularId);
    // Already `YYYY-MM-DD`; the API coerces to Date server-side.
    if (q.dateFrom) params.set('dateFrom', q.dateFrom);
    if (q.dateTo) params.set('dateTo', q.dateTo);
    if (q.search) params.set('search', q.search);
    if (q.page) params.set('page', String(q.page));
    if (q.pageSize) params.set('pageSize', String(q.pageSize));
    const raw = await apiRequest<unknown>(`/nominations?${params.toString()}`);
    return NominationListResponseSchema.parse(raw);
  },

  get: async (id: string): Promise<Nomination> => {
    const raw = await apiRequest<unknown>(`/nominations/${id}`);
    return NominationSchema.parse(raw);
  },

  create: async (body: NominationCreateInput): Promise<Nomination> => {
    const raw = await apiRequest<unknown>('/nominations', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return NominationSchema.parse(raw);
  },

  update: async (id: string, body: NominationUpdateInput): Promise<Nomination> => {
    const raw = await apiRequest<unknown>(`/nominations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return NominationSchema.parse(raw);
  },

  transition: async (id: string, body: NominationStatusTransition): Promise<Nomination> => {
    const raw = await apiRequest<unknown>(`/nominations/${id}/transition`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return NominationSchema.parse(raw);
  },

  listClients: async (nominationId: string): Promise<NominationClient[]> => {
    const raw = await apiRequest<unknown>(`/nominations/${nominationId}/clients`);
    return z.array(NominationClientSchema).parse(raw);
  },

  addClient: async (
    nominationId: string,
    data: NominationClientCreate,
  ): Promise<NominationClient> => {
    const raw = await apiRequest<unknown>(`/nominations/${nominationId}/clients`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return NominationClientSchema.parse(raw);
  },

  updateClient: async (
    nominationId: string,
    clientId: string,
    data: NominationClientUpdate,
  ): Promise<NominationClient> => {
    const raw = await apiRequest<unknown>(`/nominations/${nominationId}/clients/${clientId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return NominationClientSchema.parse(raw);
  },

  removeClient: async (nominationId: string, clientId: string): Promise<void> => {
    await apiRequest<unknown>(`/nominations/${nominationId}/clients/${clientId}`, {
      method: 'DELETE',
    });
  },

  nominationInstructionsDocx: (nominationId: string): Promise<Blob> =>
    apiRequestBlob(`/nominations/${nominationId}/nomination-instructions.docx`),

  nominationInstructionsPreview: (
    nominationId: string,
    kind: 'operational' | 'administrative',
  ): Promise<Blob> =>
    apiRequestBlob(
      `/nominations/${nominationId}/${kind === 'administrative' ? 'administrative-' : ''}nomination-instructions.pdf`,
    ),

  administrativeNominationInstructionsDocx: (nominationId: string): Promise<Blob> =>
    apiRequestBlob(`/nominations/${nominationId}/administrative-nomination-instructions.docx`),

  administrativeInstructionDiagnostics: async (nominationId: string) =>
    AdministrativeInstructionDiagnosticsSchema.parse(
      await apiRequest<unknown>(
        `/nominations/${nominationId}/administrative-nomination-instructions/diagnostics`,
      ),
    ),

  updateCargo: async (
    nominationId: string,
    body: import('@portlog/schemas').NominationCargoUpdateInput,
  ): Promise<{ estimatesVersion: number; updatedAt: string }> =>
    apiRequest(`/nominations/${nominationId}/cargo-update`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  updateParcels: async (nominationId: string, parcels: unknown[]): Promise<void> => {
    await apiRequest<unknown>(`/nominations/${nominationId}/parcels`, {
      method: 'PATCH',
      body: JSON.stringify({ parcels }),
    });
  },

  getSof: async (nominationId: string): Promise<SofTimesheetResponse> => {
    const raw = await apiRequest<unknown>(`/nominations/${nominationId}/sof`);
    return SofTimesheetResponseSchema.parse(raw);
  },

  saveSof: async (nominationId: string, body: SofTimesheetInput): Promise<SofTimesheetResponse> => {
    const raw = await apiRequest<unknown>(`/nominations/${nominationId}/sof`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    return SofTimesheetResponseSchema.parse(raw);
  },
};
