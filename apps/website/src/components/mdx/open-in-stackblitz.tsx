interface StackBlitzFile {
  path: string;
  content: string;
}

export interface OpenInStackBlitzProps {

  title: string;

  dependencies: Record<string, string>;

  files: StackBlitzFile[];

  openFile?: string;

  label?: string;
}

function buildPackageJson(title: string, dependencies: Record<string, string>): string {
  return JSON.stringify(
    {
      name: title.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: { start: 'node --experimental-strip-types src/index.ts' },
      dependencies,
    },
    null,
    2
  );
}

export function OpenInStackBlitz({ title, dependencies, files, openFile, label }: OpenInStackBlitzProps) {
  const allFiles: StackBlitzFile[] = [
    ...files,
    { path: 'package.json', content: buildPackageJson(title, dependencies) },
  ];
  const defaultOpenFile = openFile ?? files[0]?.path;

  return (
    <form
      method="POST"
      action="https://stackblitz.com/run"
      target="_blank"
      className="my-4 inline-block"
    >
      <input type="hidden" name="project[title]" value={title} />
      <input type="hidden" name="project[template]" value="node" />
      <input type="hidden" name="project[description]" value={`${title} — NextRush example`} />
      {defaultOpenFile && (
        <input type="hidden" name="project[settings]" value={JSON.stringify({ compile: { trigger: 'auto', action: 'hmr' } })} />
      )}
      {allFiles.map((file) => (
        <input key={file.path} type="hidden" name={`project[files][${file.path}]`} value={file.content} />
      ))}
      <button
        type="submit"
        className="inline-flex items-center gap-2 rounded-md border border-fd-border bg-fd-secondary px-3 py-1.5 text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent"
      >
        <StackBlitzMark />
        {label ?? 'Open in StackBlitz'}
      </button>
    </form>
  );
}

function StackBlitzMark() {
  return (
    <svg viewBox="0 0 28 28" className="size-4" fill="currentColor" aria-hidden>
      <title>StackBlitz</title>
      <path d="M12.747 16.273h-7.46L18.925 1l-3.671 10.727h7.46L9.075 27l3.672-10.727z" />
    </svg>
  );
}
