import classes from './CallDetail.module.css';
import { NominationInstructionsPreviewButton } from './NominationInstructionsPreviewButton';
import { useState } from 'react';
import { Button, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useIsMutating, useMutation } from '@tanstack/react-query';
import { nominationsApi } from '../api';
import { AdministrativeNominationSourceCheck } from './AdministrativeNominationSourceCheck';
import {
  AdministrativeNominationBilling,
  administrativeBillingQueryKey,
} from './AdministrativeNominationBilling';

interface Props {
  nominationId: string;
  reference: string;
  disabled: boolean;
  settingsPending: boolean;
}

export function AdministrativeNominationInstructionsAction({
  nominationId,
  reference,
  disabled,
  settingsPending,
}: Props) {
  const [billingOpen, setBillingOpen] = useState(false);
  const billingPending = useIsMutating({
    mutationKey: administrativeBillingQueryKey(nominationId),
  });
  const download = useMutation({
    mutationFn: () => nominationsApi.administrativeNominationInstructionsDocx(nominationId),
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${reference.replaceAll('/', '-')}-administrative-nomination-instructions.docx`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onError: (error) =>
      notifications.show({
        title: 'No se pudo descargar el documento administrativo',
        message: error instanceof Error ? error.message : 'Inténtalo de nuevo.',
        color: 'red',
      }),
  });

  return (
    <Stack gap="xs" className={classes.administrative}>
      <Tooltip
        label="Uses this nomination, client instructions and billing recipients."
        events={{ hover: true, focus: true, touch: true }}
        multiline
        w={240}
      >
        <Text component="span" tabIndex={0} fw={600} size="sm">
          NI Administrativo
        </Text>
      </Tooltip>
      <Text size="xs" c="dimmed" className={classes.code}>
        SNCA-RG-AGN-002
      </Text>
      <div className={classes.documentActions}>
        <NominationInstructionsPreviewButton
          nominationId={nominationId}
          kind="administrative"
          disabled={settingsPending || billingPending > 0}
        />
        <Button
          size="xs"
          variant="light"
          loading={download.isPending}
          disabled={settingsPending || billingPending > 0}
          onClick={() => download.mutate()}
        >
          Word (.docx)
        </Button>
        <Button size="xs" variant="default" onClick={() => setBillingOpen(true)}>
          {disabled ? 'View Billing Recipients' : 'Billing Recipients'}
        </Button>
        <AdministrativeNominationSourceCheck
          nominationId={nominationId}
          disabled={settingsPending || billingPending > 0}
        />
      </div>
      <Modal
        opened={billingOpen}
        onClose={() => setBillingOpen(false)}
        title="Destinatarios de facturación"
        size="lg"
      >
        <AdministrativeNominationBilling nominationId={nominationId} disabled={disabled} />
      </Modal>
    </Stack>
  );
}
