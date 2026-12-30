import { ActionIcon, Button, Group, Menu, Modal, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Icon } from '../Brand';
import styles from './Directory.module.css';

export interface ButtonBarProps {
  isAdm: boolean;
  isSubmitting: boolean;
  isDirty: boolean;
  currentIndex: number;
  count: number;
  loading: boolean;
  title: string;
  onPrior: () => void;
  onNext: () => void;
  onFirst: () => void;
  onLast: () => void;
  onDelete?: (id: string) => Promise<void>;
  onCancel: () => void;
  selectedId: string | null;
}

export function ButtonBar({
  isAdm,
  isSubmitting,
  isDirty,
  currentIndex,
  count,
  loading,
  title,
  onPrior,
  onNext,
  onFirst,
  onLast,
  onDelete,
  onCancel,
  selectedId,
}: ButtonBarProps) {
  const [deleteOpened, { open: openDelete, close: closeDelete }] = useDisclosure(false);

  async function handleConfirmDelete() {
    if (onDelete && selectedId) {
      await onDelete(selectedId);
    }
    closeDelete();
  }

  const busy = isSubmitting || loading;
  const last = currentIndex === count - 1;

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.recordTitle}>
          <h3>{title}</h3>
          {count > 0 && (
            <Menu position="bottom-start">
              <Menu.Target>
                <ActionIcon
                  type="button"
                  variant="subtle"
                  color="gray"
                  title="Browse records"
                  aria-label="Browse records"
                  disabled={isSubmitting}
                >
                  <Icon name="down" size={16} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>
                  {currentIndex === -1
                    ? 'Browse records'
                    : `Record ${currentIndex + 1} of ${count}`}
                </Menu.Label>
                <Menu.Item onClick={onFirst} disabled={currentIndex === 0}>
                  First record
                </Menu.Item>
                <Menu.Item onClick={onPrior} disabled={currentIndex <= 0}>
                  Previous record
                </Menu.Item>
                <Menu.Item onClick={onNext} disabled={last}>
                  Next record
                </Menu.Item>
                <Menu.Item onClick={onLast} disabled={last}>
                  Last record
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </div>
        <Group gap={8} className={styles.actions}>
          {isAdm && selectedId && onDelete && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              color="red"
              onClick={openDelete}
              disabled={busy}
              title="Delete record"
            >
              Delete
            </Button>
          )}
          <Button
            type="button"
            variant="default"
            size="xs"
            onClick={onCancel}
            disabled={!isDirty || busy}
            title="Cancel changes"
          >
            Cancel
          </Button>
          <Button
            size="xs"
            type="submit"
            disabled={loading}
            loading={isSubmitting}
            title="Accept / Save"
          >
            Save changes
          </Button>
        </Group>
      </div>
      <Modal opened={deleteOpened} onClose={closeDelete} title="Confirm Delete" centered size="sm">
        <Text size="sm" mb="md">
          Are you sure you want to delete this record? This action cannot be undone.
        </Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" size="sm" onClick={closeDelete}>
            Cancel
          </Button>
          <Button color="red" size="sm" onClick={() => void handleConfirmDelete()}>
            Delete
          </Button>
        </Group>
      </Modal>
    </>
  );
}
