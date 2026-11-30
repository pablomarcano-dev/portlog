import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Stack,
  Text,
  Button,
  Group,
  NumberInput,
  Select,
  Divider,
  Checkbox,
  Paper,
  SimpleGrid,
  Alert,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  formatNoticeDate,
  getUpdateSubjectParts,
  formatCargoEstimates,
  CargoEstimatesSchema,
  formatCargoUpdateFigure,
  resolveTransferRateUnit,
  type NominationParcelRead,
  type CargoEstimates,
} from '@portlog/schemas';
import { nominationsApi } from '../api';
import { useNominationCompose } from '../api/useNominationCompose';
import { nominationSofQueryOptions } from '../hooks/useNominationSof';
import { useCurrentUser } from '../../../lib/auth/queries';
import { parseDateInput } from '../../../lib/format/datetime';
import { cargoFigureLine, cargoUpdateSubject } from '../noticeText';
import { EmailComposeDrawer } from './EmailComposeDrawer';
import { TimeInput24 } from '../../../components/inputs/TimeInput24';
import { CargoEstimatesFields } from './CargoEstimatesFields';

interface Props {
  opened: boolean;
  onClose: () => void;
  nominationId: string;
  pedrId: string;
  initialParcels: NominationParcelRead[];
  updateDefaults?: { date: Date; time: string; automatic: boolean };
}
const EMPTY: CargoEstimates = { etc: null, etdBerth: null, etd: null };

export function CargoUpdateModal({
  opened,
  onClose,
  nominationId,
  pedrId,
  initialParcels,
  updateDefaults,
}: Props) {
  const qc = useQueryClient();
  const { data: user } = useCurrentUser();
  const management = user?.role === 'ADM' || user?.role === 'FLT';
  const sof = useQuery({
    ...nominationSofQueryOptions(nominationId),
    enabled: opened,
    staleTime: 0,
  });
  const nomination = useQuery({
    queryKey: ['nominations', nominationId, 'cargo-snapshot'],
    queryFn: () => nominationsApi.get(nominationId),
    enabled: opened,
    staleTime: 0,
  });
  const nominationVersion = useRef('');
  const initialized = useRef(false);
  const version = useRef(0);
  const [rows, setRows] = useState<NominationParcelRead[]>([]);
  const [estimates, setEstimates] = useState<CargoEstimates>(EMPTY);
  const stamp = getUpdateSubjectParts(new Date(), false);
  const [date, setDate] = useState<Date | null>(new Date(stamp.year, stamp.month - 1, stamp.day));
  const [time, setTime] = useState(stamp.time);
  const automatic = useRef(true);
  const [composeOpen, setComposeOpen] = useState(false);
  const [email, setEmail] = useState({ body: '', subject: '' });
  const { data: composeData } = useNominationCompose(nominationId, 'CARGO_UPDATE');

  useEffect(() => {
    if (!opened) {
      initialized.current = false;
      return;
    }
    if (
      initialized.current ||
      !sof.data ||
      sof.isFetching ||
      !nomination.data ||
      nomination.isFetching
    )
      return;
    initialized.current = true;
    setRows(
      nomination.data.parcels.map((parcel) => ({
        ...parcel,
        includeInCargoUpdate: parcel.includeInCargoUpdate ?? true,
        qtyToGo: parcel.qtyToGo ?? Math.max(0, (parcel.quantity ?? 0) - (parcel.qtyOnBoard ?? 0)),
      })),
    );
    setEstimates(sof.data.cargoEstimates);
    version.current = sof.data.estimatesVersion;
    nominationVersion.current = nomination.data.updatedAt.toISOString();
    if (updateDefaults) {
      setDate(updateDefaults.date);
      setTime(updateDefaults.time);
      automatic.current = updateDefaults.automatic;
    }
  }, [
    opened,
    initialParcels,
    sof.data,
    sof.isFetching,
    nomination.data,
    nomination.isFetching,
    updateDefaults,
  ]);

  const save = useMutation({
    mutationFn: () =>
      nominationsApi.updateCargo(nominationId, {
        parcels: rows,
        cargoEstimates: estimates,
        estimatesVersion: version.current,
        expectedUpdatedAt: nominationVersion.current,
      }),
    onSuccess: (saved) => {
      version.current = saved.estimatesVersion;
      nominationVersion.current = saved.updatedAt;
      void qc.invalidateQueries({ queryKey: ['nominations'] });
      qc.removeQueries({ queryKey: ['nomination', nominationId, 'compose'] });
      notifications.show({
        color: 'green',
        message: 'Cargo figures and shared SOF estimates saved.',
      });
    },
    onError: (error) =>
      notifications.show({
        color: 'red',
        message: error instanceof Error ? error.message : 'Could not save cargo update.',
      }),
  });
  function patch(index: number, value: Partial<NominationParcelRead>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...value } : row)));
  }
  async function prepare() {
    if (!composeData || !rows.some((row) => row.includeInCargoUpdate !== false)) return;
    try {
      await save.mutateAsync();
    } catch {
      return;
    }
    const selected = rows.filter((row) => row.includeInCargoUpdate !== false);
    const operation = selected
      .map((row) =>
        [row.operation, formatCargoUpdateFigure(row.quantity), row.unit, row.product]
          .filter(Boolean)
          .join(' '),
      )
      .join('; ');
    const header = composeData.bodyText
      .split(/\n\s*\n/)[0]!
      .replace(/^Operation:.*$/m, `Operation: ${operation}`);
    const parcels = selected
      .map((row) =>
        [
          '------------------------------------------------------',
          `${formatNoticeDate(date)} ${time} Cargo Update - ${row.product}`,
          '------------------------------------------------------',
          cargoFigureLine('Quantity', row.quantity ?? 0, row.unit),
          cargoFigureLine('Quantity On Board', row.qtyOnBoard ?? 0, row.qtyOnBoardUnit || row.unit),
          cargoFigureLine('Quantity To Go', row.qtyToGo ?? 0, row.qtyToGoUnit || row.unit),
          cargoFigureLine(
            'Loading Rate',
            row.loadingRate ?? 0,
            resolveTransferRateUnit(row.loadingRateUnit, row.unit),
          ),
        ].join('\n'),
      )
      .join('\n\n');
    const closing = composeData.bodyText.indexOf('Remarks:');
    setEmail({
      subject: cargoUpdateSubject(composeData.subject, date, time, automatic.current),
      body: [
        header,
        parcels,
        formatCargoEstimates(estimates),
        closing >= 0 ? composeData.bodyText.slice(closing) : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });
    setComposeOpen(true);
  }
  const ready = initialized.current && !sof.isError && !nomination.isError;
  const validEstimates = CargoEstimatesSchema.safeParse(estimates).success;
  return (
    <>
      <Modal
        opened={opened && !composeOpen}
        onClose={onClose}
        title="Cargo Update"
        size="min(1000px, calc(100vw - 32px))"
      >
        <Stack gap="md">
          {(sof.isError || nomination.isError) && (
            <Alert color="red">
              Could not load shared estimates.{' '}
              <Button
                variant="subtle"
                onClick={() => {
                  void sof.refetch();
                  void nomination.refetch();
                }}
              >
                Retry
              </Button>
            </Alert>
          )}
          <Group align="flex-end">
            <DateInput
              label="Date Update"
              valueFormat="DD/MM/YYYY"
              dateParser={parseDateInput}
              value={date}
              onChange={(value) => {
                automatic.current = false;
                setDate(value);
              }}
            />
            <TimeInput24
              label="Time"
              value={time}
              onChange={(value) => {
                automatic.current = false;
                setTime(value);
              }}
            />
          </Group>
          <CargoEstimatesFields value={estimates} onChange={setEstimates} disabled={!ready} />
          <Text size="xs" c="dimmed">
            Estimates are shared with Statement of Facts. Clearing a field clears that estimate in
            both forms. Quantities are rounded for the message; stored precision is retained.
          </Text>
          <Divider />
          {rows.length === 0 && (
            <Text c="dimmed">No nominated cargoes. Add cargoes to the nomination first.</Text>
          )}
          {rows.map((row, index) => (
            <Paper key={index} withBorder p="md" radius="md">
              <Stack gap="sm">
                <Checkbox
                  label={`${row.product} — ${row.operation || 'Cargo'}`}
                  checked={row.includeInCargoUpdate !== false}
                  onChange={(event) =>
                    patch(index, { includeInCargoUpdate: event.currentTarget.checked })
                  }
                />
                <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
                  <NumberInput
                    label={`Nominated (${row.unit})`}
                    value={row.quantity ?? 0}
                    min={0}
                    readOnly={!management}
                    onChange={(value) =>
                      patch(index, {
                        quantity: Number(value) || 0,
                        qtyToGo: Math.max(0, (Number(value) || 0) - (row.qtyOnBoard ?? 0)),
                      })
                    }
                  />
                  <NumberInput
                    label={`On board (${row.qtyOnBoardUnit || row.unit})`}
                    value={row.qtyOnBoard ?? 0}
                    min={0}
                    onChange={(value) =>
                      patch(index, {
                        qtyOnBoard: Number(value) || 0,
                        qtyToGo: Math.max(0, (row.quantity ?? 0) - (Number(value) || 0)),
                      })
                    }
                  />
                  <NumberInput
                    label={`To go (${row.qtyToGoUnit || row.unit})`}
                    value={row.qtyToGo ?? Math.max(0, (row.quantity ?? 0) - (row.qtyOnBoard ?? 0))}
                    min={0}
                    onChange={(value) => patch(index, { qtyToGo: Number(value) || 0 })}
                  />
                  <NumberInput
                    label={`Loading rate (${resolveTransferRateUnit(row.loadingRateUnit, row.unit)})`}
                    value={row.loadingRate ?? 0}
                    min={0}
                    onChange={(value) => patch(index, { loadingRate: Number(value) || 0 })}
                  />
                </SimpleGrid>
                <SimpleGrid cols={{ base: 1, sm: 3 }}>
                  {(['qtyOnBoardUnit', 'qtyToGoUnit', 'loadingRateUnit'] as const).map((key) => (
                    <Select
                      key={key}
                      label={
                        key === 'qtyOnBoardUnit'
                          ? 'On board unit'
                          : key === 'qtyToGoUnit'
                            ? 'To go unit'
                            : 'Rate unit'
                      }
                      data={[
                        ...new Set([
                          row[key] || '',
                          row.unit,
                          `${row.unit}/Hr`,
                          'BBLS',
                          'MT',
                          'BBLS/HR',
                          'MT/HR',
                        ]),
                      ].filter(Boolean)}
                      value={
                        row[key] ||
                        (key === 'loadingRateUnit'
                          ? resolveTransferRateUnit(null, row.unit)
                          : row.unit)
                      }
                      onChange={(value) => patch(index, { [key]: value || '' })}
                    />
                  ))}
                </SimpleGrid>
              </Stack>
            </Paper>
          ))}
          <Group justify="space-between">
            <Button
              disabled={
                !ready ||
                !validEstimates ||
                !composeData ||
                !rows.some((row) => row.includeInCargoUpdate !== false)
              }
              loading={save.isPending}
              onClick={() => void prepare()}
            >
              Prepare Message
            </Button>
            <Group>
              <Button variant="default" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="light"
                disabled={!ready || !validEstimates}
                loading={save.isPending}
                onClick={() => save.mutate()}
              >
                Save as Draft
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
      <EmailComposeDrawer
        opened={composeOpen}
        onClose={() => setComposeOpen(false)}
        pedrId={pedrId}
        nominationId={nominationId}
        subDocType="CARGO_UPDATE"
        defaultSubject={composeData?.subject ?? ''}
        subjectOverride={email.subject}
        defaultBody={email.body}
      />
    </>
  );
}
