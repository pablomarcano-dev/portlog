import { MantineProvider } from '@mantine/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ButtonBar, type ButtonBarProps } from './ButtonBar';

function renderBar(props: Partial<ButtonBarProps> = {}) {
  return renderToStaticMarkup(
    <MantineProvider>
      <ButtonBar
        title="Client details"
        isAdm
        isSubmitting={false}
        isDirty
        currentIndex={0}
        count={5}
        loading={false}
        selectedId="client"
        onDelete={vi.fn()}
        onCancel={vi.fn()}
        onFirst={vi.fn()}
        onPrior={vi.fn()}
        onNext={vi.fn()}
        onLast={vi.fn()}
        {...props}
      />
    </MantineProvider>,
  );
}

it('shows the compact record controls and leaves navigation in the record menu', () => {
  const html = renderBar();
  expect(html).toContain('Browse records');
  expect(html).toContain('Delete record');
  expect(html).toContain('Cancel changes');
  expect(html).toContain('Save changes');
  expect(html).not.toContain('New record');
});

it('does not offer deletion without management access, a selected record and a handler', () => {
  expect(renderBar({ isAdm: false })).not.toContain('Delete record');
  expect(renderBar({ selectedId: null })).not.toContain('Delete record');
  expect(renderBar({ onDelete: undefined })).not.toContain('Delete record');
});
