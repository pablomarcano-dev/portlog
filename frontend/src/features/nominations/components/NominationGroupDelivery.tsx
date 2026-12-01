import { forwardRef, useImperativeHandle, useEffect, useState, useRef } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Radio,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  emailDispatchResponseSchema,
  groupEmailOptionsSchema,
  groupEmailPreviewSchema,
  type EmailDispatchResponse,
  type GroupEmailPlan,
  type GroupEmailPreview,
  type SubDocExtraData,
  type SubDocType,
} from '@portlog/schemas';
import { apiRequest } from '../../../lib/api/client';
import { apiSend } from '../../../lib/api/sendRequest';
import { printStoredEmail } from '../../../lib/printEmail';

export interface GroupDeliveryHandle {
  send: () => Promise<void>;
}
interface Props {
  nominationId: string;
  opened: boolean;
  subDocType: SubDocType;
  subject: string;
  bodyText: string;
  attachmentIds: string[];
  sofSubjectActivityId?: string;
  extraData?: SubDocExtraData;
  onBusyChange: (busy: boolean) => void;
}
export function formatGroupSendTime(value: string | null): string {
  return value
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Caracas',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(value)) + ' LT'
    : 'No confirmed group send recorded';
}
export const NominationGroupDelivery = forwardRef<GroupDeliveryHandle, Props>(
  function NominationGroupDelivery(props, ref) {
    const { nominationId, opened, subDocType, sofSubjectActivityId, onBusyChange } = props;
    const qc = useQueryClient();
    const [selected, setSelected] = useState<string[]>([]);
    const [mode, setMode] = useState<'separate' | 'combined'>('separate');
    const [sharedRemarks, setSharedRemarks] = useState('');
    const [overrides, setOverrides] = useState<Record<string, string>>({});
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<{
      plan: GroupEmailPlan;
      result: GroupEmailPreview;
    } | null>(null);
    const [receipts, setReceipts] = useState<EmailDispatchResponse[]>([]);
    const [completedIds, setCompletedIds] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const resultRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!busy && !preview && (error || receipts.length))
        resultRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [busy, preview, error, receipts.length]);
    const key = [
      'nomination',
      nominationId,
      'group-email-options',
      subDocType,
      sofSubjectActivityId ?? '',
    ];
    const options = useQuery({
      queryKey: key,
      enabled: opened,
      staleTime: 0,
      queryFn: async () => {
        const query = new URLSearchParams({
          subDocType,
          ...(sofSubjectActivityId ? { sofSubjectActivityId } : {}),
        });
        return groupEmailOptionsSchema.parse(
          await apiRequest(`/nominations/${nominationId}/group-email-options?${query}`),
        );
      },
    });
    useEffect(() => {
      setSelected([]);
      setMode('separate');
      setSharedRemarks('');
      setOverrides({});
      setPreview(null);
      setError(null);
      setReceipts([]);
      setCompletedIds([]);
    }, [opened, nominationId, subDocType]);
    useEffect(() => {
      onBusyChange(busy || !!preview);
      return () => onBusyChange(false);
    }, [busy, preview, onBusyChange]);
    function groupLabel(id: string) {
      return options.data?.groups.find((g) => g.id === id)?.name ?? id;
    }
    const effectiveMode = selected.length > 1 ? mode : 'separate';
    const mixedRemarks =
      effectiveMode === 'combined' &&
      new Set(selected.map((id) => (overrides[id] ?? sharedRemarks).trim())).size > 1;

    async function perform(plan: GroupEmailPlan, result: GroupEmailPreview) {
      setPreview(null);
      setBusy(true);
      setError(null);
      try {
        // Sequential, independent idempotent requests. Stop on the first failure:
        // completed groups remain visible and are excluded from the next attempt.
        for (const item of result.items) {
          const payload = {
            ...plan,
            groupIds: item.groupIds,
            groupRemarks: plan.groupRemarks.filter((r) => item.groupIds.includes(r.groupId)),
            confirmedDispatchIds: [...new Set(item.duplicates.map((d) => d.dispatchId))],
          };
          const receipt = await apiSend(
            `/nominations/${nominationId}/group-email-send`,
            payload,
            (raw) => emailDispatchResponseSchema.parse(raw),
          );
          if (!receipt.sentAt)
            throw new Error('Delivery is unconfirmed. Check Messages before resending.');
          setReceipts((previous) => [...previous, receipt]);
          setCompletedIds((previous) => [...new Set([...previous, ...item.groupIds])]);
          setSelected((previous) => previous.filter((id) => !item.groupIds.includes(id)));
          void qc.invalidateQueries({ queryKey: ['nomination', nominationId] });
          void qc.invalidateQueries({ queryKey: ['dispatch', 'log'] });
        }
        await options.refetch();
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Delivery failed. Check Messages before resending.',
        );
      } finally {
        setBusy(false);
      }
    }
    useImperativeHandle(ref, () => ({
      send: async () => {
        if (busy || preview) return;
        if (!options.data || options.isError || options.isFetching) {
          setError('Load the current assigned groups before sending.');
          return;
        }
        if (!selected.length) {
          setError('Select at least one nomination group.');
          return;
        }
        if (mixedRemarks) {
          setError('Different private remarks require separate emails.');
          return;
        }
        const plan: GroupEmailPlan = {
          subDocType,
          sofSubjectActivityId,
          subject: props.subject,
          bodyText: props.bodyText,
          attachmentIds: props.attachmentIds,
          groupIds: selected,
          mode: effectiveMode,
          sharedRemarks,
          groupRemarks: selected
            .filter((id) => Object.hasOwn(overrides, id))
            .map((groupId) => ({ groupId, remarks: overrides[groupId]! })),
          reportKey: options.data.reportKey,
          routingKey: options.data.routingKey,
          extraData: props.extraData,
        };
        setBusy(true);
        setError(null);
        try {
          const result = groupEmailPreviewSchema.parse(
            await apiRequest(`/nominations/${nominationId}/group-email-preview`, {
              method: 'POST',
              body: JSON.stringify(plan),
            }),
          );
          // Always review the per-audience body/envelope before the first batch.
          setPreview({ plan, result });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not prepare delivery.');
        } finally {
          setBusy(false);
        }
      },
    }));
    return (
      <Stack
        gap="sm"
        p="sm"
        style={{
          borderLeft: '3px solid var(--mantine-color-blue-6)',
          background: 'var(--mantine-color-gray-0)',
        }}
      >
        <Group justify="space-between">
          <Text fw={600} size="sm">
            Nomination message groups
          </Text>
          <Badge variant="light">{selected.length} selected</Badge>
        </Group>
        <Text size="xs" c="dimmed">
          One independent email per group by default. Branch and institutional CC recipients apply
          to every email.
        </Text>
        {options.isLoading && <Loader size="sm" />}
        {options.isError && (
          <Alert color="red" title="Could not load assigned groups">
            {String(options.error.message)}
            <Button variant="subtle" onClick={() => void options.refetch()}>
              Retry
            </Button>
          </Alert>
        )}
        {options.data?.groups.length === 0 && (
          <Alert color="yellow">
            No message group is assigned. Ask a Fleet Manager to configure the nomination.
          </Alert>
        )}
        {options.data?.groups.map((group) => (
          <Box
            key={group.id}
            py="xs"
            style={{ borderBottom: '1px solid var(--mantine-color-gray-3)' }}
          >
            <Checkbox
              data-testid={`group-recipient-${group.id}`}
              label={`${group.labels.join(' / ')} — ${group.name}`}
              description={`${group.addresses.length} recipients · Last sent: ${formatGroupSendTime(group.lastSentAt)}`}
              checked={selected.includes(group.id)}
              disabled={busy || !group.addresses.length}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((previous) =>
                  checked ? [...previous, group.id] : previous.filter((id) => id !== group.id),
                );
              }}
            />
            <Text size="xs" c="dimmed" ml={28} style={{ overflowWrap: 'anywhere' }}>
              {group.addresses.join('; ')}
            </Text>
            {selected.includes(group.id) && (
              <Box ml={28} mt="xs">
                {Object.hasOwn(overrides, group.id) ? (
                  <Stack gap="xs">
                    <Textarea
                      aria-label={`Exclusive remarks — ${group.name}`}
                      label={`Exclusive remarks — ${group.name}`}
                      description="Replaces shared remarks for this group. The shared body still goes to everyone."
                      value={overrides[group.id]}
                      onChange={(e) =>
                        setOverrides({ ...overrides, [group.id]: e.currentTarget.value })
                      }
                      minRows={2}
                      autosize
                    />
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() =>
                        setOverrides((previous) => {
                          const next = { ...previous };
                          delete next[group.id];
                          return next;
                        })
                      }
                    >
                      Use shared remarks
                    </Button>
                  </Stack>
                ) : (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => setOverrides({ ...overrides, [group.id]: '' })}
                  >
                    + Different remarks for {group.name}
                  </Button>
                )}
              </Box>
            )}
          </Box>
        ))}
        {!!options.data?.mandatoryCcAddresses.length && (
          <Text size="xs">Institutional CC: {options.data.mandatoryCcAddresses.join('; ')}</Text>
        )}
        {selected.length > 1 && (
          <Radio.Group
            label="Delivery mode"
            value={mode}
            onChange={(v) => setMode(v as 'separate' | 'combined')}
          >
            <Stack gap="xs" mt="xs">
              <Radio value="separate" label="Separate emails — keep group addresses private" />
              <Radio
                value="combined"
                label="Combine selected groups in one email — addresses are visible together"
              />
            </Stack>
          </Radio.Group>
        )}
        {mixedRemarks && (
          <Alert color="red">
            Selected groups have different remarks. Use separate emails to preserve confidentiality.
          </Alert>
        )}
        <Textarea
          aria-label="Shared remarks"
          label="Shared remarks"
          description="Included for each selected group unless its exclusive remarks replace this text. The body below is shared by every group."
          value={sharedRemarks}
          onChange={(e) => setSharedRemarks(e.currentTarget.value)}
          minRows={2}
          autosize
        />
        <Box ref={resultRef}>
          {error && (
            <Alert color="red" title="Delivery stopped">
              {error}
              <Text size="xs" mt="xs">
                Confirmed groups are excluded from the remaining selection. Unconfirmed deliveries
                require review in Messages.
              </Text>
            </Alert>
          )}
          {!!receipts.length && (
            <Alert
              color="green"
              title={`${receipts.length} email${receipts.length === 1 ? '' : 's'} confirmed sent`}
            >
              <Text size="sm">Delivered groups: {completedIds.map(groupLabel).join('; ')}</Text>
              {receipts.map((receipt) => (
                <Button
                  key={receipt.id}
                  size="compact-xs"
                  variant="subtle"
                  onClick={() =>
                    printStoredEmail({
                      ...receipt,
                      sentAt: receipt.sentAt!,
                      type: receipt.subDocType,
                    })
                  }
                >
                  Print sent copy — {receipt.toAddresses.join('; ')}
                </Button>
              ))}
            </Alert>
          )}
        </Box>
        <Modal
          opened={!!preview}
          onClose={() => !busy && setPreview(null)}
          title="Review group delivery"
          size="lg"
          closeOnClickOutside={false}
          closeOnEscape={!busy}
        >
          {preview && (
            <Stack>
              <Text size="sm">
                {preview.result.items.length} independent email
                {preview.result.items.length === 1 ? '' : 's'}. Each preview shows its exact
                recipients and remarks.
              </Text>
              {preview.result.items.map((item, index) => (
                <Stack
                  key={index}
                  gap="xs"
                  p="sm"
                  style={{ border: '1px solid var(--mantine-color-gray-3)' }}
                >
                  <Text fw={600}>{item.groupIds.map(groupLabel).join(' + ')}</Text>
                  <Text size="xs">To: {item.toAddresses.join('; ')}</Text>
                  <Text size="xs">CC: {item.ccAddresses.join('; ') || 'None'}</Text>
                  {!!item.duplicates.length && (
                    <Alert color="yellow" title="This report was already sent">
                      {item.duplicates.map((d) => (
                        <Text key={d.groupId} size="sm">
                          {groupLabel(d.groupId)} — {formatGroupSendTime(d.sentAt)}
                        </Text>
                      ))}
                      <Text size="sm">Confirm only if you intend to send this report again.</Text>
                    </Alert>
                  )}
                  <Text
                    component="pre"
                    size="xs"
                    style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}
                  >
                    {item.bodyText}
                  </Text>
                </Stack>
              ))}
              <Group justify="flex-end">
                <Button variant="default" onClick={() => setPreview(null)}>
                  Cancel
                </Button>
                <Button onClick={() => void perform(preview.plan, preview.result)}>
                  {preview.result.items.some((item) => item.duplicates.length)
                    ? 'Yes, send again'
                    : 'Send reviewed emails'}
                </Button>
              </Group>
            </Stack>
          )}
        </Modal>
      </Stack>
    );
  },
);
