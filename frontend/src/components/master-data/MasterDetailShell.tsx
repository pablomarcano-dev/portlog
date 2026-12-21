import { hasManagementAccess } from '@portlog/schemas';
/**
 * MasterDetailShell — Reusable master/detail layout for all M2 master-data screens.
 *
 * ## Usage
 * ```tsx
 * <MasterDetailShell
 *   entityKey="flags"
 *   schema={FlagCreateSchema}
 *   listQuery={flagsQuery}
 *   selectedId={selectedId}
 *   onSelect={setSelectedId}
 *   loadById={flagsApi.get}
 *   onSave={async (values) => { await createOrUpdate(values); }}
 *   onDelete={async (id) => { await flagsApi.delete(id); }}
 *   searchFn={async (q) => flagsApi.search(q)}
 * >
 *   {(form) => (
 *     <>
 *       <TextInput label="Name" {...form.register('name')} />
 *     </>
 *   )}
 * </MasterDetailShell>
 * ```
 *
 * ## Shell responsibilities
 * - Owns the `<FormProvider>` so child fields call `useFormContext()` normally.
 * - Renders `<CommentarioField>` unless showComments is false.
 * - Owns list navigation (Prior/Next/First/Last) since it owns the list state.
 * - `Delete` button is only visible when `user.role === 'ADM'`.
 * - Calls `notifications.show` on successful save.
 *
 * ## Entity form contract
 * The `children` render-prop receives the `UseFormReturn<TForm>` instance.
 * When showComments is true, TForm includes an optional `comments` field.
 * Entity forms render only their domain-specific fields inside the children slot.
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Grid,
  Stack,
  Paper,
  Box,
  Text,
  ScrollArea,
  Loader,
  Center,
  Alert,
  Divider,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useForm, FormProvider } from 'react-hook-form';
import type { UseFormReturn, FieldValues, FieldErrors } from 'react-hook-form';
import { zodResolver } from '../../lib/zodResolver';
import type { ZodType } from 'zod';
import type { UseQueryResult } from '@tanstack/react-query';
import { useCurrentUser } from '../../lib/auth/queries';
import { FlashSearch } from './FlashSearch';
import type { FlashSearchResult } from './FlashSearch';
import { CommentarioField } from './CommentarioField';
import { ButtonBar } from './ButtonBar';

export interface ListItem {
  id: string;
  label: string;
}

export interface MasterDetailShellProps<TForm extends FieldValues> {
  /** Unique key for this entity type — used for query keys and aria labels. */
  entityKey: string;
  showComments?: boolean;
  newValues?: TForm;
  /** Zod schema for the form. Includes optional `comments` when showComments is true. */
  schema: ZodType<TForm, unknown>;
  /** TanStack Query result providing the full list of records. */
  listQuery: UseQueryResult<{ items: ListItem[] }>;
  /** Currently selected record id, or null if none selected / new record. */
  selectedId: string | null;
  /** Called when user selects a list item or when shell navigates (Prior/Next/etc). */
  onSelect: (id: string | null) => void;
  /** Async function that returns form default values for a given id. */
  loadById: (id: string) => Promise<TForm>;
  /** Called on form submission. Receives validated form values. */
  onSave: (values: TForm) => Promise<void>;
  /** Called after delete confirmation. ADM only. */
  onDelete?: (id: string) => Promise<void>;
  /** Optional print handler (no-op in M2; PDF generation deferred to M4). */
  onPrint?: () => void;
  /** Search function for the Flash Search panel. Debounced 300ms by FlashSearch. */
  searchFn: (q: string) => Promise<FlashSearchResult[]>;
  /** Whether more pages are available beyond what `listQuery.data.items` currently holds. */
  hasMore?: boolean;
  /** Whether the next page is currently being fetched. */
  isLoadingMore?: boolean;
  /** Called when the list is scrolled near the bottom and `hasMore` is true. */
  onLoadMore?: () => void;
  /** Render-prop slot for entity-specific form fields. Receives the form instance. */
  children: (form: UseFormReturn<TForm>) => ReactNode;
}

/**
 * Main reusable shell. Generic over TForm to carry Zod/RHF types end-to-end.
 */
export function MasterDetailShell<TForm extends FieldValues>({
  entityKey,
  showComments = true,
  newValues,
  schema,
  listQuery,
  selectedId,
  onSelect,
  loadById,
  onSave,
  onDelete,
  onPrint,
  searchFn,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  children,
}: MasterDetailShellProps<TForm>) {
  const { data: currentUser } = useCurrentUser();
  const isAdm = hasManagementAccess(currentUser);

  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState('');
  const listViewportRef = useRef<HTMLDivElement>(null);

  const handleListScrollPositionChange = useCallback(() => {
    if (!onLoadMore || !hasMore || isLoadingMore) return;
    const viewport = listViewportRef.current;
    if (!viewport) return;
    const { scrollTop, scrollHeight, clientHeight } = viewport;
    if (scrollHeight - scrollTop - clientHeight < 120) {
      onLoadMore();
    }
  }, [onLoadMore, hasMore, isLoadingMore]);

  const form = useForm<TForm>({
    resolver: zodResolver(schema),
  });

  const { handleSubmit, reset, formState } = form;

  // Load detail data whenever selectedId changes
  useEffect(() => {
    if (selectedId === null) {
      reset(newValues);
      setLoadError(null);
      return;
    }
    setIsLoadingDetail(true);
    setLoadError(null);
    loadById(selectedId)
      .then((values) => {
        reset(values);
      })
      .catch(() => {
        setLoadError('Failed to load record. Please try again.');
      })
      .finally(() => {
        setIsLoadingDetail(false);
      });
  }, [selectedId, loadById, reset, newValues]);

  const onSubmit = useCallback(
    async (values: TForm) => {
      try {
        await onSave(values);
      } catch (err: unknown) {
        notifications.show({
          color: 'red',
          title: 'Save failed',
          message: err instanceof Error ? err.message : 'Unknown error',
        });
        return;
      }
      notifications.show({
        message: 'Record saved successfully.',
        color: 'green',
      });
    },
    [onSave],
  );

  /**
   * Without this, a failed validation makes Accept do nothing at all — no toast, no scroll — and
   * the offending field is often below the fold on the longer forms. Reported as "no me deja
   * avanzar" rather than as a field error (`nuevo sysportlog.pdf`, 22 Jul 2026).
   */
  const onInvalid = useCallback((errors: FieldErrors<TForm>) => {
    const names = Object.keys(errors);
    const first = names[0];
    notifications.show({
      color: 'red',
      title: "Can't save yet",
      message:
        names.length === 1
          ? `Check the "${first}" field below.`
          : `Check these fields below: ${names.join(', ')}.`,
    });
    if (first !== undefined) {
      const el = document.querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus({ preventScroll: true });
    }
  }, []);

  // List navigation helpers.
  // `filter` narrows what is on screen; navigation (Prior/Next/First/Last) follows the filtered
  // view so the buttons always match what the user can see.
  const allItems = listQuery.data?.items ?? [];
  const needle = listFilter.trim().toLowerCase();
  const items =
    needle === '' ? allItems : allItems.filter((i) => i.label.toLowerCase().includes(needle));

  const currentIndex = selectedId !== null ? items.findIndex((i) => i.id === selectedId) : -1;

  function handleFirst() {
    const first = items[0];
    if (first) onSelect(first.id);
  }

  function handleLast() {
    const last = items[items.length - 1];
    if (last) onSelect(last.id);
  }

  function handlePrior() {
    if (currentIndex > 0) {
      const prior = items[currentIndex - 1];
      if (prior) onSelect(prior.id);
    }
  }

  function handleNext() {
    if (currentIndex >= 0 && currentIndex < items.length - 1) {
      const next = items[currentIndex + 1];
      if (next) onSelect(next.id);
    }
  }

  function handleNew() {
    onSelect(null);
    reset(newValues);
  }

  function handleCancel() {
    if (selectedId !== null) {
      // Re-load the last persisted values
      setIsLoadingDetail(true);
      loadById(selectedId)
        .then((values) => {
          reset(values);
        })
        .catch(() => {
          setLoadError('Failed to reload record.');
        })
        .finally(() => {
          setIsLoadingDetail(false);
        });
    } else {
      reset(newValues);
    }
  }

  const canNavigate = items.length > 1;

  return (
    <form
      onSubmit={(e) => void handleSubmit(onSubmit, onInvalid)(e)}
      noValidate
      style={{ height: '100%' }}
    >
      <FormProvider {...form}>
        <Grid
          className="directory"
          h="100%"
          gutter={0}
          styles={{ inner: { height: '100%', minHeight: 0 } }}
        >
          {/* Left rail — record list + Flash Search */}
          <Grid.Col
            span={3}
            style={{
              borderRight: '1px solid var(--mantine-color-gray-3)',
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              minHeight: 0,
            }}
          >
            <Stack gap="xs" p="sm" style={{ flexShrink: 0 }}>
              <Text size="xs" fw={600} tt="uppercase" c="dimmed">
                Search all records
              </Text>
              <FlashSearch
                searchFn={searchFn}
                onSelect={onSelect}
                selectedId={selectedId}
                placeholder={`Search ${entityKey}...`}
              />
              {/* Narrows the loaded list. Flash Search above still queries the server for
                  records that have not been paged in yet. */}
              <TextInput
                size="xs"
                placeholder="Filter loaded records…"
                value={listFilter}
                onChange={(e) => setListFilter(e.currentTarget.value)}
                aria-label={`Filter ${entityKey} list`}
              />
            </Stack>

            <Divider />

            <ScrollArea
              flex={1}
              p="sm"
              viewportRef={listViewportRef}
              onScrollPositionChange={handleListScrollPositionChange}
            >
              {listQuery.isPending && (
                <Center py="xl">
                  <Loader size="sm" />
                </Center>
              )}
              {listQuery.isError && (
                <Text size="sm" c="red">
                  Failed to load list.
                </Text>
              )}
              {!listQuery.isPending && items.length === 0 && (
                <Text size="sm" c="dimmed">
                  {needle === '' ? 'No records found.' : `No records match "${listFilter.trim()}".`}
                </Text>
              )}
              <Stack gap={0}>
                {items.map((item) => (
                  <Box
                    key={item.id}
                    px="sm"
                    py="xs"
                    style={{
                      cursor: 'pointer',
                      borderRadius: 4,
                      backgroundColor:
                        item.id === selectedId ? 'var(--mantine-color-blue-1)' : undefined,
                    }}
                    onClick={() => onSelect(item.id)}
                  >
                    <Text size="sm" fw={item.id === selectedId ? 600 : 400}>
                      {item.label}
                    </Text>
                  </Box>
                ))}
              </Stack>
              {isLoadingMore && (
                <Center py="sm">
                  <Loader size="xs" />
                </Center>
              )}
            </ScrollArea>
          </Grid.Col>

          {/* Right panel — detail form */}
          <Grid.Col span={9} style={{ height: '100%', minHeight: 0 }}>
            <Stack h="100%" gap={0}>
              {/* Button bar */}
              <Paper
                px="md"
                py="xs"
                style={{ borderBottom: '1px solid var(--mantine-color-gray-3)' }}
              >
                <ButtonBar
                  isAdm={isAdm}
                  isSubmitting={formState.isSubmitting}
                  isDirty={formState.isDirty}
                  canNavigate={canNavigate}
                  onPrint={onPrint}
                  onPrior={handlePrior}
                  onNext={handleNext}
                  onFirst={handleFirst}
                  onLast={handleLast}
                  onNew={handleNew}
                  onDelete={onDelete}
                  onCancel={handleCancel}
                  selectedId={selectedId}
                />
              </Paper>

              {/* Form body */}
              <ScrollArea flex={1} p="md">
                {isLoadingDetail && (
                  <Center py="xl">
                    <Loader size="sm" />
                  </Center>
                )}
                {loadError !== null && (
                  <Alert color="red" mb="md">
                    {loadError}
                  </Alert>
                )}
                {!isLoadingDetail && (
                  <Stack gap="md">
                    {/* Entity-specific fields slot */}
                    {children(form)}
                    {/* Optional legacy comments field */}
                    {showComments && <CommentarioField />}
                  </Stack>
                )}
              </ScrollArea>
            </Stack>
          </Grid.Col>
        </Grid>
      </FormProvider>
    </form>
  );
}
