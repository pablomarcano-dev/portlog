import type { UserOperationalRole } from '@portlog/schemas';
import { CaptainContactModal } from './CaptainContactModal';
import { allEmailGroupsOptions } from '../../../components/master-data/directoryOptions';
import { contactsApi } from '../../../lib/api/master-data/contacts';
import { useState, useEffect, useRef } from 'react';
import {
  ActionIcon,
  Autocomplete,
  Button,
  Fieldset,
  Grid,
  Group,
  NumberInput,
  Select,
  Stack,
  Table,
  TagsInput,
  Textarea,
  TextInput,
  Tooltip,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { DatePickerInput } from '@mantine/dates';
import { useForm, Controller, useFieldArray } from 'react-hook-form';
import { zodResolver } from '../../../lib/zodResolver';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  NominationCreateSchema,
  vesselParticularsSchema,
  vesselProDataSchema,
  vesselOwnershipSchema,
  formatNominationNoticeSubject,
  resolveNominationReference,
  nominationCreateSubjectOverride,
} from '@portlog/schemas';
import type { NominationCreateInput } from '@portlog/schemas';
import { apiRequest } from '../../../lib/api/client';
import { EntityPicker } from '../../../components/master-data/EntityPicker';
import { EmailGroupPicker } from '../../../components/master-data/EmailGroupPicker';
import { ContactNamePicker } from '../../../components/master-data/ContactNamePicker';
import { NewClientModal } from './NewClientModal';
import { ClientNamePicker } from '../../../components/master-data/ClientNamePicker';
import { ParcelsFieldArray } from './ParcelsFieldArray';
import { NewShipParticularModal } from './NewShipParticularModal';
import { NewPortModal } from './NewPortModal';
import { NewPierModal } from './NewPierModal';

const NOMINATION_TYPE_OPTIONS = [
  { value: 'OWNERS_AGENTS_ONLY', label: "Owner's Agents" },
  { value: 'CHARTERERS_AGENTS_ONLY', label: "Charterer's Agents" },
];

// SN or OT series. Chosen on create, then locked — OT restricts parcels to OT products.
const NOMINATION_KIND_OPTIONS = [
  { value: 'SN', label: 'SN' },
  { value: 'OT', label: 'OT' },
];

function matchPort(
  ports: { id: string; name: string; abbreviation: string | null }[],
  name: string | null | undefined,
): string | null {
  if (!name) return null;
  const norm = name.toLowerCase().trim();
  return (
    ports.find(
      (p) =>
        p.name.toLowerCase() === norm ||
        p.abbreviation?.toLowerCase() === norm ||
        p.name.toLowerCase().includes(norm) ||
        norm.includes(p.name.toLowerCase()),
    )?.id ?? null
  );
}

// Client-type rows pre-populated on every new nomination. Operators can add
// any further types (predefined or custom) separately via "+ Add row".
const DEFAULT_CLIENT_TYPES = ['Charterer', 'Disponent Owner', 'Commercial Operator', 'Shipper'];

// Suggested types offered when adding a client row manually — the former
// defaults plus other common roles. Free text is still allowed.
const ADDITIONAL_CLIENT_TYPES = [
  'Head Owner',
  'Technical Operator',
  'Manning Agents',
  'Catering Agents',
  'Ship Management',
  'Hub Agents',
  'Administrative Agents',
  'Time Charter',
  'Receivers',
];

function legacyAgentValue(field: 'mic' | 'boarding', name: string | null | undefined) {
  const trimmed = name?.trim();
  return trimmed ? `legacy:${field}:${trimmed}` : null;
}

interface NominationFormProps {
  mode: 'create' | 'edit';
  nominationId?: string;
  defaultValues?: Partial<NominationCreateInput>;
  onSubmit: (vals: NominationCreateInput) => void;
  onDraftChange?: (values: Partial<NominationCreateInput>) => void;
  isSubmitting: boolean;
  isReadOnly?: boolean;
  /** Legacy/internal number, used only when there is no issued reference. */
  correlative?: number;
  /** Immutable issued reference; absent for legacy nominations and create previews. */
  businessReference?: string | null;
  /** Ensures the saved Charterer label remains visible when editing. */
  chartererOption?: { value: string; label: string } | null;
  masterContactOption?: { value: string; label: string } | null;
  routingOptions?: Partial<
    Record<
      'firstMessageGroupId' | 'secondMessageGroupId' | 'thirdMessageGroupId' | 'alwaysCopyGroupId',
      { value: string; label: string } | null
    >
  >;
  /** Keep saved location labels visible when they are outside the first catalog page. */
  opPortOption?: { value: string; label: string } | null;
  pierOption?: { value: string; label: string } | null;
  lastPortOption?: { value: string; label: string } | null;
  nextPortOption?: { value: string; label: string } | null;
}

export function NominationForm({
  mode,
  nominationId,
  defaultValues,
  onSubmit,
  isSubmitting,
  isReadOnly = false,
  correlative,
  businessReference: issuedBusinessReference,
  chartererOption,
  masterContactOption,
  onDraftChange,
  routingOptions,
  opPortOption,
  pierOption,
  lastPortOption,
  nextPortOption,
}: NominationFormProps) {
  const navigate = useNavigate();
  const [newShipModalOpen, setNewShipModalOpen] = useState(false);
  const [portModalTarget, setPortModalTarget] = useState<
    'opPortId' | 'lastPortId' | 'nextPortId' | null
  >(null);
  const [newPierModalOpen, setNewPierModalOpen] = useState(false);
  const [micAgentValue, setMicAgentValue] = useState<string | null>(() =>
    legacyAgentValue('mic', defaultValues?.mic),
  );
  const [boardingAgentValue, setBoardingAgentValue] = useState<string | null>(() =>
    legacyAgentValue('boarding', defaultValues?.boardingClerk),
  );

  const defaultClients =
    mode === 'create'
      ? DEFAULT_CLIENT_TYPES.map((type, i) => ({ type, name: '', sortOrder: i }))
      : [];

  const form = useForm<NominationCreateInput>({
    resolver: zodResolver(NominationCreateSchema),
    defaultValues: {
      nominationType: 'CHARTERERS_AGENTS_ONLY',
      kind: 'SN',
      mic: '',
      boardingClerk: '',
      mobileOnBoard: '',
      vesselVoyageNumber: '',
      parcels: [],
      nominationClients: defaultClients,
      ...defaultValues,
    },
  });

  const { register, handleSubmit, control, reset, formState, watch, setValue } = form;
  useEffect(() => {
    if (!onDraftChange) return;
    const subscription = form.watch(() => onDraftChange(form.getValues()));
    return () => subscription.unsubscribe();
  }, [form.watch, form.getValues, onDraftChange]);

  const {
    fields: clientFields,
    append: appendClient,
    remove: removeClient,
  } = useFieldArray({ control, name: 'nominationClients' });

  const masterContactId = watch('masterContactId');
  const [captainModalOpen, setCaptainModalOpen] = useState(false);
  const [captainSearch, setCaptainSearch] = useState('');
  const routingGroups = useQuery(allEmailGroupsOptions());
  const routingGroupOptions = new Map(
    (routingGroups.data ?? []).map((group) => [
      group.id,
      { value: group.id, label: `${group.name} (${group.memberCount})` },
    ]),
  );
  for (const option of Object.values(routingOptions ?? {}))
    if (option && !routingGroupOptions.has(option.value))
      routingGroupOptions.set(option.value, option);
  const captainContact = useQuery({
    queryKey: ['contacts', masterContactId],
    queryFn: () => contactsApi.get(masterContactId ?? ''),
    enabled: !!masterContactId,
  });
  const shipParticularId = watch('shipParticularId');
  const opPortId = watch('opPortId') ?? null;
  const branchId = watch('branchId');
  const previousBranchId = useRef(defaultValues?.branchId);
  const lastAutoMic = useRef<string | null>(null);
  const micManuallyEdited = useRef(false);
  const lastGeneratedSubject = useRef<string | null>(null);
  const previousShipParticularId = useRef(defaultValues?.shipParticularId);
  const previousOpPortId = useRef(defaultValues?.opPortId ?? null);
  const kind = watch('kind') ?? 'SN';
  const referenceNo = watch('referenceNo');
  const vesselVoyageNumber = watch('vesselVoyageNumber');
  const administrativeSnOt = watch('administrativeSnOt');
  const dateNominated = watch('dateNominated');

  // Lay days are a range — each picker bounds the other so the invalid
  // combination can't be selected. NominationCreateSchema enforces the same
  // rule on submit for values that arrive via defaultValues.
  const layDaysFirst = watch('layDaysFirst');
  const layDaysLast = watch('layDaysLast');
  const layDaysFirstDate = layDaysFirst instanceof Date ? layDaysFirst : null;
  const layDaysLastDate = layDaysLast instanceof Date ? layDaysLast : null;

  // Fetch vessel details (IMO + name + abbreviation) for vessel data fetch and subject generation
  const shipQuery = useQuery({
    queryKey: ['ship-particulars', shipParticularId],
    queryFn: () =>
      apiRequest<{
        imoNumber: string | null;
        operatorId: string | null;
        name: string;
        abbreviation: string | null;
        loa: number | null;
        dwt: number | null;
        grt: number | null;
      }>(`/master-data/ship-particulars/${shipParticularId}`),
    enabled: !!shipParticularId,
    staleTime: 60_000,
  });
  const shipImo = shipQuery.data?.imoNumber ?? null;
  const hasValidImo = !!shipImo && /^\d{7}$/.test(shipImo);

  // Copy the registry values into this nomination. These fields intentionally
  // remain editable, so an operator can record changed particulars for this call.
  useEffect(() => {
    const ship = shipQuery.data;
    if (!ship || !shipParticularId) return;
    const shipChanged = previousShipParticularId.current !== shipParticularId;
    const seed = (field: 'sdwt' | 'grt' | 'loa', value: number | null) => {
      if (shipChanged || form.getValues(field) == null) {
        setValue(field, value, { shouldDirty: shipChanged });
      }
    };
    seed('sdwt', ship.dwt);
    seed('grt', ship.grt);
    seed('loa', ship.loa);
    previousShipParticularId.current = shipParticularId;
  }, [shipParticularId, shipQuery.data, setValue]);

  const operatingPortQuery = useQuery({
    queryKey: ['ports', opPortId],
    queryFn: () => apiRequest<{ branchId: string | null }>(`/master-data/ports/${opPortId}`),
    enabled: !!opPortId,
    staleTime: 30_000,
  });
  const operatingPortBranchMismatch = Boolean(
    branchId && operatingPortQuery.data && operatingPortQuery.data.branchId !== branchId,
  );

  // Fetch branch details for subject generation (code field)
  const branchQuery = useQuery({
    queryKey: ['branch', branchId],
    queryFn: () =>
      apiRequest<{
        id: string;
        name: string;
        code: string;
        contactName: string | null;
        contactMobile: string | null;
        mobile24h: string | null;
      }>(`/master-data/branches/${branchId}`),
    enabled: !!branchId,
    staleTime: 5 * 60_000,
  });

  const agentsQuery = useQuery({
    queryKey: ['agents-for-nomination', branchId],
    queryFn: () =>
      apiRequest<{
        items: Array<{
          id: string;
          name: string;
          mobile: string | null;
          branchId: string | null;
          operationalRole: UserOperationalRole | null;
        }>;
      }>(`/master-data/agents?limit=200&branchId=${encodeURIComponent(branchId)}`),
    enabled: !!branchId,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!branchId || !agentsQuery.data) return;
    const branchChanged = previousBranchId.current !== branchId;
    const currentMic = form.getValues('mic')?.trim();
    const currentBoarding = form.getValues('boardingClerk')?.trim();
    const currentMobile = form.getValues('mobileOnBoard')?.trim();
    const staff = agentsQuery.data.items;
    const findByName = (name: string | undefined, roles: Array<UserOperationalRole>) =>
      name
        ? staff.find(
            (candidate) =>
              candidate.operationalRole != null &&
              roles.includes(candidate.operationalRole) &&
              candidate.name.trim().localeCompare(name, undefined, { sensitivity: 'accent' }) === 0,
          )
        : undefined;
    const micDefault =
      staff.find(
        (candidate) => candidate.operationalRole === 'BRANCH_MANAGER' && candidate.name.trim(),
      ) ??
      staff.find(
        (candidate) => candidate.operationalRole === 'SUPERVISOR' && candidate.name.trim(),
      );
    const boardingDefault = staff.find(
      (candidate) => candidate.operationalRole === 'SHIPPING_AGENT',
    );
    if (
      (!currentMic && !micManuallyEdited.current) ||
      (branchChanged && !micManuallyEdited.current && currentMic === lastAutoMic.current)
    ) {
      const value = micDefault?.name.trim() || branchQuery.data?.contactName || '';
      lastAutoMic.current = value;
      setValue('mic', value, {
        shouldDirty: true,
      });
      setMicAgentValue(micDefault?.id ?? legacyAgentValue('mic', value));
    } else {
      setMicAgentValue(
        findByName(currentMic, ['BRANCH_MANAGER', 'SUPERVISOR'])?.id ??
          legacyAgentValue('mic', currentMic),
      );
    }
    if (branchChanged || !currentBoarding) {
      const value = boardingDefault?.name.trim() || '';
      setValue('boardingClerk', value, { shouldDirty: true });
      setBoardingAgentValue(boardingDefault?.id ?? legacyAgentValue('boarding', value));
    } else {
      setBoardingAgentValue(
        findByName(currentBoarding, ['SHIPPING_AGENT'])?.id ??
          legacyAgentValue('boarding', currentBoarding),
      );
    }
    if (branchChanged || !currentMobile) {
      const mobile =
        staff.find((agent) => agent.mobile?.trim() && agent.operationalRole === 'SHIPPING_AGENT')
          ?.mobile ??
        staff.find(
          (agent) =>
            agent.mobile?.trim() &&
            ['BRANCH_MANAGER', 'SUPERVISOR'].includes(agent.operationalRole ?? ''),
        )?.mobile ??
        branchQuery.data?.contactMobile ??
        branchQuery.data?.mobile24h ??
        '';
      setValue('mobileOnBoard', mobile, { shouldDirty: true });
    }
    previousBranchId.current = branchId;
  }, [branchId, agentsQuery.data, branchQuery.data]);

  // Ports list — used for vessel-data port matching and subject generation
  const portsQuery = useQuery({
    queryKey: ['ports-for-vessel-fetch'],
    queryFn: () =>
      apiRequest<{ items: { id: string; name: string; abbreviation: string | null }[] }>(
        '/master-data/ports?limit=200',
      ),
    staleTime: 5 * 60_000,
  });

  function buildSubject(): string {
    const ship = shipQuery.data;
    const branch = branchQuery.data;
    const port = portsQuery.data?.items.find((p) => p.id === opPortId);
    const shipName = ship?.name ?? '';
    const portName = port?.name ?? '';
    const branchCode = branch?.code ?? '';
    // A create preview cannot invent a number before transactional issuance.
    // Edits use the issued snapshot or preserve the legacy notice convention.
    const businessReference =
      correlative != null
        ? resolveNominationReference(
            {
              correlative,
              dateNominated: new Date(dateNominated ?? new Date()),
              kind: kind ?? 'SN',
              businessReference: issuedBusinessReference,
              administrativeSnOt,
              branch: { code: branchCode },
            },
            'notice',
          )
        : administrativeSnOt?.trim();
    return formatNominationNoticeSubject({
      referenceNo,
      vesselName: shipName,
      vesselVoyageNumber,
      terminalName: portName,
      businessReference,
    });
  }

  // Keep generated subjects in sync, while preserving any operator-authored text.
  useEffect(() => {
    if (mode !== 'create') return;
    if (!shipQuery.data || !branchQuery.data || !portsQuery.data || !opPortId) return;
    const current = form.getValues('subject') ?? '';
    if (current.trim() !== '' && current !== lastGeneratedSubject.current) return;
    const generated = buildSubject();
    lastGeneratedSubject.current = generated;
    setValue('subject', generated, { shouldDirty: true });
  }, [
    mode,
    shipQuery.data,
    branchQuery.data,
    portsQuery.data,
    opPortId,
    referenceNo,
    vesselVoyageNumber,
    administrativeSnOt,
    dateNominated,
    kind,
    correlative,
    issuedBusinessReference,
  ]);

  const [isFetchingVessel, setIsFetchingVessel] = useState(false);

  const currentShipImo = useRef(shipImo);
  currentShipImo.current = shipImo;
  async function handleFetchFromVessel() {
    if (!shipImo) return;
    setIsFetchingVessel(true);
    try {
      const [proRaw, ownerRaw, infoRaw] = await Promise.allSettled([
        apiRequest<unknown>(`/datalastic/vessel_pro?imo=${shipImo}`),
        apiRequest<unknown>(`/datalastic/ownership?imo=${shipImo}`),
        apiRequest<unknown>(`/datalastic/vessel_info?imo=${shipImo}`),
      ]);

      if (currentShipImo.current !== shipImo) return;
      let filled = 0;
      const ports = portsQuery.data?.items ?? [];

      // vessel_pro → ETA and ports
      if (proRaw.status === 'fulfilled') {
        const envelope = proRaw.value as { data: unknown };
        const parsed = vesselProDataSchema.safeParse(envelope?.data ?? proRaw.value);
        if (parsed.success && parsed.data != null) {
          const v = parsed.data;
          if (v.eta_UTC) {
            setValue('etaDate', new Date(v.eta_UTC), { shouldDirty: true });
            filled++;
          }
          const lastPortId = matchPort(ports, v.dep_port);
          if (lastPortId) {
            setValue('lastPortId', lastPortId, { shouldDirty: true });
            filled++;
          }
          const nextPortId = matchPort(ports, v.dest_port);
          if (nextPortId) {
            setValue('nextPortId', nextPortId, { shouldDirty: true });
            filled++;
          }
        }
      }

      // vessel_info → key particulars. Values remain manually editable.
      if (infoRaw.status === 'fulfilled') {
        const envelope = infoRaw.value as { data: unknown };
        const parsed = vesselParticularsSchema.safeParse(envelope?.data ?? infoRaw.value);
        if (parsed.success && (!parsed.data.imo || parsed.data.imo === shipImo)) {
          const values: Array<['sdwt' | 'grt' | 'loa', number | null]> = [
            ['sdwt', parsed.data.deadweight ?? null],
            ['grt', parsed.data.gross_tonnage ?? null],
            ['loa', parsed.data.length ?? null],
          ];
          for (const [field, value] of values) {
            if (value != null) {
              setValue(field, value, { shouldDirty: true });
              filled++;
            }
          }
        }
      }

      // ownership → fill matching client rows by type
      if (ownerRaw.status === 'fulfilled') {
        const ownerEnvelope = ownerRaw.value as { data: unknown };
        const ownerData = Array.isArray(ownerEnvelope?.data)
          ? ownerEnvelope.data[0]
          : ownerEnvelope?.data;
        const ownership = vesselOwnershipSchema.safeParse(ownerData);
        if (ownership.success && ownership.data != null) {
          const o = ownership.data;
          // Map Datalastic ownership fields to our default client type names
          const typeToName: Record<string, string | null | undefined> = {
            'Head Owner': o.beneficial_owner,
            'Technical Operator': o.technical_manager,
            'Commercial Operator': o.commercial_manager ?? o.operator,
          };
          clientFields.forEach((field, index) => {
            const name = typeToName[field.type];
            if (name) {
              setValue(`nominationClients.${index}.name`, name, { shouldDirty: true });
              filled++;
            }
          });
        }
      }

      if (filled === 0) {
        notifications.show({
          color: 'yellow',
          message: 'Vessel found but no matching fields to fill.',
        });
      } else {
        notifications.show({
          color: 'green',
          message: `Updated ${filled} field${filled > 1 ? 's' : ''} from vessel data.`,
        });
      }
    } catch {
      notifications.show({
        color: 'red',
        message: 'Failed to fetch vessel data. Please try again.',
      });
    } finally {
      setIsFetchingVessel(false);
    }
  }

  // Search state for each EntityPicker
  const [shipSearch, setShipSearch] = useState('');
  const [branchSearch, setBranchSearch] = useState('');
  const [chartererSearch, setChartererSearch] = useState('');
  const [newChartererOpen, setNewChartererOpen] = useState(false);
  const [createdCharterer, setCreatedCharterer] = useState<{ value: string; label: string } | null>(
    null,
  );
  const [opPortSearch, setOpPortSearch] = useState('');
  const [pierSearch, setPierSearch] = useState('');
  const [lastPortSearch, setLastPortSearch] = useState('');
  const [nextPortSearch, setNextPortSearch] = useState('');

  // Clear pier selection whenever the operational port changes
  useEffect(() => {
    if (previousOpPortId.current === opPortId) return;
    previousOpPortId.current = opPortId;
    setValue('pierId', undefined);
    setPierSearch('');
  }, [opPortId, setValue]);

  function handleShipCreated(id: string) {
    setValue('shipParticularId', id, { shouldValidate: true });
    setShipSearch('');
  }

  function handlePortCreated(id: string) {
    if (portModalTarget === null) return;
    setValue(portModalTarget, id, { shouldValidate: true, shouldDirty: true });
    if (portModalTarget === 'opPortId') setOpPortSearch('');
    if (portModalTarget === 'lastPortId') setLastPortSearch('');
    if (portModalTarget === 'nextPortId') setNextPortSearch('');
    setPortModalTarget(null);
  }

  function handlePierCreated(id: string) {
    setValue('pierId', id, { shouldValidate: true, shouldDirty: true });
    setPierSearch('');
  }

  const branchAgents = agentsQuery.data?.items ?? [];
  const agentName = (agent: (typeof branchAgents)[number]) => agent.name.trim();
  const micAgentOptions = branchAgents
    .filter((agent) => ['BRANCH_MANAGER', 'SUPERVISOR'].includes(agent.operationalRole ?? ''))
    .map((agent) => ({ value: agent.id, label: agentName(agent) }));
  const boardingAgentOptions = branchAgents
    .filter((agent) => agent.operationalRole === 'SHIPPING_AGENT')
    .map((agent) => ({ value: agent.id, label: agentName(agent) }));

  const currentMicName = watch('mic')?.trim() ?? '';
  const currentBoardingName = watch('boardingClerk')?.trim() ?? '';
  const micSelectOptions =
    micAgentValue?.startsWith('legacy:') && currentMicName
      ? [{ value: micAgentValue, label: currentMicName }, ...micAgentOptions]
      : micAgentOptions;
  const boardingSelectOptions =
    boardingAgentValue?.startsWith('legacy:') && currentBoardingName
      ? [{ value: boardingAgentValue, label: currentBoardingName }, ...boardingAgentOptions]
      : boardingAgentOptions;

  function updateBoardingAgent(value: string | null) {
    setBoardingAgentValue(value);
    const selected = branchAgents.find((agent) => agent.id === value);
    setValue('boardingClerk', selected ? agentName(selected) : '', { shouldDirty: true });
    if (selected?.mobile) {
      setValue('mobileOnBoard', selected.mobile, { shouldDirty: true });
    }
  }

  return (
    <>
      <NewClientModal
        opened={newChartererOpen}
        initialName={chartererSearch}
        onClose={() => setNewChartererOpen(false)}
        onCreated={(client) => {
          setValue('chartererId', client.id, { shouldDirty: true, shouldValidate: true });
          setCreatedCharterer({ value: client.id, label: client.name });
          setChartererSearch('');
        }}
      />
      <NewShipParticularModal
        opened={newShipModalOpen}
        onClose={() => setNewShipModalOpen(false)}
        onCreated={(id) => handleShipCreated(id)}
      />
      <NewPortModal
        opened={portModalTarget !== null}
        onClose={() => setPortModalTarget(null)}
        onCreated={(id) => handlePortCreated(id)}
        branchId={branchId}
      />
      <NewPierModal
        opened={newPierModalOpen}
        portId={opPortId}
        onClose={() => setNewPierModalOpen(false)}
        onCreated={(id) => handlePierCreated(id)}
      />
      <form
        id="nomination-form"
        onSubmit={handleSubmit((values) =>
          onSubmit(
            mode === 'create'
              ? {
                  ...values,
                  subject: nominationCreateSubjectOverride(values.subject, buildSubject()),
                }
              : values,
          ),
        )}
        onKeyDown={(event) => {
          // Enter finishes numeric entry; Create/Save remains keyboard-accessible.
          const target = event.target;
          if (
            event.key === 'Enter' &&
            !event.nativeEvent.isComposing &&
            target instanceof HTMLInputElement &&
            event.currentTarget.contains(target) &&
            (target.type === 'number' ||
              target.inputMode === 'decimal' ||
              target.inputMode === 'numeric')
          ) {
            event.preventDefault();
          }
        }}
        noValidate
      >
        <Stack gap="xs">
          {mode === 'create' && (
            <nav aria-label="Nomination sections" className="jump-links">
              {[
                ['overview', 'Nomination'],
                ['ports', 'Ports'],
                ['people', 'Contacts'],
                ['clients', 'Clients'],
                ['parcels', 'Parcels'],
                ['routing', 'Email'],
              ].map(([id, label], i) => (
                <button
                  key={id}
                  type="button"
                  onClick={() =>
                    document.getElementById('nom-' + id)?.scrollIntoView({ block: 'start' })
                  }
                >
                  {i + 1}. {label}
                </button>
              ))}
            </nav>
          )}
          <Fieldset id="nom-overview" legend="Nomination details">
            <Stack gap="sm">
              {/* Row 1 — Number / Branch / Lay Days */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={2}>
                  <TextInput
                    label="Number"
                    value={issuedBusinessReference ?? correlative ?? ''}
                    readOnly
                    disabled
                    placeholder="Auto"
                  />
                </Grid.Col>
                <Grid.Col span={2}>
                  <Controller
                    name="kind"
                    control={control}
                    render={({ field, fieldState }) => (
                      <Select
                        label="Kind"
                        data={NOMINATION_KIND_OPTIONS}
                        value={field.value ?? 'SN'}
                        onChange={(val) => field.onChange(val ?? 'SN')}
                        // Locked after creation — kind is immutable once a nomination exists.
                        disabled={mode === 'edit' || isReadOnly}
                        allowDeselect={false}
                        error={fieldState.error?.message}
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={4}>
                  <Controller
                    name="branchId"
                    control={control}
                    render={({ field, fieldState }) => (
                      <EntityPicker
                        endpoint="/master-data/branches"
                        label="Branch"
                        required
                        value={field.value ?? null}
                        onChange={(next) => {
                          if (next !== field.value) {
                            setValue('opPortId', null, { shouldDirty: true });
                            setValue('pierId', null, { shouldDirty: true });
                            setOpPortSearch('');
                            setPierSearch('');
                          }
                          field.onChange(next);
                        }}
                        searchValue={branchSearch}
                        onSearchChange={setBranchSearch}
                        error={fieldState.error?.message}
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={2}>
                  <Controller
                    name="layDaysFirst"
                    control={control}
                    render={({ field, fieldState }) => (
                      <DatePickerInput
                        valueFormat="DD/MM/YYYY"
                        label="Lay Days"
                        placeholder="From"
                        disabled={isReadOnly}
                        maxDate={layDaysLastDate ?? undefined}
                        value={field.value instanceof Date ? field.value : null}
                        onChange={(val) => field.onChange(val)}
                        error={fieldState.error?.message}
                        clearable
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={2}>
                  <Controller
                    name="layDaysLast"
                    control={control}
                    render={({ field, fieldState }) => (
                      <DatePickerInput
                        valueFormat="DD/MM/YYYY"
                        label="to"
                        placeholder="To"
                        disabled={isReadOnly}
                        minDate={layDaysFirstDate ?? undefined}
                        value={field.value instanceof Date ? field.value : null}
                        onChange={(val) => field.onChange(val)}
                        error={fieldState.error?.message}
                        clearable
                      />
                    )}
                  />
                </Grid.Col>
              </Grid>

              {/* Row 2 — Ship's Name / Nom. Date / Nom. Reply / Type */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={5}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="shipParticularId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint="/master-data/ship-particulars"
                            label="Ship's Name"
                            required
                            value={field.value ?? null}
                            onChange={(val) => field.onChange(val ?? '')}
                            searchValue={shipSearch}
                            onSearchChange={setShipSearch}
                            error={fieldState.error?.message}
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label="New ship particular">
                        <ActionIcon
                          variant="default"
                          size="lg"
                          mb={formState.errors.shipParticularId ? 20 : 0}
                          onClick={() => setNewShipModalOpen(true)}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                    {!isReadOnly && hasValidImo && (
                      <Tooltip label="Fetch ETA and port info from Datalastic" withArrow>
                        <Button
                          size="sm"
                          variant="default"
                          loading={isFetchingVessel}
                          onClick={() => void handleFetchFromVessel()}
                          style={{ alignSelf: 'flex-end' }}
                        >
                          Fetch from vessel
                        </Button>
                      </Tooltip>
                    )}
                    {!isReadOnly && shipParticularId && !hasValidImo && !shipQuery.isLoading && (
                      <Text size="xs" c="dimmed" style={{ alignSelf: 'flex-end' }}>
                        No IMO
                      </Text>
                    )}
                  </Group>
                </Grid.Col>
                <Grid.Col span={3}>
                  <Controller
                    name="dateNominated"
                    control={control}
                    render={({ field, fieldState }) => (
                      <DatePickerInput
                        valueFormat="DD/MM/YYYY"
                        label="Nom. Date"
                        required
                        disabled={isReadOnly}
                        value={field.value instanceof Date ? field.value : null}
                        onChange={(val) => field.onChange(val)}
                        error={fieldState.error?.message}
                        clearable
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={2}>
                  <Controller
                    name="nomReply"
                    control={control}
                    render={({ field, fieldState }) => (
                      <DatePickerInput
                        valueFormat="DD/MM/YYYY"
                        label="Nom. Reply"
                        disabled={isReadOnly}
                        value={field.value instanceof Date ? field.value : null}
                        onChange={(val) => field.onChange(val)}
                        error={fieldState.error?.message}
                        clearable
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={2}>
                  <Controller
                    name="nominationType"
                    control={control}
                    render={({ field, fieldState }) => (
                      <Select
                        label="Type"
                        data={
                          field.value === 'FULL_AGENCY'
                            ? [
                                { value: 'FULL_AGENCY', label: 'Full Agency (legacy)' },
                                ...NOMINATION_TYPE_OPTIONS,
                              ]
                            : NOMINATION_TYPE_OPTIONS
                        }
                        value={field.value ?? null}
                        onChange={(val) => field.onChange(val ?? field.value)}
                        disabled={isReadOnly}
                        error={fieldState.error?.message}
                      />
                    )}
                  />
                </Grid.Col>
              </Grid>
            </Stack>
          </Fieldset>
          <Fieldset legend="Vessel particulars">
            <Grid gutter="xs">
              <Grid.Col span={4}>
                <Controller
                  name="sdwt"
                  control={control}
                  render={({ field, fieldState }) => (
                    <NumberInput
                      label="SDWT"
                      description="Summer deadweight tonnage"
                      placeholder="Enter tonnage"
                      min={0}
                      decimalScale={3}
                      disabled={isReadOnly}
                      value={field.value ?? ''}
                      onChange={(value) => field.onChange(value === '' ? null : value)}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              </Grid.Col>
              <Grid.Col span={4}>
                <Controller
                  name="grt"
                  control={control}
                  render={({ field, fieldState }) => (
                    <NumberInput
                      label="GRT"
                      description="Gross register tonnage"
                      placeholder="Enter tonnage"
                      min={0}
                      decimalScale={3}
                      disabled={isReadOnly}
                      value={field.value ?? ''}
                      onChange={(value) => field.onChange(value === '' ? null : value)}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              </Grid.Col>
              <Grid.Col span={4}>
                <Controller
                  name="loa"
                  control={control}
                  render={({ field, fieldState }) => (
                    <NumberInput
                      label="LOA (m)"
                      description="Length overall"
                      placeholder="Enter metres"
                      min={0}
                      decimalScale={3}
                      disabled={isReadOnly}
                      value={field.value ?? ''}
                      onChange={(value) => field.onChange(value === '' ? null : value)}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              </Grid.Col>
            </Grid>
          </Fieldset>

          <Fieldset id="nom-ports" legend="Ports and schedule">
            <Stack gap="sm">
              {/* Row 3 — Charterer / Op. Port / Berth */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={4}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="chartererId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint="/master-data/clients"
                            label="Charterers"
                            value={field.value ?? null}
                            onChange={field.onChange}
                            searchValue={chartererSearch}
                            onSearchChange={setChartererSearch}
                            selectedOption={createdCharterer ?? chartererOption}
                            disabled={isReadOnly}
                            error={fieldState.error?.message}
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label="Create charterer">
                        <ActionIcon
                          variant="default"
                          size="lg"
                          aria-label="Create charterer"
                          onClick={() => setNewChartererOpen(true)}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Grid.Col>
                <Grid.Col span={4}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="opPortId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint="/master-data/ports"
                            label="Oper. Port"
                            key={branchId ?? 'no-branch'}
                            extraParams={branchId ? { branchId } : undefined}
                            value={field.value ?? null}
                            onChange={field.onChange}
                            searchValue={opPortSearch}
                            onSearchChange={setOpPortSearch}
                            error={fieldState.error?.message}
                            groupByCountry
                            limit={200}
                            selectedOption={operatingPortBranchMismatch ? null : opPortOption}
                            includeSelectedOption={
                              !branchId || operatingPortQuery.data?.branchId === branchId
                            }
                            disabled={isReadOnly}
                            placeholder="Select operating port"
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label="New port">
                        <ActionIcon
                          variant="default"
                          size="lg"
                          onClick={() => setPortModalTarget('opPortId')}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                  {operatingPortBranchMismatch && (
                    <Text size="xs" c="orange" mt={4}>
                      The saved operating port is not assigned to this branch. Review the port or
                      branch before saving.
                    </Text>
                  )}
                </Grid.Col>
                <Grid.Col span={4}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="pierId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint={
                              opPortId
                                ? `/master-data/ports/${opPortId}/piers`
                                : '/master-data/ports'
                            }
                            label="Pier"
                            value={field.value ?? null}
                            onChange={field.onChange}
                            searchValue={pierSearch}
                            onSearchChange={setPierSearch}
                            error={fieldState.error?.message}
                            selectedOption={pierOption}
                            disabled={!opPortId}
                            placeholder={opPortId ? 'Search piers...' : 'Select Oper. Port first'}
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label={opPortId ? 'New pier' : 'Select Oper. Port first'}>
                        <ActionIcon
                          variant="default"
                          size="lg"
                          disabled={!opPortId}
                          onClick={() => setNewPierModalOpen(true)}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Grid.Col>
              </Grid>

              {/* Row 4 — Last Port / Next Port / ETA */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={4}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="lastPortId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint="/master-data/ports"
                            label="Last Port"
                            value={field.value ?? null}
                            onChange={field.onChange}
                            searchValue={lastPortSearch}
                            onSearchChange={setLastPortSearch}
                            error={fieldState.error?.message}
                            groupByCountry
                            limit={200}
                            selectedOption={lastPortOption}
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label="New port">
                        <ActionIcon
                          variant="default"
                          size="lg"
                          onClick={() => setPortModalTarget('lastPortId')}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Grid.Col>
                <Grid.Col span={4}>
                  <Group gap={4} align="flex-end" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <Controller
                        name="nextPortId"
                        control={control}
                        render={({ field, fieldState }) => (
                          <EntityPicker
                            endpoint="/master-data/ports"
                            label="Next Port"
                            value={field.value ?? null}
                            onChange={field.onChange}
                            searchValue={nextPortSearch}
                            onSearchChange={setNextPortSearch}
                            error={fieldState.error?.message}
                            groupByCountry
                            limit={200}
                            selectedOption={nextPortOption}
                          />
                        )}
                      />
                    </div>
                    {!isReadOnly && (
                      <Tooltip label="New port">
                        <ActionIcon
                          variant="default"
                          size="lg"
                          onClick={() => setPortModalTarget('nextPortId')}
                        >
                          +
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Grid.Col>
                <Grid.Col span={4}>
                  <Controller
                    name="etaDate"
                    control={control}
                    render={({ field, fieldState }) => (
                      <DatePickerInput
                        valueFormat="DD/MM/YYYY"
                        label="E.T.A."
                        disabled={isReadOnly}
                        value={field.value instanceof Date ? field.value : null}
                        onChange={(val) => field.onChange(val)}
                        error={fieldState.error?.message}
                        clearable
                      />
                    )}
                  />
                </Grid.Col>
              </Grid>
            </Stack>
          </Fieldset>
          <Fieldset id="nom-people" legend="Contacts and instructions">
            <Stack gap="sm">
              {/* Row 5 — M.I.C. / Boarding / Mobile on Board */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={4}>
                  <Select
                    label="M.I.C."
                    placeholder={branchId ? 'Select manager or supervisor' : 'Select branch first'}
                    value={micAgentValue}
                    onChange={(value) => {
                      micManuallyEdited.current = true;
                      lastAutoMic.current = null;
                      setMicAgentValue(value);
                      const selected = branchAgents.find((agent) => agent.id === value);
                      setValue('mic', selected ? agentName(selected) : '', { shouldDirty: true });
                    }}
                    data={micSelectOptions}
                    searchable
                    clearable
                    error={formState.errors.mic?.message}
                    disabled={isReadOnly || !branchId}
                  />
                </Grid.Col>
                <Grid.Col span={4}>
                  <Select
                    label="Boarding"
                    placeholder={branchId ? 'Select shipping agent' : 'Select branch first'}
                    value={boardingAgentValue}
                    onChange={updateBoardingAgent}
                    data={boardingSelectOptions}
                    searchable
                    clearable
                    error={formState.errors.boardingClerk?.message}
                    disabled={isReadOnly || !branchId}
                  />
                </Grid.Col>
                <Grid.Col span={4}>
                  <TextInput
                    label="Mobile on Board"
                    placeholder="e.g. +1 555 0100"
                    disabled={isReadOnly}
                    error={formState.errors.mobileOnBoard?.message}
                    {...register('mobileOnBoard')}
                  />
                </Grid.Col>
              </Grid>

              {/* Row 6 — Captain / Inspector / Reference Nº */}
              <Grid gutter="xs" align="flex-end">
                <Grid.Col span={4}>
                  <Stack gap="xs">
                    <Controller
                      control={control}
                      name="masterContactId"
                      render={({ field, fieldState }) => (
                        <EntityPicker
                          endpoint="/master-data/contacts"
                          label="Captain contact"
                          placeholder="Optional — use vessel inboxes"
                          value={field.value ?? null}
                          selectedOption={
                            captainContact.data
                              ? { value: captainContact.data.id, label: captainContact.data.name }
                              : masterContactOption
                          }
                          searchValue={captainSearch}
                          onSearchChange={setCaptainSearch}
                          disabled={isReadOnly}
                          error={fieldState.error?.message}
                          onChange={(id, name) => {
                            field.onChange(id);
                            if (id && name) setValue('master', name, { shouldDirty: true });
                          }}
                        />
                      )}
                    />
                    <TextInput
                      label="Captain"
                      placeholder="Captain name"
                      disabled={isReadOnly}
                      error={formState.errors.master?.message}
                      {...register('master')}
                      onChange={(event) => {
                        void register('master').onChange(event);
                        setValue('masterContactId', null, { shouldDirty: true });
                      }}
                    />
                    {!isReadOnly && (
                      <Button
                        type="button"
                        size="compact-xs"
                        variant="light"
                        disabled={!!masterContactId && !captainContact.data}
                        onClick={() => setCaptainModalOpen(true)}
                      >
                        {masterContactId ? 'Edit captain emails' : 'Add captain contact / email'}
                      </Button>
                    )}
                    <CaptainContactModal
                      opened={captainModalOpen}
                      onClose={() => setCaptainModalOpen(false)}
                      contact={captainContact.data}
                      initialName={watch('master') ?? ''}
                      onSaved={(contact) => {
                        setValue('masterContactId', contact.id, { shouldDirty: true });
                        setValue('master', contact.name, { shouldDirty: true });
                      }}
                    />
                    {masterContactId && (
                      <Text size="xs" c="dimmed">
                        {captainContact.isError
                          ? 'Contact details could not be loaded. The saved selection is kept.'
                          : captainContact.data?.emails.length
                            ? `Captain To: ${captainContact.data.emails.join('; ')}`
                            : 'No captain email loaded; master-facing notices use vessel inboxes when available.'}
                      </Text>
                    )}
                  </Stack>
                </Grid.Col>
                <Grid.Col span={4}>
                  <Controller
                    name="inspector"
                    control={control}
                    render={({ field, fieldState }) => (
                      <ContactNamePicker
                        label="Inspector"
                        placeholder="Inspector name"
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        error={fieldState.error?.message}
                        disabled={isReadOnly}
                      />
                    )}
                  />
                </Grid.Col>
                <Grid.Col span={4}>
                  <Stack gap="xs">
                    <TextInput
                      label="Vessel voyage (VOY)"
                      description="Voyage supplied by the vessel; leave blank if unknown (TBC)."
                      placeholder="TBC"
                      disabled={isReadOnly}
                      maxLength={100}
                      error={formState.errors.vesselVoyageNumber?.message}
                      {...register('vesselVoyageNumber')}
                    />
                    <TextInput
                      label="Reference Nº"
                      placeholder="Reference number"
                      disabled={isReadOnly}
                      error={formState.errors.referenceNo?.message}
                      {...register('referenceNo')}
                    />
                    <TextInput
                      label="SN/OT — Instrucciones administrativas"
                      description="Ingresa la referencia oficial si difiere de la generada por PortLog."
                      placeholder="SN1234/26/ABC"
                      disabled={isReadOnly}
                      error={formState.errors.administrativeSnOt?.message}
                      {...register('administrativeSnOt')}
                    />
                  </Stack>
                </Grid.Col>
              </Grid>

              {/* Row 7 — Subject */}
              <Stack gap={4}>
                <Group justify="space-between" align="center">
                  <Text size="sm" fw={500}>
                    Subject
                  </Text>
                  {!isReadOnly && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => {
                        const generated = buildSubject();
                        lastGeneratedSubject.current = generated;
                        setValue('subject', generated, { shouldDirty: true });
                      }}
                    >
                      Generate
                    </Button>
                  )}
                </Group>
                <Textarea
                  placeholder="Email subject or notes"
                  autosize
                  minRows={2}
                  disabled={isReadOnly}
                  error={formState.errors.subject?.message}
                  {...register('subject')}
                />
              </Stack>
            </Stack>
          </Fieldset>
          {/* Clients — inline table, create mode only */}
          {mode === 'create' && (
            <Fieldset id="nom-clients" legend="Clients">
              <div className="scroll-table">
                <Table withColumnBorders withTableBorder striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th style={{ width: 180 }}>Type</Table.Th>
                      <Table.Th>Name</Table.Th>
                      <Table.Th style={{ width: 100 }}>Voy.</Table.Th>
                      <Table.Th style={{ width: 120 }}>Ref. No.</Table.Th>
                      <Table.Th style={{ width: 145 }}>Message</Table.Th>
                      <Table.Th style={{ width: 40 }} />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {clientFields.map((field, index) => {
                      const isDefault = index < DEFAULT_CLIENT_TYPES.length;
                      return (
                        <Table.Tr key={field.id}>
                          <Table.Td>
                            {isDefault ? (
                              <TextInput size="xs" value={field.type} readOnly disabled />
                            ) : (
                              <Controller
                                control={control}
                                name={`nominationClients.${index}.type`}
                                render={({ field: typeField }) => (
                                  <Autocomplete
                                    size="xs"
                                    placeholder="Type"
                                    data={ADDITIONAL_CLIENT_TYPES}
                                    value={typeField.value}
                                    onChange={(type) => {
                                      typeField.onChange(type);
                                    }}
                                  />
                                )}
                              />
                            )}
                          </Table.Td>
                          <Table.Td>
                            <Controller
                              control={control}
                              name={`nominationClients.${index}.name`}
                              render={({ field }) => (
                                <ClientNamePicker
                                  placeholder="Name"
                                  value={field.value}
                                  onChange={(name, entityId, directory) => {
                                    field.onChange(name);
                                    setValue(
                                      `nominationClients.${index}.clientId`,
                                      directory === 'client' ? (entityId ?? null) : null,
                                      { shouldDirty: true },
                                    );
                                    setValue(
                                      `nominationClients.${index}.ownerId`,
                                      directory === 'owner' ? (entityId ?? null) : null,
                                      { shouldDirty: true },
                                    );
                                  }}
                                  size="xs"
                                />
                              )}
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder="Voy."
                              {...register(`nominationClients.${index}.voyageRef`)}
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder="Ref. No."
                              {...register(`nominationClients.${index}.referenceNo`)}
                            />
                          </Table.Td>
                          <Table.Td>
                            <Controller
                              control={control}
                              name={`nominationClients.${index}.messageOrder`}
                              render={({ field }) => (
                                <Select
                                  aria-label={`Message order for client ${index + 1}`}
                                  size="xs"
                                  data={[
                                    { value: '1', label: '1st message' },
                                    { value: '2', label: '2nd message' },
                                    { value: '3', label: '3rd message' },
                                  ]}
                                  value={field.value == null ? null : String(field.value)}
                                  onChange={(value) =>
                                    field.onChange(value == null ? null : Number(value))
                                  }
                                  placeholder="Not assigned"
                                  clearable
                                />
                              )}
                            />
                          </Table.Td>
                          <Table.Td>
                            {!isDefault && (
                              <ActionIcon
                                size="sm"
                                color="red"
                                variant="subtle"
                                onClick={() => removeClient(index)}
                                title="Remove row"
                                aria-label="Remove client row"
                              >
                                ×
                              </ActionIcon>
                            )}
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
                <Group mt="xs">
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() =>
                      appendClient({ type: '', name: '', sortOrder: clientFields.length })
                    }
                  >
                    + Add row
                  </Button>
                </Group>
              </div>
            </Fieldset>
          )}

          {/* Parcels */}
          <Fieldset id="nom-parcels" legend="Parcels">
            <ParcelsFieldArray
              control={control}
              setValue={setValue}
              disabled={isReadOnly}
              kind={kind}
            />
          </Fieldset>

          <Fieldset id="nom-routing" legend="Message routing for this nomination">
            <Text size="xs" c="dimmed" mb="sm">
              Leave a message override empty to use its assigned client's group. Changes here affect
              this nomination only. Save before composing a message.
            </Text>
            {routingGroups.isError && (
              <Group>
                <Text size="xs" c="red">
                  Could not load groups. Saved assignments are retained.
                </Text>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => void routingGroups.refetch()}
                >
                  Retry routing groups
                </Button>
              </Group>
            )}
            <Grid>
              {(
                [
                  ['firstMessageGroupId', '1st message override'],
                  ['secondMessageGroupId', '2nd message override'],
                  ['thirdMessageGroupId', '3rd message override'],
                  ['alwaysCopyGroupId', 'Always-copy group (CC)'],
                ] as const
              ).map(([name, label]) => (
                <Grid.Col key={name} span={6}>
                  <Controller
                    control={control}
                    name={name}
                    render={({ field, fieldState }) => (
                      <Select
                        label={label}
                        placeholder={
                          name === 'alwaysCopyGroupId'
                            ? 'No additional always-copy group'
                            : 'Use assigned client group'
                        }
                        value={field.value ?? null}
                        data={[...routingGroupOptions.values()]}
                        searchable
                        clearable
                        onChange={(id) => field.onChange(id)}
                        disabled={isReadOnly || routingGroups.isPending || routingGroups.isError}
                        error={fieldState.error?.message}
                      />
                    )}
                  />
                </Grid.Col>
              ))}
            </Grid>
          </Fieldset>

          {/* Email Recipients */}
          <Fieldset legend="Email Recipients">
            <Stack gap="xs">
              <Controller
                name="emailTo"
                control={control}
                render={({ field, fieldState }) => (
                  <TagsInput
                    label="To"
                    placeholder="Type an email and press Enter"
                    disabled={isReadOnly}
                    value={field.value ?? []}
                    onChange={field.onChange}
                    error={fieldState.error?.message}
                    splitChars={[',']}
                  />
                )}
              />
              <Controller
                name="emailCc"
                control={control}
                render={({ field, fieldState }) => (
                  <TagsInput
                    label="CC"
                    placeholder="Type an email and press Enter"
                    disabled={isReadOnly}
                    value={field.value ?? []}
                    onChange={field.onChange}
                    error={fieldState.error?.message}
                    splitChars={[',']}
                  />
                )}
              />
              <Controller
                name="emailBcc"
                control={control}
                render={({ field, fieldState }) => (
                  <TagsInput
                    label="BCC"
                    placeholder="Type an email and press Enter"
                    disabled={isReadOnly}
                    value={field.value ?? []}
                    onChange={field.onChange}
                    error={fieldState.error?.message}
                    splitChars={[',']}
                  />
                )}
              />
              {!isReadOnly && (
                <EmailGroupPicker
                  nominationId={nominationId}
                  clientIds={[
                    watch('clientId'),
                    watch('chartererId'),
                    shipQuery.data?.operatorId,
                    ...(watch('nominationClients') ?? []).map((row) => row.clientId),
                  ].filter((id): id is string => Boolean(id))}
                  targets={[
                    {
                      key: 'to',
                      label: 'To',
                      value: watch('emailTo') ?? [],
                      onChange: (v) =>
                        setValue('emailTo', v, { shouldDirty: true, shouldValidate: true }),
                    },
                    {
                      key: 'cc',
                      label: 'CC',
                      value: watch('emailCc') ?? [],
                      onChange: (v) => setValue('emailCc', v, { shouldDirty: true }),
                    },
                    {
                      key: 'bcc',
                      label: 'BCC',
                      value: watch('emailBcc') ?? [],
                      onChange: (v) => setValue('emailBcc', v, { shouldDirty: true }),
                    },
                  ]}
                />
              )}
            </Stack>
          </Fieldset>

          {/* Action buttons — create mode only; edit mode save button lives in the page right rail */}
          {!isReadOnly && mode === 'create' && (
            <Group className="form-actions" justify="flex-end" mt="xs">
              <Button
                variant="default"
                onClick={() => {
                  reset();
                  lastAutoMic.current = null;
                  micManuallyEdited.current = false;
                  lastGeneratedSubject.current = null;
                  previousBranchId.current = defaultValues?.branchId;
                  setMicAgentValue(legacyAgentValue('mic', defaultValues?.mic));
                  setBoardingAgentValue(legacyAgentValue('boarding', defaultValues?.boardingClerk));
                }}
                disabled={isSubmitting}
              >
                Clear
              </Button>
              <Button
                variant="default"
                onClick={() =>
                  void navigate({ to: '/nominations', search: { page: 1, pageSize: 25 } })
                }
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button type="submit" loading={isSubmitting}>
                Create
              </Button>
            </Group>
          )}
        </Stack>
      </form>
    </>
  );
}
