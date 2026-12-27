import { ApiTable, type ApiMemberRow } from '@/components/visuals/api-table';

interface TypeDefinition {
  type: string;
  description: string;
  optional?: boolean;
  default?: string;
}

interface TypeTableProps {
  title?: string;
  types: Record<string, TypeDefinition>;
}

export function TypeTable({ title, types }: TypeTableProps) {
  const rows: ApiMemberRow[] = Object.entries(types).map(([name, def]) => ({
    name: def.optional ? `${name}?` : name,
    type: def.type,
    defaultValue: def.default,
    required: def.optional === false,
    behavior: def.description,
  }));

  return <ApiTable title={title} rows={rows} />;
}
