import { pageThumbnail, THUMBNAIL_WIDTH } from "../thumbnail";

const PAGE = "data:image/png;base64,UEFHRQ==";

describe("pageThumbnail", () => {
  const RealImage = global.Image;
  let getContext;
  let context;

  beforeEach(() => {
    context = { drawImage: jest.fn() };
    getContext = jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(context);
    jest
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/png;base64,VEhVTUI=");
    // jsdom does not decode images: report a 1588 x 2246 page (A4 at 2x) once src is set.
    global.Image = class {
      naturalWidth = 1588;
      naturalHeight = 2246;
      set src(value) {
        this._src = value;
        Promise.resolve().then(() => {
          if (value === "bad") {
            this.onerror();
          } else {
            this.onload();
          }
        });
      }
    };
  });

  afterEach(() => {
    global.Image = RealImage;
    jest.restoreAllMocks();
  });

  it("draws the page 480 px wide at its proportions and returns base64 PNG", async () => {
    const out = await pageThumbnail(PAGE);
    expect(out).toBe("VEhVTUI=");
    expect(THUMBNAIL_WIDTH).toBe(480);
    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      480,
      679
    );
    expect(context.imageSmoothingQuality).toBe("high");
    expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith(
      "image/png"
    );
  });

  it("never enlarges a narrower page", async () => {
    global.Image = class {
      naturalWidth = 300;
      naturalHeight = 400;
      set src(value) {
        Promise.resolve().then(() => this.onload(value));
      }
    };
    await pageThumbnail(PAGE);
    expect(context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      300,
      400
    );
  });

  it("returns null without a canvas or an image", async () => {
    expect(await pageThumbnail(null)).toBeNull();
    getContext.mockReturnValue(null);
    expect(await pageThumbnail(PAGE)).toBeNull();
    getContext.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(await pageThumbnail(PAGE)).toBeNull();
  });

  it("rejects when the page image can't be read", async () => {
    await expect(pageThumbnail("bad")).rejects.toThrow(
      "The page image could not be read."
    );
  });
});
