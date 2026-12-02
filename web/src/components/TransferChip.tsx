import { CHIP, type TransferChip as Chip } from "@/lib/transfers";

export function TransferChip({ chip }: { chip: Chip }) {
  const c = CHIP[chip];
  return (
    <span
      className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${c.cls}`}
    >
      {c.label}
    </span>
  );
}
