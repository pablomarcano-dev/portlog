import { Group, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { CargoEstimateSchema, type CargoEstimates } from '@portlog/schemas';
import { TimeInput24 } from '../../../components/inputs/TimeInput24';

export function CargoEstimatesFields({
  value,
  onChange,
  disabled = false,
}: {
  value: CargoEstimates;
  onChange: (value: CargoEstimates) => void;
  disabled?: boolean;
}) {
  return (
    <SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
      {(
        [
          ['etc', 'ETC'],
          ['etdBerth', 'ETD From Berth'],
          ['etd', 'ETD'],
        ] as const
      ).map(([key, label]) => {
        const [date = '', time = ''] = (value[key] ?? '').split('T');
        const invalid = !CargoEstimateSchema.safeParse(value[key]).success;
        return (
          <Stack key={key} gap={4}>
            <Text size="sm" fw={500}>
              {label}
            </Text>
            <Group gap="xs" align="flex-start" wrap="nowrap">
              <TextInput
                type="date"
                aria-label={`${label} date`}
                description="Port local date"
                value={date}
                disabled={disabled}
                style={{ flex: 2, minWidth: 0 }}
                onChange={(event) =>
                  onChange({
                    ...value,
                    [key]: event.currentTarget.value
                      ? `${event.currentTarget.value}T${time}`
                      : null,
                  })
                }
              />
              <TimeInput24
                aria-label={`${label} time`}
                description="24-hour time"
                value={time}
                disabled={disabled || !date}
                style={{ flex: 1, minWidth: 0 }}
                error={invalid ? 'Complete date and time' : undefined}
                onChange={(next) => onChange({ ...value, [key]: `${date}T${next}` })}
              />
            </Group>
          </Stack>
        );
      })}
    </SimpleGrid>
  );
}
