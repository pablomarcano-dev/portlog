import classes from './CallDetail.module.css';
import { useState, useEffect } from 'react';
import { Text, Button } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { NominationParcelRead, SubDocType } from '@portlog/schemas';
import { EmailComposeDrawer } from './EmailComposeDrawer';
import { EtaAnswerModal } from './EtaAnswerModal';
import { CargoUpdateModal } from './CargoUpdateModal';
import { OperationalUpdateModal } from './OperationalUpdateModal';
import { SofTimesheetModal } from './SofTimesheetModal';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface EmailActionsPanelProps {
  nominationId: string;
  opPortId?: string | null;
  pedrId: string;
  vesselName?: string;
  parcels?: NominationParcelRead[];
  /** When set, immediately opens the drawer for this sub-doc type */
  externalOpen?: SubDocType | null;
  /** Called after the externally-triggered drawer is opened (so caller can clear externalOpen) */
  onExternalOpenHandled?: () => void;
}

// ---------------------------------------------------------------------------
// Sub-document action button definitions
// ---------------------------------------------------------------------------

interface SubDocAction {
  type: SubDocType | 'ETA' | 'OPERATIONAL_MODES';
  label: string;
  subjectTemplate: (vesselName: string) => string;
  /** Stories beyond M4-S6 that have not been wired yet */
  future?: boolean;
}

const ACTIONS: SubDocAction[] = [
  {
    type: 'ACKNOWLEDGEMENT',
    label: 'Acknowledgement',
    subjectTemplate: (v) => `Acknowledgement of Nomination — ${v}`,
  },
  {
    type: 'PREARRIVAL',
    label: 'Prearrival',
    subjectTemplate: (v) => `Pre-Arrival Notification — ${v}`,
  },
  {
    // ETA opens the two-step EtaAnswerModal, not a direct compose drawer
    type: 'ETA',
    label: 'E.T.A.',
    subjectTemplate: () => '',
  },
  {
    type: 'NOR',
    label: 'NOR',
    subjectTemplate: (v) => `Notice of Readiness — ${v}`,
  },
  {
    type: 'ETA_RECAP',
    label: "ETA's Recaps",
    subjectTemplate: (v) => `${v} — E.T.A's Recaps & N.O.R. Tendered`,
  },
  {
    type: 'SOF',
    label: 'Statement of Facts',
    subjectTemplate: (v) => `Statement of Facts — ${v}`,
  },
  { type: 'OPERATIONAL_MODES', label: 'Operational Update', subjectTemplate: () => '' },
];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function EmailActionsPanel({
  nominationId,
  opPortId,
  pedrId,
  vesselName = '',
  parcels = [],
  externalOpen,
  onExternalOpenHandled,
}: EmailActionsPanelProps) {
  const [activeDrawer, setActiveDrawer] = useState<SubDocType | null>(null);
  const [etaOpen, setEtaOpen] = useState(false);
  const [cargoUpdateOpen, setCargoUpdateOpen] = useState(false);
  const [operationalUpdateOpen, setOperationalUpdateOpen] = useState(false);
  const [cargoUpdateDefaults, setCargoUpdateDefaults] = useState<{
    date: Date;
    time: string;
    automatic: boolean;
  }>();
  const [sofOpened, { open: openSof, close: closeSof }] = useDisclosure(false);

  useEffect(() => {
    if (externalOpen) {
      if (externalOpen === 'OPERATIONAL_UPDATE') {
        setOperationalUpdateOpen(true);
      } else if (externalOpen === 'SOF') {
        openSof();
      } else {
        setActiveDrawer(externalOpen);
      }
      onExternalOpenHandled?.();
    }
  }, [externalOpen, onExternalOpenHandled, openSof]);

  function handleActionClick(type: SubDocAction['type']) {
    if (type === 'OPERATIONAL_MODES') {
      setOperationalUpdateOpen(true);
    } else if (type === 'ETA') {
      setEtaOpen(true);
    } else if (type === 'SOF') {
      openSof();
    } else {
      setActiveDrawer(type as SubDocType);
    }
  }

  function closeDrawer() {
    setActiveDrawer(null);
  }

  const activeAction = ACTIONS.find((a) => a.type === activeDrawer);

  return (
    <>
      <div className={classes.bar}>
        <span className={classes.barLabel}>
          Actions <span>· Operational flow</span>
        </span>
        <div className={classes.actions} role="toolbar" aria-label="Nomination actions">
          {ACTIONS.map((action, index) => (
            <Button
              className={classes.action}
              data-sof={action.type === 'SOF' || undefined}
              leftSection={
                <span aria-hidden="true" className={classes.step} data-step={index + 1} />
              }
              key={action.type}
              variant="light"
              size="xs"
              disabled={action.future}
              onClick={() => !action.future && handleActionClick(action.type)}
            >
              {action.label}
              {action.future && (
                <Text component="span" size="xs" c="dimmed" ml={4}>
                  (soon)
                </Text>
              )}
            </Button>
          ))}
        </div>
      </div>

      <OperationalUpdateModal
        opened={operationalUpdateOpen}
        onClose={() => setOperationalUpdateOpen(false)}
        onCargo={(defaults) => {
          setCargoUpdateDefaults(defaults);
          setCargoUpdateOpen(true);
        }}
        nominationId={nominationId}
        pedrId={pedrId}
      />

      {/* ETA — two-step Answer ETA modal */}
      <EtaAnswerModal
        opened={etaOpen}
        onClose={() => setEtaOpen(false)}
        nominationId={nominationId}
        pedrId={pedrId}
        vesselName={vesselName}
      />

      {/* Cargo Update — editable parcel table modal */}
      <CargoUpdateModal
        opened={cargoUpdateOpen}
        onClose={() => setCargoUpdateOpen(false)}
        nominationId={nominationId}
        pedrId={pedrId}
        initialParcels={parcels}
        updateDefaults={cargoUpdateDefaults}
      />

      {/* Compose drawer — for all other actions */}
      {activeAction && activeAction.type !== 'ETA' && activeAction.type !== 'CARGO_UPDATE' && (
        <EmailComposeDrawer
          opened={activeDrawer !== null}
          onClose={closeDrawer}
          pedrId={pedrId}
          nominationId={nominationId}
          subDocType={activeAction.type as SubDocType}
          defaultSubject={activeAction.subjectTemplate(vesselName)}
        />
      )}

      <SofTimesheetModal
        nominationId={nominationId}
        pedrId={pedrId}
        opPortId={opPortId}
        opened={sofOpened}
        onClose={closeSof}
      />
    </>
  );
}
