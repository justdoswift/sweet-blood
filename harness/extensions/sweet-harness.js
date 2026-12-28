const HARNESS_VERSION = "0.0.3";
export default function (pi) {
  if (typeof pi.registerCommand !== "function") return;
  pi.registerCommand("harness", {
    description: "Show the sweet harness version",
    handler: async function (_args, ctx) {
      if (ctx && ctx.ui && typeof ctx.ui.notify === "function") ctx.ui.notify("sweet harness " + HARNESS_VERSION, "info");
    },
  });
}
