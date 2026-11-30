import { z } from 'zod';
import { MONTH_ABBR, ordinalDay } from '../common/notice-format.js';
import { NominationParcelReadSchema } from './parcel.js';

// Port-local wall-clock values, identical in SOF and Cargo Update. No timezone conversion.
export const CargoEstimateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
  .refine((value) => {
    const date = new Date(value + ':00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
  }, 'Enter a valid date and 24-hour time.')
  .nullable();
export const CargoEstimatesSchema = z.object({
  etc: CargoEstimateSchema.default(null),
  etdBerth: CargoEstimateSchema.default(null),
  etd: CargoEstimateSchema.default(null),
});
export type CargoEstimates = z.infer<typeof CargoEstimatesSchema>;
export const NominationCargoUpdateInputSchema = z
  .object({
    parcels: z
      .array(
        NominationParcelReadSchema.superRefine((parcel, context) => {
          for (const key of ['quantity', 'qtyOnBoard', 'qtyToGo', 'loadingRate'] as const) {
            if (parcel[key] != null && parcel[key]! < 0)
              context.addIssue({
                code: 'custom',
                path: [key],
                message: 'Enter a nonnegative quantity.',
              });
          }
        }),
      )
      .max(100),
    cargoEstimates: CargoEstimatesSchema,
    estimatesVersion: z.number().int().nonnegative(),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type NominationCargoUpdateInput = z.infer<typeof NominationCargoUpdateInputSchema>;

export function formatCargoUpdateFigure(value: unknown): string {
  if (value == null || value === '') return '';
  const number = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number)
    ? number.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : String(value);
}
export function formatCargoEstimates(estimates: CargoEstimates): string {
  const clauses = [
    ['etc', 'ETC', 'Subject to Change Due To Operational Rate / Stoppages'],
    ['etdBerth', 'ETD From Berth', 'Subject to Change Due To Port Movements / Weather Conditions'],
    ['etd', 'ETD', 'Subject to Change'],
  ] as const;
  return clauses
    .flatMap(([key, label, clause]) => {
      const value = estimates[key];
      if (!value) return [];
      const [date, time] = value.split('T');
      const [year, month, day] = date!.split('-').map(Number);
      return [
        `${MONTH_ABBR[month! - 1]}-${ordinalDay(day!)}, ${year} ${time} ${label} (${clause})`,
      ];
    })
    .join('\n');
}
