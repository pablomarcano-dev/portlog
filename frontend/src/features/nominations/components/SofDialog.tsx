import type { ReactNode } from 'react';
import { Modal, Table, type ModalProps } from '@mantine/core';
import styles from './SofDialog.module.css';

export function SofDialog(props: ModalProps) {
  return (
    <Modal
      {...props}
      centered
      overlayProps={{ color: '#0e263d', backgroundOpacity: 0.56, blur: 2 }}
      closeButtonProps={{ 'aria-label': 'Close dialog' }}
      classNames={{
        content: styles.dialog,
        header: styles.header,
        title: styles.title,
        body: styles.body,
      }}
      xOffset="clamp(8px, 2vw, 18px)"
      yOffset="6dvh"
      radius={14}
      shadow="0 24px 48px -12px rgba(14,38,61,.3)"
    />
  );
}

// Keep wide supporting tables scrollable without moving their tools or footer.
export function SofDataTable({ children }: { children: ReactNode }) {
  return (
    <div className={styles.scroller}>
      <Table withColumnBorders style={{ tableLayout: 'fixed' }}>
        {children}
      </Table>
    </div>
  );
}
