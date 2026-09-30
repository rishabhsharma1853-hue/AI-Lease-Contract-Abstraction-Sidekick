import { z } from "zod";

/** Field catalogue the model must fill. Add keys here to extend extraction. */
export const FIELD_CATALOG = [
  { key: "vendor_name", label: "Vendor name", type: "party" },
  { key: "auto_renewal", label: "Auto-renewal clause", type: "boolean" },
  { key: "next_payout_date", label: "Next payout date", type: "date" },
  { key: "currency", label: "Currency (ISO 4217)", type: "text" },
  { key: "lessor", label: "Lessor / Landlord", type: "party" },
  { key: "lessee", label: "Lessee / Tenant", type: "party" },
  { key: "premises_address", label: "Premises address", type: "address" },
  { key: "effective_date", label: "Effective date", type: "date" },
  { key: "expiration_date", label: "Expiration date", type: "date" },
  { key: "term_months", label: "Term (months)", type: "number" },
  { key: "base_rent", label: "Base rent (per period)", type: "currency" },
  { key: "rent_escalation", label: "Rent escalation", type: "percent" },
  { key: "security_deposit", label: "Security deposit", type: "currency" },
  { key: "renewal_option", label: "Renewal option", type: "text" },
  { key: "termination_clause", label: "Termination clause", type: "text" },
  { key: "governing_law", label: "Governing law", type: "text" },
] as const;

export const extractedFieldSchema = z.object({
  field_key: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
  confidence: z.number().min(0).max(1),
  source_page: z.number().int().positive().nullable(),
  source_quote: z.string().nullable(),
});

export const extractionResultSchema = z.object({
  fields: z.array(extractedFieldSchema),
});
export type ExtractionResult = z.infer<typeof extractionResultSchema>;
