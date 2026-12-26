// The experiment sends named records directly to VIR, including the nested viewport.
let session;
onmessage = async ({ data }) => {
  try {
    let output;
    if (!session) {
      const { plan, target } = data;
      const url = path => new URL(path, import.meta.url);
      const { createProgram } = await import(url(plan.runtimeModule));
      const program = await createProgram({
        runtimeManifestUrl: url(plan.runtimeManifest),
        programPackUrl: url(plan.programPack),
        expectedExports: plan.expectedExports,
      });
      session = program.call(plan.entry, target);
      output = session.initial;
    } else {
      output = data.kind === "advance" ? session.advance() : session.dispatch(data.value);
    }
    const pixels = output.frame.content.pixels;
    postMessage(output, pixels.kind === "some" ? [pixels.value.buffer] : []);
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
