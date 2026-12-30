export interface WorkspacePrincipal {
  readonly userId: string;
  readonly workspaceId: string;
}
// Called only with a principal verified by a future auth service; never use client body/header as principal.
export function workspaceFilter(
  principal: WorkspacePrincipal,
  filter: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  if (
    !/^USR-[0-9]{6,}$/.test(principal.userId) ||
    !/^WS-[0-9]{6,}$/.test(principal.workspaceId)
  )
    throw new Error('Principal workspace tidak valid.');
  if ('workspaceId' in filter || 'kode_workspace' in filter)
    throw new Error('Scope client tidak diperbolehkan.');
  return { $and: [{ workspaceId: principal.workspaceId }, filter] };
}
