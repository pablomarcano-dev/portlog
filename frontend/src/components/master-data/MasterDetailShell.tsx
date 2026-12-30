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
 * - Delete requires management access and a supported delete action.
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
  Button,
  Stack,
  UnstyledButton,
  Text,
  ScrollArea,
  Loader,
  Center,
  Alert,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useForm, FormProvider } from 'react-hook-form';
import type { UseFormReturn, FieldValues, FieldErrors } from 'react-hook-form';
import { zodResolver } from '../../lib/zodResolver';
import type { ZodType } from 'zod';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { useCurrentUser } from '../../lib/auth/queries';
import { FlashSearch } from './FlashSearch';
import type { FlashSearchResult } from './FlashSearch';
import { CommentarioField } from './CommentarioField';
import { ButtonBar } from './ButtonBar';
import { MasterDataTabs } from './MasterDataTabs';
import { directoryRecords, type DirectoryRecord } from './directoryRecords';
import styles from './Directory.module.css';

export type ListItem = DirectoryRecord;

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
  /** Override the default browser print handler if an entity has a custom document. */
  onPrint?: () => void;
  /** When a client-side filter is active, limit remote matches to the filtered records. */
  restrictToList?: boolean;
  listFilterControl?: ReactNode;
  /** Search all records, including records beyond the current page. */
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
  restrictToList = false,
  listFilterControl,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  children,
}: MasterDetailShellProps<TForm>) {
  const { data: currentUser } = useCurrentUser();
  const isAdm = hasManagementAccess(currentUser);

  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState('');
  const listViewportRef = useRef<HTMLDivElement>(null);
  const needle = listFilter.trim();
  const [debounced] = useDebouncedValue(needle, 300);
  const activeSearch = needle !== '' && debounced === needle;
  const search = useQuery({
    queryKey: [entityKey, 'directory-search', debounced],
    queryFn: () => searchFn(debounced),
    enabled: activeSearch,
    retry: false,
    staleTime: 0,
  });
  const searching = needle !== '' && (!activeSearch || search.isFetching);
  const items = directoryRecords(
    listQuery.data?.items ?? [],
    needle,
    activeSearch ? search.data : undefined,
    restrictToList,
  );

  useEffect(() => {
    listViewportRef.current?.scrollTo({ top: 0 });
  }, [needle]);

  const handleListScrollPositionChange = useCallback(() => {
    if (needle || !onLoadMore || !hasMore || isLoadingMore) return;
    const viewport = listViewportRef.current;
    if (!viewport) return;
    const { scrollTop, scrollHeight, clientHeight } = viewport;
    if (scrollHeight - scrollTop - clientHeight < 120) {
      onLoadMore();
    }
  }, [needle, onLoadMore, hasMore, isLoadingMore]);

  const form = useForm<TForm>({
    resolver: zodResolver(schema),
  });

  const { handleSubmit, reset, formState, getValues } = form;
  // Keep initial empty fields for directories without explicit defaults. A plain
  // reset() after loading a record would reuse the last selected record.
  const emptyRecord = useRef<TForm | undefined>(newValues);

  // Rapid record navigation must not let a previous response replace the current form.
  useEffect(() => {
    setLoadError(null);
    if (selectedId === null) {
      emptyRecord.current ??= getValues();
      reset(emptyRecord.current);
      setIsLoadingDetail(false);
      return;
    }
    let current = true;
    setIsLoadingDetail(true);
    loadById(selectedId)
      .then((values) => {
        if (current) reset(values);
      })
      .catch(() => {
        if (current) setLoadError('Failed to load record. Please try again.');
      })
      .finally(() => {
        if (current) setIsLoadingDetail(false);
      });
    return () => {
      current = false;
    };
  }, [selectedId, loadById, reset, getValues, reload]);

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

  const currentIndex = selectedId !== null ? items.findIndex((i) => i.id === selectedId) : -1;
  const selected =
    items[currentIndex] ?? listQuery.data?.items.find((item) => item.id === selectedId);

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
    if (currentIndex < items.length - 1) {
      const next = items[currentIndex + 1];
      if (next) onSelect(next.id);
    }
  }

  function handleNew() {
    onSelect(null);
    reset(emptyRecord.current);
  }

  function handleCancel() {
    if (selectedId !== null) setReload((n) => n + 1);
    else reset(emptyRecord.current);
  }

  return (
    <div className={styles.directoryForm}>
      <MasterDataTabs
        onNew={handleNew}
        onPrint={onPrint}
        canPrint={!!selectedId && !isLoadingDetail && !loadError}
        isSubmitting={formState.isSubmitting}
      />
      <FormProvider {...form}>
        <div className={styles.split}>
          <aside className={styles.sidebar}>
            <Stack h="100%" gap={0}>
              <div className={styles.search}>
                <div className={styles.searchLabel}>
                  <span>Search all records</span>
                  <span aria-live="polite">
                    {items.length}
                    {hasMore && !needle ? '+' : ''}
                  </span>
                </div>
                <FlashSearch
                  value={listFilter}
                  onChange={setListFilter}
                  loading={searching}
                  placeholder={`Search ${entityKey.replaceAll('-', ' ')}...`}
                  onEnter={() => {
                    const first = items[0];
                    if (first && !formState.isSubmitting) onSelect(first.id);
                  }}
                />
                {listFilterControl}
              </div>
              <ScrollArea
                flex={1}
                viewportRef={listViewportRef}
                onScrollPositionChange={handleListScrollPositionChange}
              >
                {listQuery.isPending && !needle && (
                  <Center py="md">
                    <Loader size="sm" />
                  </Center>
                )}
                {listQuery.isError && !needle && (
                  <Text size="sm" c="red" p="xs">
                    Failed to load list.
                  </Text>
                )}
                {activeSearch && search.isError && (
                  <Text size="sm" c="red" p="xs">
                    Search unavailable. Showing loaded matches.
                  </Text>
                )}
                {!listQuery.isPending && !listQuery.isError && !searching && items.length === 0 && (
                  <Text size="sm" c="dimmed" p="xs">
                    {needle ? 'No matching records.' : 'No records found.'}
                  </Text>
                )}
                {items.map((item) => (
                  <UnstyledButton
                    key={item.id}
                    type="button"
                    disabled={formState.isSubmitting}
                    className={styles.record}
                    aria-current={item.id === selectedId ? 'true' : undefined}
                    onClick={() => onSelect(item.id)}
                  >
                    <span>{item.label}</span>
                    {item.description && <small>{item.description}</small>}
                  </UnstyledButton>
                ))}
                {isLoadingMore && (
                  <Center py="sm">
                    <Loader size="xs" />
                  </Center>
                )}
              </ScrollArea>
            </Stack>
          </aside>
          <form
            onSubmit={(e) => void handleSubmit(onSubmit, onInvalid)(e)}
            noValidate
            className={styles.details}
          >
            <ButtonBar
              isAdm={isAdm}
              isSubmitting={formState.isSubmitting}
              isDirty={formState.isDirty}
              currentIndex={currentIndex}
              count={items.length}
              loading={isLoadingDetail || !!loadError}
              title={
                selectedId
                  ? (selected?.label ?? String(form.getValues().name || 'Record details'))
                  : entityKey === 'clients'
                    ? 'New client'
                    : 'New record'
              }
              onPrior={handlePrior}
              onNext={handleNext}
              onFirst={handleFirst}
              onLast={handleLast}
              onDelete={onDelete}
              onCancel={handleCancel}
              selectedId={selectedId}
            />

            {/* Form body */}
            <ScrollArea flex={1} p="md" className={styles.detailScroll}>
              {isLoadingDetail && (
                <Center py="xl">
                  <Loader size="sm" />
                </Center>
              )}
              {loadError !== null && (
                <Alert color="red" mb="md">
                  {loadError}{' '}
                  <Button
                    type="button"
                    variant="subtle"
                    size="compact-xs"
                    onClick={() => setReload((n) => n + 1)}
                  >
                    Retry
                  </Button>
                </Alert>
              )}
              {!isLoadingDetail && !loadError && (
                <Stack gap="md">
                  {/* Entity-specific fields slot */}
                  {children(form)}
                  {/* Optional legacy comments field */}
                  {showComments && <CommentarioField />}
                </Stack>
              )}
            </ScrollArea>
          </form>
        </div>
      </FormProvider>
    </div>
  );
}
