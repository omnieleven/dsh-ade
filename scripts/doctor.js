import { providers, withPeer } from "../acp.js";
if (!Object.keys(providers).length)
  throw Error("No providers found. Run dsh-ade for your configuration path.");
for (const [id, provider] of Object.entries(providers)) {
  try {
    await withPeer(
      provider,
      process.cwd(),
      AbortSignal.timeout(35000),
      async (peer, info) => {
        console.log(id, info?.version ?? "ACP", {
          prompt: peer.cap.promptCapabilities ?? {},
          fork: !!peer.cap.sessionCapabilities?.fork,
          close: !!peer.cap.sessionCapabilities?.close,
          load: !!peer.cap.loadSession,
          list: !!peer.cap.sessionCapabilities?.list,
        });
        if (process.argv.includes("--list"))
          console.log("Matching sessions:", (await peer.history()).length);
      },
    );
  } catch (e) {
    console.error(id, e.message);
    process.exitCode = 1;
  }
}
