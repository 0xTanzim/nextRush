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
  const entries = Object.entries(types);

  return (
    <div className="my-6 overflow-hidden rounded-xl border border-[var(--bg-border)]">
      {title && (
        <div className="px-4 py-3 bg-[var(--bg-hover)] border-b border-[var(--bg-border)]">
          <h4 className="font-semibold text-[var(--text-primary)]">{title}</h4>
        </div>
      )}
      <div className="type-table-scroll overflow-x-auto">
        <table className="w-full min-w-[560px] table-fixed text-sm">
          <colgroup>
            <col style={{ width: '24%' }} />
            <col style={{ width: '32%' }} />
            <col style={{ width: '44%' }} />
          </colgroup>
          <thead>
            <tr className="bg-[var(--surface-table-head)]">
              <th className="px-4 py-3 text-left font-semibold text-[var(--text-primary)] border-b border-[var(--bg-border)]">
                Property
              </th>
              <th className="px-4 py-3 text-left font-semibold text-[var(--text-primary)] border-b border-[var(--bg-border)]">
                Type
              </th>
              <th className="px-4 py-3 text-left font-semibold text-[var(--text-primary)] border-b border-[var(--bg-border)]">
                Description
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map(([name, def], index) => (
              <tr
                key={name}
                className={index % 2 === 0 ? '' : 'bg-[color-mix(in_srgb,var(--surface-elevated)_55%,transparent)]'}
              >
                <td className="px-4 py-3 border-b border-[var(--bg-border)]">
                  <code className="font-mono text-[#057088] dark:text-[var(--learning-context)]">
                    {name}
                    {def.optional && (
                      <span className="text-[var(--text-muted)]">?</span>
                    )}
                  </code>
                </td>
                <td className="px-4 py-3 border-b border-[var(--bg-border)]">
                  <code className="font-mono text-[var(--learning-middleware)] text-xs px-1.5 py-0.5 rounded bg-[var(--learning-middleware)]/10">
                    {def.type}
                  </code>
                  {def.default && (
                    <span className="ml-2 text-[var(--text-muted)] text-xs">
                      = {def.default}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 border-b border-[var(--bg-border)] text-[var(--text-secondary)]">
                  {def.description}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
