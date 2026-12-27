function followed(events) {
  return events.findLast((e) => e.type === "environment/change")?.data.id;
}

function foldersOf(registry, id, cwd) {
  const paths = new Set([cwd]);
  const env = id && registry?.environments?.get(id);
  for (const resource of env?.resources ?? [])
    if (resource.kind === "dir") paths.add(resource.path);
  return [...paths];
}

// New tasks use the parent's workspace. Follow-ups stay with the environment
// recorded in the child, even if it moved or the workspace changed defaults.
export function delegationLocation(registry, id, cwd, child) {
  const owner = registry?.resolveBySession
    ? registry.resolveBySession(id)
    : registry?.list?.().find((w) => w.sessionIds.includes(id));
  if (child) {
    const env = followed(child.snapshotEvents()) ?? owner?.defaultEnvironmentId;
    return { request: { cwd }, folders: foldersOf(registry, env, cwd) };
  }
  const local = { request: { cwd }, folders: [cwd] };
  if (!owner) return local;
  const main = registry.environments
    ? registry.environments.mainDirectory(owner.defaultEnvironmentId)
    : owner.path;
  if (main !== cwd) return local;
  return {
    request: { workspaceId: owner.id },
    folders: foldersOf(registry, owner.defaultEnvironmentId, cwd),
  };
}

// ACP lists only a path. Leave the link ungrouped if several workspaces
// share it. Registry.create(path) would silently choose the first one.
export async function discoveryWorkspace(registry, cwd) {
  const matches = await registry.findByMainDirectory?.(cwd);
  if (matches?.length > 1) return;
  return matches?.[0] ?? registry.create(cwd);
}

// DSH records the environment the session actually follows, including on
// forks. Intersect that environment with the host's usable roots for this
// turn. Other plugins and global sandbox settings can add unrelated roots.
export function sessionDirectories(ctx, session, events) {
  const id = followed(events);
  if (!id) return [];
  const env = ctx.get("workspaceRegistry")?.environments?.get(id);
  if (!env) return [];
  const { additionalWritableRoots } = ctx.sandboxPolicy.resolve({ session });
  const roots = new Set(additionalWritableRoots);
  roots.delete(session.header.cwd);
  const directories = [];
  for (const { kind, path } of env.resources)
    if (kind === "dir" && roots.delete(path)) directories.push(path);
  return directories;
}

// 0.3 requests one archive stop. 0.4 can stop an entire branch for deletion.
export function stoppedSessions({ sessionId, sessionIds }) {
  return sessionIds ?? (sessionId ? [sessionId] : []);
}
