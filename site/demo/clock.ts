// Loaded before the engine and the seed: both live at one fixed moment, DEMO_NOW, so recording the
// same state twice gives the same bytes.
const at = Number(process.env.DEMO_NOW);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args: unknown[]) {
    // @ts-expect-error Date takes any of its own arguments
    super(...(args.length ? args : [at]));
  }
  static now() {
    return at;
  }
} as DateConstructor;
