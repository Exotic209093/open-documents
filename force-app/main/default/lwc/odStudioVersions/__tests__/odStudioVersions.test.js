import { createElement } from "lwc";
import OdStudioVersions from "c/odStudioVersions";

const LIVE_ID = "a01000000000001AAA";
const ARCHIVED_ID = "a01000000000000AAA";
const DRAFT_ID = "a01000000000002AAA";
const VERSIONS = [
  {
    id: ARCHIVED_ID,
    versionNumber: 0,
    status: "Archived",
    publishedDate: "2026-11-01T10:00:00.000Z"
  },
  {
    id: LIVE_ID,
    versionNumber: 1,
    status: "Published",
    publishedDate: "2026-12-01T10:00:00.000Z"
  }
];

function mount(props = {}) {
  const el = createElement("c-od-studio-versions", { is: OdStudioVersions });
  Object.assign(
    el,
    {
      versions: VERSIONS,
      draftId: DRAFT_ID,
      draftVersionNumber: 2,
      activeVersionId: LIVE_ID
    },
    props
  );
  document.body.appendChild(el);
  return el;
}

const row = (el, number) =>
  el.shadowRoot.querySelector(`.od-versions li[data-version="${number}"]`);

describe("c-od-studio-versions", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("shows a version's publish note under its date", () => {
    const el = mount({
      versions: [
        VERSIONS[0],
        { ...VERSIONS[1], publishNote: "Added the discount line" }
      ]
    });
    expect(row(el, 1).querySelector(".od-version-note").textContent).toBe(
      "Added the discount line"
    );
    expect(row(el, 0).querySelector(".od-version-note")).toBeNull();
  });

  it("lists the draft with the other versions, newest first", () => {
    const el = mount();
    const rows = [...el.shadowRoot.querySelectorAll(".od-versions li")];
    expect(rows.map((r) => r.dataset.version)).toEqual(["2", "1", "0"]);
    expect(rows[0].textContent).toContain("Version 2");
    expect(rows[0].querySelector(".slds-badge_inverse").textContent).toBe(
      "Draft"
    );
    expect(rows[1].querySelector(".slds-badge_lightest").textContent).toBe(
      "Live"
    );
    expect(rows[1].querySelector(".slds-theme_success").textContent).toBe(
      "Published"
    );
    expect(rows[2].querySelector(".slds-badge_lightest")).toBeNull();
    expect(el.shadowRoot.querySelector(".od-versions-empty")).toBeNull();
  });

  it("does not list the draft twice", () => {
    const el = mount({
      versions: [
        ...VERSIONS,
        { id: DRAFT_ID, versionNumber: 2, status: "Draft" }
      ]
    });
    expect(el.shadowRoot.querySelectorAll(".od-versions li")).toHaveLength(3);
  });

  it("says when there are no versions yet", () => {
    const el = mount({ versions: [], draftId: null });
    expect(el.shadowRoot.querySelector(".od-versions")).toBeNull();
    expect(
      el.shadowRoot.querySelector(".od-versions-empty").textContent
    ).toContain("No versions yet.");
  });

  it("offers restore on every version but the draft", () => {
    const el = mount();
    expect(row(el, 2).querySelector(".od-version-restore")).toBeNull();
    expect(row(el, 1).querySelector(".od-version-restore")).not.toBeNull();
    expect(row(el, 0).querySelector(".od-version-restore")).not.toBeNull();
  });

  it("hides restore when read-only and disables it when busy", async () => {
    const el = mount({ busy: true });
    expect(row(el, 1).querySelector(".od-version-restore").disabled).toBe(true);
    el.readOnly = true;
    await Promise.resolve();
    expect(el.shadowRoot.querySelector(".od-version-restore")).toBeNull();
  });

  it("disables comparing with the live version on the live row or with nothing live", async () => {
    const el = mount();
    const liveItem = (number) =>
      row(el, number).querySelectorAll("lightning-menu-item")[1];
    expect(liveItem(2).disabled).toBe(false);
    expect(liveItem(1).disabled).toBe(true);
    el.activeVersionId = null;
    await Promise.resolve();
    expect(liveItem(2).disabled).toBe(true);
  });

  it("fires view, compare and restore with the version Id", () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("view", handler);
    el.addEventListener("compare", handler);
    el.addEventListener("restore", handler);

    row(el, 1)
      .querySelector(".od-version-view")
      .dispatchEvent(new CustomEvent("click"));
    row(el, 2)
      .querySelector(".od-version-compare")
      .dispatchEvent(new CustomEvent("select", { detail: { value: "live" } }));
    row(el, 1)
      .querySelector(".od-version-compare")
      .dispatchEvent(new CustomEvent("select", { detail: { value: "draft" } }));
    row(el, 0)
      .querySelector(".od-version-restore")
      .dispatchEvent(new CustomEvent("click"));

    const calls = handler.mock.calls.map(([e]) => [e.type, e.detail]);
    expect(calls).toEqual([
      ["view", { versionId: LIVE_ID }],
      ["compare", { versionId: DRAFT_ID, target: "live" }],
      ["compare", { versionId: LIVE_ID, target: "draft" }],
      ["restore", { versionId: ARCHIVED_ID }]
    ]);
  });
});
