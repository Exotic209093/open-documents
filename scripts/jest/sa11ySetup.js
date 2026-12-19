// Registers the @sa11y/jest toBeAccessible() matcher for every LWC test (CONTRIBUTING.md,
// Accessibility). Checks run only where a test asserts them.
const { toBeAccessible } = require("@sa11y/jest");

expect.extend({
  async toBeAccessible(received, ...rest) {
    // axe measures icon ligatures on a canvas; jsdom has none and logs "Not implemented" for
    // each check. Without a context axe skips that measurement, as it does in old browsers.
    const canvas = window.HTMLCanvasElement.prototype;
    const getContext = canvas.getContext;
    canvas.getContext = () => null;
    try {
      return await toBeAccessible.call(this, received, ...rest);
    } finally {
      canvas.getContext = getContext;
    }
  }
});
