import { useEffect, useState } from 'react';
import { CargoEstimatesSchema } from '@portlog/schemas';
import { Icon } from '../../../components/Brand';
import { SofDialog } from './SofDialog';
import styles from './SofDialog.module.css';
import { CargoEstimatesFields } from './CargoEstimatesFields';
import {
  Modal,
  Stack,
  Text,
  Button,
  Group,
  TextInput,
  Grid,
  Table,
  Select,
  ActionIcon,
  Box,
  Switch,
  UnstyledButton,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useDisclosure } from '@mantine/hooks';
import { useForm, Controller, useController, useFieldArray, type Control } from 'react-hook-form';
import { zodResolver } from '../../../lib/zodResolver';
import { z } from 'zod';
import { EntityPicker } from '../../../components/master-data/EntityPicker';
import { TimeInput24 } from '../../../components/inputs/TimeInput24';
import { useColumnResize } from '../../../components/table/useColumnResize';
import { ResizableTh } from '../../../components/table/ResizableTh';
import { useNomination } from '../hooks/useNomination';
import { useNominationSof, useNominationSofSave } from '../hooks/useNominationSof';
import { useActivityCatalog } from '../../../lib/api/master-data/activities';
import type { SofTimesheetResponse } from '@portlog/schemas';
import { SofBunkersDraftParcelModal } from './SofBunkersDraftParcelModal';
import { SofBillShipFiguresModal } from './SofBillShipFiguresModal';
import { SofLettersRemarksModal } from './SofLettersRemarksModal';
import { SofSlopBunkersReceivedModal } from './SofSlopBunkersReceivedModal';
import { EmailComposeDrawer } from './EmailComposeDrawer';
import { useNominationCompose } from '../api/useNominationCompose';

// ---------------------------------------------------------------------------
// Form schema — mirrors SofTimesheetInput but uses native Date + string time
// for the split Date/Time inputs; combined to ISO on save.
// ---------------------------------------------------------------------------

const sofEntryFormSchema = z
  .object({
    date: z.date().nullable(),
    time: z.string().default(''),
    activityId: z.string().nullable(),
    // Display-only companion to activityId, never sent to the API. The activity
    // catalog is ~350 entries and the picker only ever holds a page of search
    // results, so the row has to carry its own label for the saved activity to
    // stay visible — and carrying it *in the row* means it survives re-sorting.
    activityLabel: z.string().default(''),
    comment: z.string().default(''),
  })
  .superRefine((entry, context) => {
    if (!(entry.date || entry.time || entry.activityId || entry.comment)) return;
    if (!entry.date)
      context.addIssue({
        code: 'custom',
        path: ['date'],
        message: 'Date is required for an activity.',
      });
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(entry.time))
      context.addIssue({
        code: 'custom',
        path: ['time'],
        message: 'Enter HH:mm for this activity.',
      });
  });

const sofFormSchema = z.object({
  cargoEstimates: CargoEstimatesSchema,
  estimatesVersion: z.number().int().nonnegative(),
  lastPortId: z.string().nullable(),
  nextPortId: z.string().nullable(),
  pierId: z.string().nullable(),
  captain: z.string().default(''),
  mobileOnBoard: z.string().default(''),
  includeBunkersDraftParcel: z.boolean().default(true),
  includeBillShipFigures: z.boolean().default(true),
  includeLettersRemarks: z.boolean().default(true),
  includeSlopBunkers: z.boolean().default(true),
  entries: z.array(sofEntryFormSchema).default([]),
});

type SofFormValues = z.infer<typeof sofFormSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Combine a Date (date portion only) and a "HH:MM" string into a UTC ISO string.
 * If date is null, returns null.
 */
function combineDateTime(date: Date | null, time: string): string | null {
  if (!date || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hh = '00', mm = '00'] = time.split(':');
  const d = new Date(date);
  d.setHours(parseInt(hh, 10), parseInt(mm, 10), 0, 0);
  return d.toISOString();
}

/**
 * The `{ id, name }` summaries the SOF response carries alongside each stored
 * id, as options the pickers can display. Without them a saved port shows as
 * an empty box whenever it falls outside the picker's fetched page.
 */
function toOption(
  entity: { id: string; name: string } | null | undefined,
): { value: string; label: string } | null {
  return entity ? { value: entity.id, label: entity.name } : null;
}

/**
 * Split a Date into { date: Date, time: "HH:MM" }.
 */
function splitDateTime(dt: Date): { date: Date; time: string } {
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return { date: dt, time: `${hh}:${mm}` };
}

function buildDefaultValues(data: SofTimesheetResponse | undefined): SofFormValues {
  if (!data) {
    return {
      cargoEstimates: { etc: null, etdBerth: null, etd: null },
      estimatesVersion: 0,
      lastPortId: null,
      nextPortId: null,
      pierId: null,
      captain: '',
      mobileOnBoard: '',
      includeBunkersDraftParcel: true,
      includeBillShipFigures: true,
      includeLettersRemarks: true,
      includeSlopBunkers: true,
      entries: [],
    };
  }
  return {
    cargoEstimates: data.cargoEstimates,
    estimatesVersion: data.estimatesVersion,
    lastPortId: data.lastPortId ?? null,
    nextPortId: data.nextPortId ?? null,
    pierId: data.pierId ?? null,
    captain: data.captain ?? '',
    mobileOnBoard: data.mobileOnBoard ?? '',
    includeBunkersDraftParcel: data.includeBunkersDraftParcel ?? true,
    includeBillShipFigures: data.includeBillShipFigures ?? true,
    includeLettersRemarks: data.includeLettersRemarks ?? true,
    includeSlopBunkers: data.includeSlopBunkers ?? true,
    entries: data.entries.map((e) => {
      const { date, time } = splitDateTime(e.occurredAt);
      return {
        date,
        time,
        activityId: e.activityId ?? null,
        activityLabel: e.activity?.name ?? '',
        comment: e.comment ?? '',
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Activity cells share the modal’s cached catalog and filter entirely locally.
// ---------------------------------------------------------------------------

function ActivityCell({
  control,
  index,
  catalog,
}: {
  control: Control<SofFormValues>;
  index: number;
  catalog: ReturnType<typeof useActivityCatalog>;
}) {
  // The id and its label are two fields on the same row, kept in step here so
  // the row carries its own label through re-sorting.
  const { field: idField } = useController({ control, name: `entries.${index}.activityId` });
  const { field: labelField } = useController({ control, name: `entries.${index}.activityLabel` });

  const [search, setSearch] = useState('');
  const { data, isLoading, isError, refetch } = catalog;
  const results = (data ?? []).map((a) => ({ value: a.id, label: a.label }));

  const value = idField.value;
  const label = labelField.value;

  // Keep a saved option visible defensively if it no longer exists in Master
  // Data or is excluded by the current search.
  const options =
    value && label && !results.some((o) => o.value === value)
      ? [{ value, label }, ...results]
      : results;

  return (
    <Stack gap={4}>
      <Select
        aria-label={`Activity ${index + 1}`}
        value={value}
        onChange={(val) => {
          idField.onChange(val);
          labelField.onChange(options.find((o) => o.value === val)?.label ?? '');
        }}
        data={options}
        searchable
        filter={({ options, search: term }) => {
          const normalized = term.trim().toLowerCase();
          const alias = /^(nor|n\.?o\.?r\.?)$/i.test(normalized)
            ? 'notice of readiness'
            : /^(arrival|arrive|arrived)$/i.test(normalized)
              ? 'arriv'
              : null;
          return options.filter(
            (option) =>
              'label' in option &&
              (option.label.toLowerCase().includes(normalized) ||
                (alias !== null && option.label.toLowerCase().includes(alias))),
          );
        }}
        searchValue={search}
        onSearchChange={setSearch}
        clearable
        placeholder="Select..."
        size="xs"
        styles={{ input: { fontSize: 12 } }}
        nothingFoundMessage={
          isLoading ? 'Loading...' : isError ? 'Could not load activities' : 'No results found'
        }
        error={
          isError && !data
            ? 'Could not load activities. Your saved selection is retained.'
            : undefined
        }
      />
      {isError && (
        <Button type="button" size="compact-xs" variant="subtle" onClick={() => void refetch()}>
          Retry loading activities
        </Button>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface SofTimesheetModalProps {
  nominationId: string;
  pedrId?: string;
  opPortId?: string | null;
  opened: boolean;
  onClose: () => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SofTimesheetModal({
  nominationId,
  pedrId,
  opPortId,
  opened,
  onClose,
}: SofTimesheetModalProps) {
  const { data: nomination } = useNomination(nominationId);
  const reference = nomination?.administrativeSnOt?.trim() || nomination?.snOt;
  const { data: sofData, isLoading } = useNominationSof(nominationId);
  const saveMutation = useNominationSofSave(nominationId);

  // Port search state for general info pickers
  const [lastPortSearch, setLastPortSearch] = useState('');
  const [nextPortSearch, setNextPortSearch] = useState('');
  const [pierSearch, setPierSearch] = useState('');

  const form = useForm<SofFormValues>({
    resolver: zodResolver(sofFormSchema),
    defaultValues: buildDefaultValues(sofData),
  });

  const { control, register, handleSubmit, formState } = form;
  useEffect(() => {
    if (sofData && !formState.isDirty) form.reset(buildDefaultValues(sofData));
  }, [sofData, form, formState.isDirty]);

  const { fields, append, remove, replace } = useFieldArray({ control, name: 'entries' });

  type ColKey = 'date' | 'time' | 'activity' | 'comment' | 'actions';
  const INITIAL_WIDTHS: Record<ColKey, number> = {
    date: 144,
    time: 80,
    activity: 200,
    comment: 250,
    actions: 48,
  };
  const { colWidths, startResize } = useColumnResize<ColKey>(INITIAL_WIDTHS);

  /**
   * Reorders the timesheet chronologically, as a statement of facts reads.
   *
   * `replace` remounts every row, so this bails out when the order is already
   * correct — otherwise each keystroke would tear down the row being typed in
   * and take the caret with it.
   */
  function sortEntries() {
    const current = form.getValues('entries');
    const sorted = current
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => {
        const aIso = combineDateTime(a.entry.date, a.entry.time);
        const bIso = combineDateTime(b.entry.date, b.entry.time);
        if (!aIso && !bIso) return a.index - b.index;
        if (!aIso) return 1;
        if (!bIso) return -1;
        if (aIso !== bIso) return aIso < bIso ? -1 : 1;
        return a.index - b.index;
      });

    if (sorted.every((row, i) => row.index === i)) return;
    replace(sorted.map((row) => row.entry));
  }

  // SOF email compose
  const [sofEmailOpen, { open: openSofEmail, close: closeSofEmail }] = useDisclosure(false);
  const [sofSendType, setSofSendType] = useState<'SOF' | 'SOF_INTERIM'>('SOF_INTERIM');
  const { data: sofComposeData } = useNominationCompose(
    pedrId ? nominationId : undefined,
    sofSendType,
    sofEmailOpen,
  );

  const activityCatalog = useActivityCatalog(opened);

  // Dirty check for close confirmation
  const [confirmClose, { open: openConfirm, close: closeConfirm }] = useDisclosure(false);

  const [confirmClear, { open: openClear, close: cancelClear }] = useDisclosure(false);

  // Sub-modal open states
  const [bunkersDraftParcelOpen, { open: openBunkersDraftParcel, close: closeBunkersDraftParcel }] =
    useDisclosure(false);
  const [billShipFiguresOpen, { open: openBillShipFigures, close: closeBillShipFigures }] =
    useDisclosure(false);
  const [lettersRemarksOpen, { open: openLettersRemarks, close: closeLettersRemarks }] =
    useDisclosure(false);
  const [slopBunkersOpen, { open: openSlopBunkers, close: closeSlopBunkers }] =
    useDisclosure(false);

  function buildBasePayload() {
    const vals = form.getValues();
    const entries = vals.entries
      .map((e, i) => {
        const iso = combineDateTime(e.date, e.time);
        if (!iso) return null;
        return {
          occurredAt: iso,
          activityId: e.activityId ?? null,
          comment: e.comment || null,
          order: i,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
    return {
      cargoEstimates: vals.cargoEstimates,
      estimatesVersion: vals.estimatesVersion,
      lastPortId: vals.lastPortId ?? null,
      nextPortId: vals.nextPortId ?? null,
      pierId: vals.pierId ?? null,
      captain: vals.captain || null,
      mobileOnBoard: vals.mobileOnBoard || null,
      entries,
      bunkersData: sofData?.bunkersData ?? undefined,
      draftData: sofData?.draftData ?? undefined,
      sofParcelsData: sofData?.sofParcelsData ?? undefined,
      blFiguresData: sofData?.blFiguresData ?? undefined,
      shipFiguresData: sofData?.shipFiguresData ?? undefined,
      lettersData: sofData?.lettersData ?? undefined,
      remarksData: sofData?.remarksData ?? undefined,
      slopDischargedData: sofData?.slopDischargedData ?? undefined,
      bunkersReceivedData: sofData?.bunkersReceivedData ?? undefined,
      includeBunkersDraftParcel: vals.includeBunkersDraftParcel,
      includeBillShipFigures: vals.includeBillShipFigures,
      includeLettersRemarks: vals.includeLettersRemarks,
      includeSlopBunkers: vals.includeSlopBunkers,
    };
  }

  async function prepareSofEmail(type: 'SOF' | 'SOF_INTERIM') {
    if (saveMutation.isPending || !(await form.trigger())) return;
    const values = form.getValues();
    if (
      values.entries.some(
        (entry) =>
          (entry.date || entry.time || entry.activityId || entry.comment) &&
          !combineDateTime(entry.date, entry.time),
      )
    ) {
      notifications.show({
        color: 'red',
        message: 'Complete the date and time of each activity before preparing the SOF.',
      });
      return;
    }
    saveMutation.mutate(buildBasePayload(), {
      onSuccess: () => {
        setSofSendType(type);
        openSofEmail();
      },
    });
  }

  function handleClose() {
    if (saveMutation.isPending) return;
    if (formState.isDirty) {
      openConfirm();
    } else {
      onClose();
    }
  }

  function handleConfirmedClose() {
    closeConfirm();
    onClose();
  }

  function handleInsert() {
    const entries = form.getValues('entries');
    const previousDate = entries[entries.length - 1]?.date ?? null;

    append({
      // Consecutive SOF events normally occur on the same day. Copy the date
      // into the new row while keeping every other field ready for new input.
      date: previousDate ? new Date(previousDate) : null,
      time: '',
      activityId: null,
      activityLabel: '',
      comment: '',
    });
  }

  function onSubmit(vals: SofFormValues) {
    const entries = vals.entries
      .map((e, i) => {
        const iso = combineDateTime(e.date, e.time);
        if (!iso) return null;
        return {
          occurredAt: iso,
          activityId: e.activityId ?? null,
          comment: e.comment || null,
          order: i,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    saveMutation.mutate(
      {
        cargoEstimates: vals.cargoEstimates,
        estimatesVersion: vals.estimatesVersion,
        lastPortId: vals.lastPortId ?? null,
        nextPortId: vals.nextPortId ?? null,
        pierId: vals.pierId ?? null,
        captain: vals.captain || null,
        mobileOnBoard: vals.mobileOnBoard || null,
        includeBunkersDraftParcel: vals.includeBunkersDraftParcel,
        includeBillShipFigures: vals.includeBillShipFigures,
        includeLettersRemarks: vals.includeLettersRemarks,
        includeSlopBunkers: vals.includeSlopBunkers,
        entries,
      },
      {
        onSuccess: (saved) => {
          form.reset(buildDefaultValues(saved));
        },
      },
    );
  }

  return (
    <>
      <SofDialog
        opened={opened}
        onClose={handleClose}
        title={
          <>
            Statement of Facts
            {nomination && (
              <span className={styles.reference}>
                {[nomination.shipParticular.name, reference].filter(Boolean).join(' · ')}
              </span>
            )}
          </>
        }
        closeOnClickOutside={false}
      >
        {isLoading ? (
          <Text c="dimmed" size="sm" pb="md">
            Loading...
          </Text>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)}>
            <Stack gap="md">
              <Stack gap="sm" className={styles.panel}>
                <Controller
                  name="cargoEstimates"
                  control={control}
                  render={({ field }) => (
                    <CargoEstimatesFields value={field.value} onChange={field.onChange} />
                  )}
                />

                <Grid gutter="sm" align="flex-start">
                  <Grid.Col span={{ base: 12, sm: 4 }}>
                    <Controller
                      name="lastPortId"
                      control={control}
                      render={({ field }) => (
                        <EntityPicker
                          endpoint="/master-data/ports"
                          label="Last Port"
                          value={field.value}
                          onChange={field.onChange}
                          searchValue={lastPortSearch}
                          onSearchChange={setLastPortSearch}
                          selectedOption={toOption(sofData?.lastPort)}
                        />
                      )}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 4 }}>
                    <Controller
                      name="nextPortId"
                      control={control}
                      render={({ field }) => (
                        <EntityPicker
                          endpoint="/master-data/ports"
                          label="Next Port"
                          value={field.value}
                          onChange={field.onChange}
                          searchValue={nextPortSearch}
                          onSearchChange={setNextPortSearch}
                          selectedOption={toOption(sofData?.nextPort)}
                        />
                      )}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 4 }}>
                    <Controller
                      name="pierId"
                      control={control}
                      render={({ field }) => (
                        <EntityPicker
                          endpoint={
                            opPortId ? `/master-data/ports/${opPortId}/piers` : '/master-data/ports'
                          }
                          label="Berth"
                          value={field.value}
                          onChange={field.onChange}
                          searchValue={pierSearch}
                          onSearchChange={setPierSearch}
                          placeholder={opPortId ? 'Search piers...' : 'No op. port set'}
                          disabled={!opPortId}
                          selectedOption={toOption(sofData?.pier)}
                        />
                      )}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <TextInput label="Captain" {...register('captain')} />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <TextInput label="Mobile on Board" {...register('mobileOnBoard')} />
                  </Grid.Col>
                </Grid>
                <Text size="xs" c="dimmed">
                  Captain is the SOF display name. Set the captain’s email contact on the
                  nomination.
                </Text>
              </Stack>

              <Box className={`${styles.sheet} ${styles.timesheet}`}>
                <Group justify="space-between" className={styles.toolbar} gap="xs">
                  <Group gap={9}>
                    <h3 className={styles.sheetTitle}>Times Sheet</h3>
                    <span className={styles.count} aria-live="polite">
                      {fields.length} {fields.length === 1 ? 'event' : 'events'}
                    </span>
                  </Group>
                  <Group gap={7}>
                    <Button
                      type="button"
                      size="xs"
                      className={styles.add}
                      leftSection={<Icon name="plus" size={15} />}
                      onClick={handleInsert}
                      disabled={saveMutation.isPending}
                    >
                      Add row
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      className={styles.clear}
                      onClick={openClear}
                      disabled={!fields.length || saveMutation.isPending}
                    >
                      Clear all
                    </Button>
                  </Group>
                </Group>
                <div className={styles.scroller}>
                  <Table style={{ tableLayout: 'fixed' }} styles={{ td: { verticalAlign: 'top' } }}>
                    <Table.Thead>
                      <Table.Tr>
                        <ResizableTh
                          width={colWidths.date}
                          onResize={(e) => startResize('date', e)}
                        >
                          Date
                        </ResizableTh>
                        <ResizableTh
                          width={colWidths.time}
                          onResize={(e) => startResize('time', e)}
                        >
                          Time
                        </ResizableTh>
                        <ResizableTh
                          width={colWidths.activity}
                          onResize={(e) => startResize('activity', e)}
                        >
                          Activity
                        </ResizableTh>
                        <ResizableTh
                          width={colWidths.comment}
                          onResize={(e) => startResize('comment', e)}
                        >
                          Comment
                        </ResizableTh>
                        <ResizableTh
                          width={colWidths.actions}
                          onResize={(e) => startResize('actions', e)}
                        />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {fields.length === 0 && (
                        <Table.Tr>
                          <Table.Td colSpan={5}>
                            <Text c="dimmed" size="xs" ta="center" py="xs">
                              No entries yet. Select Add row to record an activity.
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      )}
                      {fields.map((field, index) => (
                        <Table.Tr key={field.id}>
                          <Table.Td data-label="Date" style={{ width: colWidths.date }}>
                            <Controller
                              name={`entries.${index}.date`}
                              control={control}
                              render={({ field: f }) => (
                                <DatePickerInput
                                  ref={f.ref}
                                  aria-label={`Date ${index + 1}`}
                                  value={f.value}
                                  onChange={(val) => {
                                    f.onChange(val);
                                    sortEntries();
                                  }}
                                  placeholder="Date"
                                  size="xs"
                                  clearable
                                  valueFormat="DD/MM/YYYY"
                                  styles={{ input: { fontSize: 12 } }}
                                />
                              )}
                            />
                          </Table.Td>
                          <Table.Td data-label="Time" style={{ width: colWidths.time }}>
                            <Controller
                              name={`entries.${index}.time`}
                              control={control}
                              render={({ field: f }) => (
                                <TimeInput24
                                  aria-label={`Time ${index + 1}`}
                                  value={f.value}
                                  onChange={(val) => {
                                    f.onChange(val);
                                    sortEntries();
                                  }}
                                  size="xs"
                                  styles={{ input: { fontSize: 12 } }}
                                />
                              )}
                            />
                          </Table.Td>
                          <Table.Td data-label="Activity" style={{ width: colWidths.activity }}>
                            <ActivityCell
                              control={control}
                              index={index}
                              catalog={activityCatalog}
                            />
                          </Table.Td>
                          <Table.Td data-label="Comment" style={{ width: colWidths.comment }}>
                            <Controller
                              name={`entries.${index}.comment`}
                              control={control}
                              render={({ field: f }) => (
                                <TextInput
                                  aria-label={`Comment ${index + 1}`}
                                  value={f.value}
                                  onChange={(e) => f.onChange(e.currentTarget.value)}
                                  onBlur={f.onBlur}
                                  size="xs"
                                  placeholder="Comment..."
                                  styles={{ input: { fontSize: 12 } }}
                                />
                              )}
                            />
                          </Table.Td>
                          <Table.Td style={{ width: colWidths.actions }}>
                            <ActionIcon
                              type="button"
                              size="md"
                              aria-label={`Remove row ${index + 1}`}
                              color="red"
                              variant="subtle"
                              onClick={() => remove(index)}
                              title="Remove row"
                            >
                              <Icon name="trash" size={15} />
                            </ActionIcon>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </div>
              </Box>

              <Stack className={styles.panel} gap="sm">
                <h3 className={styles.heading}>Supporting sections</h3>
                <div className={styles.sectionLinks}>
                  {(
                    [
                      {
                        name: 'includeBunkersDraftParcel',
                        label: 'Bunkers/Draft/Parcel',
                        open: openBunkersDraftParcel,
                      },
                      {
                        name: 'includeBillShipFigures',
                        label: 'Bill Fig./Ship Fig.',
                        open: openBillShipFigures,
                      },
                      {
                        name: 'includeLettersRemarks',
                        label: 'Letters/Remarks',
                        open: openLettersRemarks,
                      },
                      {
                        name: 'includeSlopBunkers',
                        label: 'Slop/B. Received',
                        open: openSlopBunkers,
                      },
                    ] as const
                  ).map((section) => (
                    <Box key={section.name} className={styles.link}>
                      <UnstyledButton
                        type="button"
                        className={styles.open}
                        onClick={section.open}
                        disabled={saveMutation.isPending}
                      >
                        {section.label}
                        <Icon name="right" size={16} />
                      </UnstyledButton>
                      <Controller
                        name={section.name}
                        control={control}
                        render={({ field }) => (
                          <Switch
                            size="sm"
                            label="Include in SOF"
                            aria-label={`${section.label}: include in SOF`}
                            checked={field.value}
                            disabled={saveMutation.isPending}
                            onChange={(event) => field.onChange(event.currentTarget.checked)}
                          />
                        )}
                      />
                    </Box>
                  ))}
                </div>
                <Text size="xs" c="dimmed">
                  Section switches apply to both SOF versions. Interim reports keep the call open.
                  Current edits are saved before preparing either message.
                </Text>
              </Stack>

              <Group
                className={styles.footer}
                justify="flex-end"
                gap="xs"
                wrap="wrap"
                aria-label="SOF actions"
              >
                {pedrId && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      color="#0e263d"
                      onClick={() => void prepareSofEmail('SOF_INTERIM')}
                      disabled={saveMutation.isPending}
                    >
                      Send Interim SOF
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="light"
                      className={styles.final}
                      onClick={() => void prepareSofEmail('SOF')}
                      disabled={saveMutation.isPending}
                    >
                      Send Final SOF
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  onClick={handleClose}
                  disabled={saveMutation.isPending}
                >
                  Close
                </Button>
                <Button size="sm" type="submit" loading={saveMutation.isPending}>
                  Save Draft
                </Button>
              </Group>
            </Stack>
          </form>
        )}
      </SofDialog>

      <Modal
        opened={confirmClear}
        onClose={cancelClear}
        title="Clear all timesheet rows?"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            This removes the rows from your current draft. The change is saved when you save or
            prepare a message.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={cancelClear} data-autofocus>
              Cancel
            </Button>
            <Button
              color="red"
              disabled={saveMutation.isPending}
              onClick={() => {
                remove();
                cancelClear();
              }}
            >
              Clear all
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Confirm close when dirty */}
      <Modal
        opened={confirmClose}
        onClose={closeConfirm}
        title="Unsaved changes"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">You have unsaved changes. Are you sure you want to close?</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={closeConfirm}>
              Keep editing
            </Button>
            <Button color="red" onClick={handleConfirmedClose}>
              Discard changes
            </Button>
          </Group>
        </Stack>
      </Modal>

      <SofBunkersDraftParcelModal
        nominationId={nominationId}
        opened={bunkersDraftParcelOpen}
        onClose={closeBunkersDraftParcel}
        sofData={sofData}
        isSaving={saveMutation.isPending}
        onSave={(data) => {
          saveMutation.mutate(
            { ...buildBasePayload(), ...data },
            { onSuccess: closeBunkersDraftParcel },
          );
        }}
      />

      <SofBillShipFiguresModal
        nominationId={nominationId}
        opened={billShipFiguresOpen}
        onClose={closeBillShipFigures}
        sofData={sofData}
        isSaving={saveMutation.isPending}
        onSave={(data) => {
          saveMutation.mutate(
            { ...buildBasePayload(), ...data },
            { onSuccess: closeBillShipFigures },
          );
        }}
      />

      <SofLettersRemarksModal
        nominationId={nominationId}
        opened={lettersRemarksOpen}
        onClose={closeLettersRemarks}
        sofData={sofData}
        isSaving={saveMutation.isPending}
        onSave={(data) => {
          saveMutation.mutate(
            { ...buildBasePayload(), ...data },
            { onSuccess: closeLettersRemarks },
          );
        }}
      />

      <SofSlopBunkersReceivedModal
        nominationId={nominationId}
        opened={slopBunkersOpen}
        onClose={closeSlopBunkers}
        sofData={sofData}
        isSaving={saveMutation.isPending}
        onSave={(data) => {
          saveMutation.mutate({ ...buildBasePayload(), ...data }, { onSuccess: closeSlopBunkers });
        }}
      />

      {pedrId && (
        <EmailComposeDrawer
          opened={sofEmailOpen}
          onClose={closeSofEmail}
          pedrId={pedrId}
          nominationId={nominationId}
          subDocType={sofSendType}
          defaultSubject={sofComposeData?.subject ?? ''}
          defaultBody={sofComposeData?.bodyText}
        />
      )}
    </>
  );
}
